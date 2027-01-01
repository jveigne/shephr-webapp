import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Icons } from "@/components/icons";
import { Badge, Button, Field, IconButton, Input, Modal, Select, Toggle, TopBar } from "@/components/primitives";
import { appLang } from "@/i18n";
import { useToasts } from "@/context/ToastContext";
import { buildTree, byNameFr, type NodeLevel, type TreeNode } from "@/lib/orgTree";
import { COUNTRIES, countriesSorted, countryDisplayName, countryOptions, storedCountryName } from "@/lib/countries";
import { canHaveResponsables } from "@/lib/responsables";
import { ResponsablesDrawer } from "@/components/ResponsablesDrawer";
import { apiErrorCode } from "@/services/api";
import { listMinistries, type MinistryResponse } from "@/services/ministryService";
import { fetchResponsableCounts } from "@/services/userService";
import {
  createCountry, createLocality, createUnit, createZone,
  deleteCountry, deleteLocality, deleteUnit, deleteZone,
  fetchMinistryStructure, listContinents, listNationNodes,
  updateCountry, updateLocality, updateNodeRegionLabel, updateUnit, updateZone,
  LANGUAGES, type CountryRow, type GiftAidSettings, type Language, type RegionLabel,
} from "@/services/orgService";

/** Compteurs absents (chargement) : constante partagée, pour ne pas re-rendre l'arbre à vide. */
const NO_COUNTS: Map<string, number> = new Map();

// Chantier B : arbre 4 niveaux Nation → Région/État → Ville → Assemblée (plus de Team).
const CHILD: Partial<Record<NodeLevel, NodeLevel>> = {
  MINISTRY: "COUNTRY", COUNTRY: "ZONE", ZONE: "LOCALITY", LOCALITY: "UNIT",
};

type Editing =
  | { mode: "add"; level: NodeLevel; parent: TreeNode }
  | { mode: "edit"; level: NodeLevel; node: TreeNode };

interface FormValues {
  continentId: string;
  code: string;
  name: string;
  nameEn: string;
  defaultCurrency: string;
  description: string;
  country: string;
  /** Libellé du niveau 2 de la nation : « Région » ou « État » (Chantier B). */
  regionLabel: RegionLabel;
  /** D-ETU-24 (JP 21/10) — langue d'une assemblée (UNIT seulement), défaut `FR`. */
  language: Language;
  /** Gift Aid (JP 30/12) — nation en modification seulement. */
  giftAidEnabled: boolean;
  giftAidCharityName: string;
  giftAidHmrcReference: string;
}
const EMPTY_VALUES: FormValues = {
  continentId: "", code: "", name: "", nameEn: "", defaultCurrency: "", description: "", country: "", regionLabel: "REGION", language: "FR",
  giftAidEnabled: false, giftAidCharityName: "", giftAidHmrcReference: "",
};

/**
 * Réglages Gift Aid CHANGÉS dans la fenêtre d'une nation. Les autres ne partent pas (absent = inchangé côté
 * serveur) : modifier la devise ne doit pas réécrire un nom d'organisme corrigé entre-temps.
 */
function giftAidPatch(v: FormValues, saved: Partial<CountryRow>): Partial<GiftAidSettings> {
  const patch: Partial<GiftAidSettings> = {};
  const name = v.giftAidCharityName.trim();
  const reference = v.giftAidHmrcReference.trim();
  if (v.giftAidEnabled !== !!saved.giftAidEnabled) patch.giftAidEnabled = v.giftAidEnabled;
  if (name !== (saved.giftAidCharityName ?? "")) patch.giftAidCharityName = name;
  if (reference !== (saved.giftAidHmrcReference ?? "")) patch.giftAidHmrcReference = reference;
  return patch;
}

/** Gift Aid activé sans nom d'organisme : la déclaration n'est proposée à personne (RG-RHO-17). */
const giftAidNameMissing = (c: Partial<CountryRow> | undefined): boolean =>
  !!c?.giftAidEnabled && !c.giftAidCharityName?.trim();

