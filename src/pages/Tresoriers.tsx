import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Badge, Button, Field, Input, Modal, Select, Table, TopBar } from "@/components/primitives";
import { Icons } from "@/components/icons";
import { ScopeTreePicker, type ScopeValue } from "@/components/ScopeTreePicker";
import { RemoteUserCombobox, type UserRef } from "@/components/UserCombobox";
import { useToasts } from "@/context/ToastContext";
import { appLang, type AppLang } from "@/i18n";
import { countryDisplayName } from "@/lib/countries";
import { useMinistryTree } from "@/hooks/useMinistryTree";
import { useDebounced } from "@/hooks/useDebounced";
import { apiErrorCode } from "@/services/api";
import { listMinistries, type MinistryResponse } from "@/services/ministryService";
import { userLogin, type AdminUserResponse } from "@/services/userService";
import {
  assignTreasurer, listTreasurers, revokeTreasurer,
  type TreasurerAssignmentResponse, type TreasurerNodeType,
} from "@/services/treasurerService";
import type { TreeNode } from "@/lib/orgTree";

// Lot T2 (JP 14/09) — écran « Trésoriers » du back-office (06/12 : seule l'API existait). « Trésorier »
// est une FONCTION, pas un rang : n'importe quelle personne du ministère est nommée sur UN nœud de
// l'arbre (nation › région / état › ville › assemblée de maison) et lit les dons de toutes les
// assemblées dessous ; une personne peut avoir plusieurs nominations. Retirer = désactiver (effet
// immédiat). Garde serveur : SUPER_ADMIN ou SECRETARIAT — l'écran ne fait qu'afficher.

const TYPE_TONE: Record<TreasurerNodeType, "green" | "earth" | "gray" | "ok"> = {
  NATION: "green",
  REGION: "earth",
  CITY: "ok",
  ASSEMBLY: "gray",
};

/** Code d'erreur traduit (`treasurers.errors.*`), repli sur le message du serveur — jamais d'écran blanc. */
function errMsg(t: TFunction, e: unknown): string {
  const code = apiErrorCode(e);
  if (code) {
    const key = `treasurers.errors.${code}`;
    const tr = t(key);
    if (tr !== key) return tr;
  }
  return e instanceof Error ? e.message : t("common.error");
}

function fmtDate(iso: string | null, locale: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" });
}

/**
 * Ids des nœuds qu'on peut viser : ceux qui descendent d'une NATION. Une ville sans région (et ses
 * assemblées) est rendue à la racine par `buildTree`, mais n'a pas de nœud `org_node` (`OrgNodeMirror`
 * ne miroite pas une localité sans zone) : la nommer finirait en 404. On la grise plutôt.
 */
function nodesInOrgTree(root: TreeNode | null): Set<string> {
  const ids = new Set<string>();
  const walk = (n: TreeNode) => { ids.add(n.id); n.children.forEach(walk); };
  root?.children.filter((c) => c.level === "COUNTRY").forEach(walk);
  return ids;
}

/** Nom du lieu ; une nation s'affiche dans la langue de l'interface (RG-RHO-33). */
const placeName = (a: TreasurerAssignmentResponse, lang: AppLang): string =>
  a.nodeType === "NATION" ? countryDisplayName({ name: a.nodeName }, lang) : a.nodeName;

export default function TresoriersPage() {
  const { t, i18n } = useTranslation();
  const lang = appLang(i18n);
  const dateLocale = (i18n.resolvedLanguage || i18n.language) === "en" ? "en-GB" : "fr-FR";
  const qc = useQueryClient();
  const { push } = useToasts();

  const [ministryId, setMinistryId] = useState("");
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounced(search);
  const [assignOpen, setAssignOpen] = useState(false);
  const [revoking, setRevoking] = useState<TreasurerAssignmentResponse | null>(null);

  const ministriesQ = useQuery({ queryKey: ["ministries"], queryFn: listMinistries });
  const ministries = ministriesQ.data ?? [];
  const ministryName = ministries.find((m) => m.id === ministryId)?.name ?? "";

  // Le serveur n'a pas de filtre `ministryId` : un SUPER_ADMIN reçoit toutes les nominations actives
  // de la plateforme ; on ne garde que celles du ministère choisi.
  const treasurersQ = useQuery({
    queryKey: ["treasurers"],
    queryFn: () => listTreasurers(),
    enabled: !!ministryId,
  });

  const rows = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    return (treasurersQ.data ?? [])
      .filter((a) => a.active && a.ministryId === ministryId)
      .filter((a) => !q
        || (a.userFullName ?? "").toLowerCase().includes(q)
        || (a.userUsername ?? "").toLowerCase().includes(q)
        || a.nodeName.toLowerCase().includes(q)
        || placeName(a, "en").toLowerCase().includes(q))
      .map((a) => ({ ...a, _key: a.id }));
  }, [treasurersQ.data, ministryId, debouncedSearch]);

  const totalForMinistry = useMemo(
    () => (treasurersQ.data ?? []).filter((a) => a.active && a.ministryId === ministryId).length,
    [treasurersQ.data, ministryId],
  );

  const revokeM = useMutation({
    mutationFn: (a: TreasurerAssignmentResponse) => revokeTreasurer(a.id),
    onSuccess: (_v, a) => {
      qc.invalidateQueries({ queryKey: ["treasurers"] });
      setRevoking(null);
      push({
        kind: "ok",
        title: t("treasurers.revokedToast"),
        msg: t("treasurers.revokedToastMsg", { person: a.userFullName ?? t("treasurers.deletedAccount"), node: placeName(a, lang) }),
      });
    },
    onError: (e: unknown) => push({ kind: "error", title: t("treasurers.revokeFailToast"), msg: errMsg(t, e) }),
  });

  const unknown = t("treasurers.deletedAccount");
  const columns = [
    {
      label: t("treasurers.colPerson"),
      render: (a: TreasurerAssignmentResponse) => (
        <div>
          <div style={{ fontWeight: 500 }}>{a.userFullName ?? unknown}</div>
          {a.userUsername && <div style={{ color: "var(--ink-500)", fontSize: 12 }}>{a.userUsername}</div>}
        </div>
      ),
    },
    {
      label: t("treasurers.colScale"),
      render: (a: TreasurerAssignmentResponse) => <Badge tone={TYPE_TONE[a.nodeType] ?? "gray"}>{t(`treasurers.nodeType.${a.nodeType}`)}</Badge>,
    },
    { label: t("treasurers.colNode"), render: (a: TreasurerAssignmentResponse) => <span style={{ fontWeight: 500 }}>{placeName(a, lang)}</span> },
    { label: t("treasurers.colAssignedBy"), render: (a: TreasurerAssignmentResponse) => <span style={{ color: "var(--ink-600)" }}>{a.createdByName ?? "—"}</span> },
    { label: t("treasurers.colAssignedAt"), render: (a: TreasurerAssignmentResponse) => <span style={{ color: "var(--ink-500)" }}>{fmtDate(a.createdAt, dateLocale)}</span> },
    {
      label: "",
      style: { width: 1 },
      render: (a: TreasurerAssignmentResponse) => (
        <Button size="sm" variant="ghost" iconL={<Icons.Trash size={14} />} onClick={() => setRevoking(a)}>
          {t("treasurers.revoke")}
        </Button>
      ),
    },
  ];

  return (
    <>
      <TopBar
        title={t("treasurers.title")}
        crumbs={[t("common.jexcellence"), t("nav.treasurers")]}
        actions={
          <Button variant="primary" iconL={<Icons.Plus size={14} />} disabled={!ministryId} onClick={() => setAssignOpen(true)}>
            {t("treasurers.assign")}
          </Button>
        }
      />
      <div className="content">
        <p style={{ color: "var(--ink-600)", marginTop: 0, marginBottom: 16, maxWidth: 820 }}>{t("treasurers.intro")}</p>

        <div className="card" style={{ padding: 0 }}>
          <div style={{ display: "flex", gap: 12, padding: "12px 16px", flexWrap: "wrap", borderBottom: "1px solid var(--line,#eee)" }}>
            <Field label={t("treasurers.filterMinistry")}>
              <Select value={ministryId} onChange={(e) => setMinistryId(e.target.value)}>
                <option value="">{t("treasurers.pickMinistry")}</option>
                {ministries.map((m: MinistryResponse) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </Select>
            </Field>
            <Field label={t("treasurers.filterSearch")}>
              <Input
                icon={<Icons.Search size={14} />}
                placeholder={t("treasurers.searchPlaceholder")}
                value={search}
                disabled={!ministryId}
                onChange={(e) => setSearch(e.target.value)}
              />
            </Field>
          </div>

          {!ministryId ? (
            <div style={{ padding: 40, textAlign: "center", color: "var(--ink-500)" }}>
              {ministriesQ.isError ? errMsg(t, ministriesQ.error) : t("treasurers.pickMinistryHint")}
            </div>
          ) : treasurersQ.isLoading ? (
            <div style={{ padding: 24, color: "var(--ink-500)" }}>{t("common.loading")}</div>
          ) : treasurersQ.isError ? (
            <div style={{ padding: 24, color: "var(--err)" }}>
              {errMsg(t, treasurersQ.error)}{" "}
              <Button size="sm" variant="ghost" onClick={() => treasurersQ.refetch()}>{t("common.retry")}</Button>
            </div>
          ) : rows.length === 0 ? (
            <div style={{ padding: 24, color: "var(--ink-500)" }}>
              {totalForMinistry === 0 ? t("treasurers.empty") : t("treasurers.noMatch")}
            </div>
          ) : (
            <>
              <div style={{ padding: "10px 16px", borderBottom: "1px solid var(--line,#eee)", color: "var(--ink-500)", fontSize: 12.5 }}>
                {t("treasurers.count", { count: totalForMinistry })}
              </div>
              <Table columns={columns} rows={rows} zebra />
            </>
          )}
        </div>
      </div>

      {assignOpen && ministryId && (
        <AssignTreasurerModal
          ministryId={ministryId}
          ministryName={ministryName}
          existing={(treasurersQ.data ?? []).filter((a) => a.active && a.ministryId === ministryId)}
          onClose={() => setAssignOpen(false)}
        />
      )}

      {/* Confirmation du retrait */}
      <Modal
        open={!!revoking}
        onClose={() => !revokeM.isPending && setRevoking(null)}
        title={t("treasurers.revokeTitle")}
        sub={revoking ? `${revoking.userFullName ?? unknown} · ${t(`treasurers.nodeType.${revoking.nodeType}`)} ${placeName(revoking, lang)}` : undefined}
        footer={
          <>
            <Button variant="ghost" disabled={revokeM.isPending} onClick={() => setRevoking(null)}>{t("common.cancel")}</Button>
            <Button variant="danger" disabled={revokeM.isPending} onClick={() => revoking && revokeM.mutate(revoking)}>
              {revokeM.isPending ? t("common.loading") : t("treasurers.confirmRevoke")}
            </Button>
          </>
        }
      >
        <p style={{ margin: 0, color: "var(--ink-600)" }}>{t("treasurers.revokeWarning")}</p>
      </Modal>
    </>
  );
}

/**
 * « Nommer un trésorier » : un nœud (n'importe quel niveau sous une nation), puis une personne du
 * ministère (recherche serveur), puis « Nommer ». L'erreur reste affichée DANS la modale, à côté du
 * choix qui l'a provoquée.
 */
function AssignTreasurerModal({
  ministryId, ministryName, existing, onClose,
}: {
  ministryId: string;
  ministryName: string;
  /** Nominations actives du ministère — pour dire qui l'est déjà sur le nœud choisi. */
  existing: TreasurerAssignmentResponse[];
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = appLang(i18n);
  const qc = useQueryClient();
  const { push } = useToasts();
  const { tree } = useMinistryTree(ministryId, ministryName);
  const inOrgTree = useMemo(() => nodesInOrgTree(tree), [tree]);

  const [scope, setScope] = useState<ScopeValue | null>(null);
  const [node, setNode] = useState<TreeNode | null>(null);
  const [userId, setUserId] = useState("");
  const [user, setUser] = useState<UserRef | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  const findNode = (id: string | null): TreeNode | null => {
    if (!tree || !id) return null;
    const stack = [tree];
    while (stack.length) {
      const n = stack.pop()!;
      if (n.id === id) return n;
      stack.push(...n.children);
    }
    return null;
  };

  const onNodeChange = (v: ScopeValue) => {
    setScope(v);
    setNode(findNode(v.id));
    setError(null);
  };

  const alreadyOnNode = node ? existing.filter((a) => a.nodeId === node.id) : [];

  const assignM = useMutation({
    mutationFn: () => assignTreasurer({ userId, nodeId: node!.id }),
    onSuccess: (a) => {
      qc.invalidateQueries({ queryKey: ["treasurers"] });
      push({
        kind: "ok",
        title: t("treasurers.assignedToast"),
        msg: t("treasurers.assignedToastMsg", { person: a.userFullName ?? user?.fullName ?? "", node: placeName(a, lang) }),
      });
      onClose();
    },
    onError: (e: unknown) => setError(errMsg(t, e)),
  });

  const canSubmit = !!node && !!userId && !assignM.isPending;

  return (
    <Modal
      open
      size="lg"
      onClose={() => !assignM.isPending && onClose()}
      title={t("treasurers.assignTitle")}
      sub={ministryName}
      footer={
        <>
          <Button variant="ghost" disabled={assignM.isPending} onClick={onClose}>{t("common.cancel")}</Button>
          <Button variant="primary" disabled={!canSubmit} onClick={() => { setError(null); assignM.mutate(); }}>
            {assignM.isPending ? t("common.saving") : t("treasurers.confirmAssign")}
          </Button>
        </>
      }
    >
      <div style={{ display: "grid", gap: 16 }}>
        <Field label={t("treasurers.nodeLabel")} hint={t("treasurers.nodeHint")}>
          <ScopeTreePicker
            ministryId={ministryId}
            ministryName={ministryName}
            value={scope}
            onChange={onNodeChange}
            rootLabel={ministryName}
            isSelectable={(n) => n.level !== "MINISTRY" && inOrgTree.has(n.id)}
            disabledHint={(n) => (n.level === "MINISTRY" ? t("treasurers.rootNotSelectable") : t("treasurers.outsideTree"))}
          />
        </Field>

        {node && (
          <div style={{ fontSize: 13, color: "var(--ink-600)" }}>
            <div>
              {t("treasurers.selectedNode")}{" "}
              <strong>{t(`subscriptions.level.${node.level}`)} · {node.name}</strong>
            </div>
            <div style={{ marginTop: 4, color: "var(--ink-500)" }}>
              {alreadyOnNode.length === 0
                ? t("treasurers.noneOnNode")
                : t("treasurers.alreadyOnNode", { names: alreadyOnNode.map((a) => a.userFullName ?? t("treasurers.deletedAccount")).join(", ") })}
            </div>
          </div>
        )}

        <RemoteUserCombobox
          ministryId={ministryId}
          value={userId}
          selected={user}
          onChange={(id, u?: AdminUserResponse) => { setUserId(id); setUser(u); setError(null); }}
          t={t}
          excludeIds={alreadyOnNode.map((a) => a.userId)}
          // Un compte désactivé ne se connecte plus : le nommer n'aurait aucun effet.
          filter={(u) => u.active}
          label={t("treasurers.personLabel")}
          hint={t("treasurers.personHint")}
        />
        {user && (
          <div style={{ fontSize: 13, color: "var(--ink-600)", marginTop: -8 }}>
            {t("treasurers.selectedPerson")} <strong>{user.fullName}</strong> — {userLogin(user)}
          </div>
        )}

        {error && (
          <div role="alert" style={{ color: "var(--err)", fontSize: 13.5, display: "flex", gap: 6, alignItems: "flex-start" }}>
            <Icons.Warning size={16} /> <span>{error}</span>
          </div>
        )}
      </div>
    </Modal>
  );
}