export default function StructurePage() {
  const { push } = useToasts();
  const qc = useQueryClient();
  const { t, i18n } = useTranslation();
  const lang = appLang(i18n);

  const [ministryId, setMinistryId] = useState("");
  const [editing, setEditing] = useState<Editing | null>(null);
  const [values, setValues] = useState<FormValues>(EMPTY_VALUES);
  const [deleting, setDeleting] = useState<TreeNode | null>(null);
  // Suppression d'assemblée en deux temps : le backend refuse tant que des personnes y sont
  // rattachées (UNIT_HAS_MEMBERS) et rend leur nombre dans le message. On l'affiche, puis le
  // second clic renvoie `detachMembers` — le détachement est un choix, jamais un effet de bord.
  const [detachWarning, setDetachWarning] = useState<string | null>(null);
  const [responsablesNode, setResponsablesNode] = useState<TreeNode | null>(null);

  const ministriesQ = useQuery({ queryKey: ["ministries"], queryFn: listMinistries });
  const continentsQ = useQuery({ queryKey: ["continents"], queryFn: listContinents });
  const structureQ = useQuery({
    queryKey: ["ministry-structure", ministryId],
    queryFn: () => fetchMinistryStructure(ministryId),
    enabled: !!ministryId,
  });
  // Compteur de responsables par nœud, calculé CÔTÉ SERVEUR : une seule requête pour tout l'arbre.
  // Le compter dans le navigateur imposait de charger l'annuaire entier — faux dès le 501ᵉ compte.
  const countsQ = useQuery({
    queryKey: ["responsable-counts", ministryId],
    queryFn: () => fetchResponsableCounts(ministryId),
    enabled: !!ministryId,
  });
  // Chantier B : libellé Région/État par nation (porté par le nœud NATION, même id que le pays).
  const nationsQ = useQuery({ queryKey: ["nation-nodes"], queryFn: listNationNodes, enabled: !!ministryId });
  const regionLabelByCountry = useMemo(() => {
    const m = new Map<string, RegionLabel>();
    for (const n of nationsQ.data ?? []) m.set(n.id, n.regionLabel ?? "REGION");
    return m;
  }, [nationsQ.data]);
  const respCounts = countsQ.data ?? NO_COUNTS;

  const ministries = useMemo(() => [...(ministriesQ.data ?? [])].sort(byNameFr), [ministriesQ.data]);
  const continents = useMemo(() => countryOptions(continentsQ.data ?? [], lang), [continentsQ.data, lang]);
  const countryRefs = useMemo(() => countriesSorted(lang), [lang]);

  const ministryName = useMemo(
    () => (ministriesQ.data ?? []).find((m) => m.id === ministryId)?.name ?? "—",
    [ministriesQ.data, ministryId],
  );

  const tree = useMemo(() => {
    if (!structureQ.data || !ministryId) return null;
    return buildTree(structureQ.data, ministryId, ministryName, lang);
  }, [structureQ.data, ministryId, ministryName, lang]);

  /** Niveau 2 : « État » si la nation l'a choisi, sinon le libellé par défaut. */
  const levelName = (level: NodeLevel, countryId?: string) =>
    level === "ZONE" && countryId && regionLabelByCountry.get(countryId) === "STATE"
      ? t("structure.regionLabelState")
      : t(`subscriptions.level.${level}`);

  const continentIdByCode = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of continentsQ.data ?? []) m.set(c.code, c.id);
    return m;
  }, [continentsQ.data]);

  // Sélection d'un pays dans le référentiel → préremplit code / noms / devise / continent.
  const pickCountry = (code: string) => {
    const c = COUNTRIES.find((x) => x.code === code);
    if (!c) { setValues((v) => ({ ...v, code: "" })); return; }
    setValues((v) => ({
      ...v,
      code: c.code,
      name: c.fr,
      nameEn: c.en,
      defaultCurrency: c.cur,
      continentId: continentIdByCode.get(c.cont) ?? v.continentId,
    }));
  };

  const invalidate = () => qc.invalidateQueries({ queryKey: ["ministry-structure", ministryId] });
  const closeForm = () => { setEditing(null); setValues(EMPTY_VALUES); };

  const openAdd = (parent: TreeNode) => {
    const level = CHILD[parent.level]!;
    setValues({ ...EMPTY_VALUES, continentId: continents[0]?.id ?? "" });
    setEditing({ mode: "add", level, parent });
  };
  const openEdit = (node: TreeNode) => {
    const d = node.data ?? {};
    setValues({
      ...EMPTY_VALUES,
      continentId: d.continentId ?? "",
      code: d.code ?? "",
      name: d.name ?? "",
      nameEn: d.nameEn ?? "",
      defaultCurrency: d.defaultCurrency ?? "",
      description: d.description ?? "",
      country: d.country ? countryDisplayName({ name: d.country }, lang) : "",
      regionLabel: regionLabelByCountry.get(node.id) ?? "REGION",
      language: d.language ?? "FR",
      giftAidEnabled: !!d.giftAidEnabled,
      giftAidCharityName: d.giftAidCharityName ?? "",
      giftAidHmrcReference: d.giftAidHmrcReference ?? "",
    });
    setEditing({ mode: "edit", level: node.level, node });
  };

  const saveM = useMutation({
    mutationFn: async () => {
      if (!editing) return;
      const v = values;
      if (editing.mode === "add") {
        const parent = editing.parent;
        switch (editing.level) {
          case "COUNTRY": {
            const created = await createCountry({ ministryId, continentId: v.continentId, code: v.code.trim(), name: v.name.trim(), nameEn: v.nameEn.trim(), defaultCurrency: v.defaultCurrency.trim() });
            // Chantier B : le libellé Région/État vit sur le nœud NATION (même id, miroir org_node).
            await updateNodeRegionLabel(created.id, v.regionLabel).catch(() => undefined);
            return created;
          }
          case "ZONE":
            return createZone({ countryId: parent.id, name: v.name.trim(), description: v.description.trim() || undefined });
          case "LOCALITY":
            // Chantier B : la Ville s'insère directement sous la Région (teams dissoutes).
            return createLocality({ ministryId, zoneId: parent.id, name: v.name.trim(), country: storedCountryName(v.country, lang) || undefined });
          case "UNIT":
            return createUnit({ ministryId, localityId: parent.id, name: v.name.trim(), language: v.language });
        }
      } else {
        const id = editing.node.id;
        switch (editing.level) {
          case "COUNTRY": {
            const updated = await updateCountry(id, { continentId: v.continentId, name: v.name.trim(), nameEn: v.nameEn.trim(), defaultCurrency: v.defaultCurrency.trim(), ...giftAidPatch(v, editing.node.data ?? {}) });
            await updateNodeRegionLabel(id, v.regionLabel).catch(() => undefined);
            return updated;
          }
          case "ZONE":
            return updateZone(id, { name: v.name.trim(), description: v.description.trim() });
          case "LOCALITY": {
            // Champ non touché : la valeur enregistrée repart telle quelle.
            const saved: string = editing.node.data?.country ?? "";
            const untouched = v.country === (saved ? countryDisplayName({ name: saved }, lang) : "");
            return updateLocality(id, { name: v.name.trim(), country: untouched ? saved : storedCountryName(v.country, lang) });
          }
          case "UNIT":
            return updateUnit(id, { name: v.name.trim(), language: v.language });
        }
      }
    },
    onSuccess: () => { invalidate(); qc.invalidateQueries({ queryKey: ["nation-nodes"] }); closeForm(); push({ kind: "ok", title: t("structure.savedToast"), msg: "" }); },
    onError: (e: unknown) => push({ kind: "error", title: t("common.failure"), msg: e instanceof Error ? e.message : t("common.error") }),
  });

  const deleteM = useMutation({
    mutationFn: async ({ node, detachMembers }: { node: TreeNode; detachMembers: boolean }) => {
      switch (node.level) {
        case "COUNTRY": return deleteCountry(node.id);
        case "ZONE": return deleteZone(node.id);
        case "LOCALITY": return deleteLocality(node.id);
        case "UNIT": return deleteUnit(node.id, detachMembers);
      }
    },
    onSuccess: () => {
      invalidate();
      closeDelete();
      // Les personnes détachées basculent dans « comptes sans assemblée » : leur ligne d'annuaire
      // et les compteurs de responsables changent aussi.
      qc.invalidateQueries({ queryKey: ["users-page"] });
      qc.invalidateQueries({ queryKey: ["users-unattached"] });
      push({ kind: "ok", title: t("structure.deletedToast"), msg: "" });
    },
    onError: (e: unknown) => {
      const msg = e instanceof Error ? e.message : t("common.error");
      // Refus « il reste du monde » : on ne le traite pas comme un échec sec, on propose la sortie.
      if (apiErrorCode(e) === "UNIT_HAS_MEMBERS") {
        setDetachWarning(msg);
        return;
      }
      push({ kind: "error", title: t("structure.deleteFailToast"), msg });
    },
  });

  /** Rouvrir la modale repart du premier temps : l'avertissement porte sur UN nœud précis. */
  const openDelete = (node: TreeNode) => { setDetachWarning(null); setDeleting(node); };
  const closeDelete = () => { setDeleting(null); setDetachWarning(null); };

  // Validation des champs requis selon le niveau.
  const valid = (() => {
    if (!editing) return false;
    if (!values.name.trim()) return false;
    if (editing.level === "COUNTRY") {
      if (!values.continentId || !values.nameEn.trim() || !values.defaultCurrency.trim()) return false;
      if (editing.mode === "add" && !values.code.trim()) return false;
    }
    return true;
  })();

  return (
    <>
      <TopBar title={t("structure.title")} crumbs={[t("common.jexcellence"), t("structure.title")]} />
      <div className="content">
        <div className="card" style={{ padding: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 16px", borderBottom: "1px solid var(--line,#eee)", flexWrap: "wrap" }}>
            <span style={{ fontWeight: 600 }}>{t("structure.workspaceTitle")}</span>
            <Select value={ministryId} onChange={(e) => setMinistryId(e.target.value)}>
              <option value="">{t("structure.pickMinistry")}</option>
              {ministries.map((m: MinistryResponse) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </Select>
          </div>

          {!ministryId ? (
            <div style={{ padding: 40, textAlign: "center", color: "var(--ink-500)" }}>{t("structure.pickMinistryHint")}</div>
          ) : structureQ.isLoading ? (
            <div style={{ padding: 24, color: "var(--ink-500)" }}>{t("structure.loading")}</div>
          ) : tree ? (
            <div style={{ padding: "8px 4px" }}>
              <StructureRow node={tree} depth={0} counts={respCounts} onAdd={openAdd} onEdit={openEdit} onDelete={openDelete} onResponsables={setResponsablesNode} levelName={levelName} t={t} />
            </div>
          ) : null}
        </div>
      </div>

      <ResponsablesDrawer
        node={responsablesNode}
        ministryId={ministryId}
        org={structureQ.data ? { countries: structureQ.data.countries, zones: structureQ.data.zones, localities: structureQ.data.localities, units: structureQ.data.units } : undefined}
        onClose={() => setResponsablesNode(null)}
      />

      {/* Modale ajout / édition */}
      <Modal
        open={!!editing}
        onClose={closeForm}
        title={editing ? (editing.mode === "add" ? t("structure.addTitle", { level: levelName(editing.level, editing.parent.id) }) : t("structure.editTitle", { level: levelName(editing.level, editing.node.data?.countryId) })) : ""}
        sub={editing?.mode === "add" ? t("structure.underNode", { name: editing.parent.name }) : undefined}
        footer={
          <>
            <Button variant="ghost" onClick={closeForm}>{t("common.cancel")}</Button>
            <Button variant="primary" disabled={!valid || saveM.isPending} onClick={() => saveM.mutate()}>
              {saveM.isPending ? t("common.loading") : t("common.save")}
            </Button>
          </>
        }
      >
        {editing && (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {editing.level === "COUNTRY" && (
              <>
                <Field label={t("structure.countrySelect")} hint={editing.mode === "edit" ? t("structure.codeLocked") : undefined}>
                  <Select value={values.code} onChange={(e) => pickCountry(e.target.value)}>
                    <option value="">{t("subscriptions.chooseOption")}</option>
                    {countryRefs.map((c) => <option key={c.code} value={c.code}>{c[lang]}</option>)}
                  </Select>
                </Field>
                {values.code && (
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12 }}>
                    <Field label={t("structure.code")}><Input value={values.code} disabled /></Field>
                    <Field label={t("structure.nameEn")}><Input value={values.nameEn} disabled /></Field>
                    <Field label={t("structure.currency")}><Input value={values.defaultCurrency} disabled /></Field>
                  </div>
                )}
                <Field label={t("structure.continent")}>
                  <Select value={values.continentId} onChange={(e) => setValues({ ...values, continentId: e.target.value })}>
                    <option value="">{t("subscriptions.chooseOption")}</option>
                    {continents.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </Select>
                </Field>
                <Field label={t("structure.regionLabel")} hint={t("structure.regionLabelHint")}>
                  <Select value={values.regionLabel} onChange={(e) => setValues({ ...values, regionLabel: e.target.value as RegionLabel })}>
                    <option value="REGION">{t("structure.regionLabelRegion")}</option>
                    <option value="STATE">{t("structure.regionLabelState")}</option>
                  </Select>
                </Field>
                {editing.mode === "edit" && editing.node.data?.giftAidEnabled !== undefined && (
                  <GiftAidSection
                    values={values}
                    savedName={editing.node.data.giftAidCharityName ?? ""}
                    onChange={(patch) => setValues((v) => ({ ...v, ...patch }))}
                    t={t}
                  />
                )}
              </>
            )}

            {editing.level === "ZONE" && (
              <>
                <Field label={t("structure.name")}>
                  <Input value={values.name} onChange={(e) => setValues({ ...values, name: e.target.value })} />
                </Field>
                <Field label={t("structure.description")}>
                  <Input value={values.description} onChange={(e) => setValues({ ...values, description: e.target.value })} />
                </Field>
              </>
            )}

            {editing.level === "LOCALITY" && (
              <>
                <Field label={t("structure.name")}>
                  <Input value={values.name} onChange={(e) => setValues({ ...values, name: e.target.value })} />
                </Field>
                <Field label={t("structure.countryLabel")}>
                  <Input value={values.country} onChange={(e) => setValues({ ...values, country: e.target.value })} />
                </Field>
              </>
            )}

            {editing.level === "UNIT" && (
              <>
                <Field label={t("structure.name")}>
                  <Input value={values.name} onChange={(e) => setValues({ ...values, name: e.target.value })} />
                </Field>
                {/* D-ETU-24 (JP 21/10) — langue de l'assemblée, mêmes droits que le reste de la fiche. */}
                <Field label={t("structure.languageLabel")} hint={t("structure.languageHint")}>
                  <Select value={values.language} onChange={(e) => setValues({ ...values, language: e.target.value as Language })}>
                    {LANGUAGES.map((l) => <option key={l} value={l}>{t(`structure.language.${l}`)}</option>)}
                  </Select>
                </Field>
              </>
            )}
          </div>
        )}
      </Modal>

      {/* Confirmation suppression */}
      <Modal
        open={!!deleting}
        onClose={closeDelete}
        title={t("structure.deleteTitle")}
        sub={deleting ? `${levelName(deleting.level, deleting.data?.countryId)} · ${deleting.name}` : undefined}
        footer={
          <>
            <Button variant="ghost" onClick={closeDelete}>{t("common.cancel")}</Button>
            <Button
              variant="danger"
              disabled={deleteM.isPending}
              onClick={() => deleting && deleteM.mutate({ node: deleting, detachMembers: !!detachWarning })}
            >
              {deleteM.isPending ? t("common.loading")
                : detachWarning ? t("structure.confirmDetachAndDelete")
                : t("structure.confirmDelete")}
            </Button>
          </>
        }
      >
        {detachWarning ? (
          <>
            <p style={{ margin: "0 0 10px", color: "var(--ink-700)" }}>{detachWarning}</p>
            <p style={{ margin: 0, color: "var(--ink-600)" }}>{t("structure.detachWarning")}</p>
          </>
        ) : (
          <p style={{ margin: 0, color: "var(--ink-600)" }}>{t("structure.deleteWarning")}</p>
        )}
      </Modal>
    </>
  );
}

/** Réglages Gift Aid d'une nation (contrat 30_12_2026/02 §8.5). La route est réservée au superAdmin. */
function GiftAidSection({
  values, savedName, onChange, t,
}: {
  values: GiftAidSettings;
  /** Nom enregistré : les accords déjà donnés ne valent que pour lui (RG-RHO-19). */
  savedName: string;
  onChange: (patch: Partial<GiftAidSettings>) => void;
  t: (k: string) => string;
}) {
  const name = values.giftAidCharityName.trim();
  const showFields = values.giftAidEnabled || !!name || !!values.giftAidHmrcReference.trim() || !!savedName;
  const alert = (text: string) => (
    <div role="status" style={{ display: "flex", gap: 6, alignItems: "flex-start", color: "var(--warn)", fontSize: 13 }}>
      <Icons.Warning size={16} /> <span>{text}</span>
    </div>
  );
  return (
    <div style={{ borderTop: "1px solid var(--line,#eee)", paddingTop: 14, display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ fontWeight: 600 }}>{t("structure.giftAid.section")}</div>
      <Field hint={t("structure.giftAid.hint")}>
        <Toggle
          checked={values.giftAidEnabled}
          onChange={(on) => onChange({ giftAidEnabled: on })}
          label={t("structure.giftAid.enabled")}
        />
      </Field>
      {showFields && (
        <>
          <Field label={t("structure.giftAid.charityName")}>
            <Input value={values.giftAidCharityName} maxLength={160} onChange={(e) => onChange({ giftAidCharityName: e.target.value })} />
          </Field>
          {values.giftAidEnabled && !name && alert(t("structure.giftAid.nameMissing"))}
          {!!savedName && !!name && name !== savedName && alert(t("structure.giftAid.nameChanged"))}
          <Field label={t("structure.giftAid.hmrcReference")}>
            <Input value={values.giftAidHmrcReference} maxLength={40} onChange={(e) => onChange({ giftAidHmrcReference: e.target.value })} />
          </Field>
          {values.giftAidEnabled && !values.giftAidHmrcReference.trim() && alert(t("structure.giftAid.referenceMissing"))}
        </>
      )}
    </div>
  );
}

function StructureRow({
  node, depth, counts, onAdd, onEdit, onDelete, onResponsables, levelName, t,
}: {
  node: TreeNode;
  depth: number;
  /** Nombre de responsables par id de nœud (calculé côté serveur). */
  counts: Map<string, number>;
  onAdd: (n: TreeNode) => void;
  onEdit: (n: TreeNode) => void;
  onDelete: (n: TreeNode) => void;
  onResponsables: (n: TreeNode) => void;
  levelName: (level: NodeLevel, countryId?: string) => string;
  t: (k: string, o?: any) => string;
}) {
  const [open, setOpen] = useState(depth < 2);
  const hasChildren = node.children.length > 0;
  const canAddChild = !!CHILD[node.level];
  const isMinistry = node.level === "MINISTRY";
  const respCount = canHaveResponsables(node.level) ? (counts.get(node.id) ?? 0) : 0;
  return (
    <div>
      <div className="tree-row" style={{ display: "flex", alignItems: "center", gap: 6, padding: "7px 8px", paddingLeft: 8 + depth * 18, borderRadius: 8 }}>
        {hasChildren ? (
          <span onClick={() => setOpen((v) => !v)} style={{ display: "inline-flex", width: 18, justifyContent: "center", cursor: "pointer", transform: open ? "rotate(90deg)" : "none", transition: "transform .12s" }}>
            <Icons.ChevRight size={13} />
          </span>
        ) : <span style={{ width: 18 }} />}
        <span style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: 0.4, color: "var(--ink-400)", minWidth: 62 }}>
          {levelName(node.level, node.data?.countryId)}
        </span>
        <span style={{ fontWeight: isMinistry ? 600 : 500 }}>{node.name}</span>
        {node.level === "COUNTRY" && giftAidNameMissing(node.data) && (
          <span title={t("structure.giftAid.nameMissing")}><Badge tone="warn">{t("structure.giftAid.nameMissingShort")}</Badge></span>
        )}
        {/* D-ETU-24 (JP 21/10) — langue de l'assemblée (absente d'un ancien backend : rien d'affiché). */}
        {node.level === "UNIT" && node.data?.language && (
          <Badge tone="gray">{node.data.language}</Badge>
        )}
        {/* JP 29/12 — statut en lecture ; il se change dans l'espace ministère. */}
        {node.level === "UNIT" && node.data?.status && node.data.status !== "ACTIVE" && (
          <Badge tone="warn">{t(`structure.status.${node.data.status}`)}</Badge>
        )}
        {node.level === "LOCALITY" && node.children.length > 1 && (
          <Badge tone="earth">{t("structure.assemblyCount", { count: node.children.length })}</Badge>
        )}
        <span style={{ flex: 1 }} />
        {canHaveResponsables(node.level) && (
          <button type="button" className="btn ghost sm" onClick={() => onResponsables(node)} title={t("responsables.title")} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            <Icons.Users size={14} />{respCount > 0 ? respCount : ""}
          </button>
        )}
        {canAddChild && (
          <IconButton icon={<Icons.Plus size={15} />} title={t("structure.addChild", { level: levelName(CHILD[node.level]!, node.id) })} onClick={() => onAdd(node)} />
        )}
        {!isMinistry && (
          <>
            <IconButton icon={<Icons.Edit size={15} />} title={t("common.update")} onClick={() => onEdit(node)} />
            <IconButton icon={<Icons.Trash size={15} />} danger title={t("structure.delete")} onClick={() => onDelete(node)} />
          </>
        )}
      </div>
      {open && hasChildren && node.children.map((c) => (
        <StructureRow key={c.id} node={c} depth={depth + 1} counts={counts} onAdd={onAdd} onEdit={onEdit} onDelete={onDelete} onResponsables={onResponsables} levelName={levelName} t={t} />
      ))}
    </div>
  );
}
