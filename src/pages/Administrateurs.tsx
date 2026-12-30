import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Button, Field, Input, Modal, Select, Table, TopBar } from "@/components/primitives";
import { Icons } from "@/components/icons";
import { ScopeTreePicker } from "@/components/ScopeTreePicker";
import { RemoteUserCombobox, type UserRef } from "@/components/UserCombobox";
import { useToasts } from "@/context/ToastContext";
import { useDebounced } from "@/hooks/useDebounced";
import { useMinistryTree } from "@/hooks/useMinistryTree";
import { flattenTree } from "@/lib/orgTree";
import { ApiRequestError } from "@/services/api";
import { listMinistries } from "@/services/ministryService";
import { userLogin } from "@/services/userService";
import {
  grantOrgDelegation, listCityTeams, listOrgDelegations, revokeOrgDelegation,
  type DelegationKind, type OrgDelegation,
} from "@/services/orgDelegationService";

// Lot « Organisation Yaoundé » (JP 29/12, contrat §6.3 et §11.2) — nommer / retirer les administrateurs de
// ville et d'équipe. Seule la DÉLÉGATION se gère ici : comptes, équipes, centres et quartiers se gèrent dans
// l'espace ministère Shephr, par les personnes nommées.

const KINDS: DelegationKind[] = ["CITY", "TEAM"];
const QUERY_KEY = ["org-delegations"];

/** Code d'erreur traduit (`cityAdmins.errors.*`), repli sur le message du serveur. Un 403 sans code reste lisible. */
function errMsg(t: TFunction, e: unknown): string {
  if (e instanceof ApiRequestError) {
    for (const code of [e.code, e.status === 403 ? "UNAUTHORIZED_ACCESS" : null]) {
      if (!code) continue;
      const key = `cityAdmins.errors.${code}`;
      const tr = t(key);
      if (tr !== key) return tr;
    }
  }
  return e instanceof Error ? e.message : t("common.error");
}

function fmtDate(iso: string | null, locale: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" });
}

/** « Yaoundé » ou « Équipe A · Yaoundé ». */
const placeOf = (d: OrgDelegation) => [d.team?.name, d.city.name].filter(Boolean).join(" · ") || "—";

export default function AdministrateursPage() {
  const { t, i18n } = useTranslation();
  const dateLocale = (i18n.resolvedLanguage || i18n.language) === "en" ? "en-GB" : "fr-FR";
  const qc = useQueryClient();
  const { push } = useToasts();

  const [kind, setKind] = useState<DelegationKind>("CITY");
  const [cityId, setCityId] = useState("");
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounced(search);
  const [appointOpen, setAppointOpen] = useState(false);
  const [revoking, setRevoking] = useState<OrgDelegation | null>(null);

  // Une seule liste pour les deux onglets et la modale : quelques dizaines de lignes au plus.
  const delegationsQ = useQuery({ queryKey: QUERY_KEY, queryFn: listOrgDelegations });
  const all = useMemo(() => delegationsQ.data ?? [], [delegationsQ.data]);
  const ofKind = useMemo(() => all.filter((d) => d.kind === kind), [all, kind]);
  const cities = useMemo(() => {
    const byId = new Map(all.map((d) => [d.city.id, d.city.name ?? "—"]));
    return [...byId].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, "fr"));
  }, [all]);
  // Le dernier administrateur d'une ville retiré, elle quitte la liste : son filtre ne doit pas rester actif.
  const activeCityId = cities.some((c) => c.id === cityId) ? cityId : "";

  const rows = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    return ofKind
      .filter((d) => !activeCityId || d.city.id === activeCityId)
      .filter((d) => !q || [d.user.fullName, d.user.username, d.city.name, d.team?.name].some((v) => (v ?? "").toLowerCase().includes(q)))
      .map((d) => ({ ...d, _key: d.id }));
  }, [ofKind, activeCityId, debouncedSearch]);

  const personName = (d: OrgDelegation) => d.user.fullName ?? t("cityAdmins.deletedAccount");

  const revokeM = useMutation({
    mutationFn: (d: OrgDelegation) => revokeOrgDelegation(d.id),
    onSuccess: (_v, d) => {
      void qc.invalidateQueries({ queryKey: QUERY_KEY });
      setRevoking(null);
      push({ kind: "ok", title: t("cityAdmins.revokedToast"), msg: t("cityAdmins.revokedToastMsg", { person: personName(d), place: placeOf(d) }) });
    },
  });
  const askRevoke = (d: OrgDelegation) => { revokeM.reset(); setRevoking(d); };
  const closeRevoke = () => { if (!revokeM.isPending) setRevoking(null); };

  const columns = [
    {
      label: t("cityAdmins.colPerson"),
      render: (d: OrgDelegation) => (
        <div>
          <div style={{ fontWeight: 500 }}>{personName(d)}</div>
          {d.user.username && <div style={{ color: "var(--ink-500)", fontSize: 12 }}>{d.user.username}</div>}
        </div>
      ),
    },
    ...(kind === "TEAM" ? [{ label: t("cityAdmins.colTeam"), render: (d: OrgDelegation) => <span style={{ fontWeight: 500 }}>{d.team?.name ?? "—"}</span> }] : []),
    { label: t("cityAdmins.colCity"), render: (d: OrgDelegation) => <span style={{ fontWeight: 500 }}>{d.city.name ?? "—"}</span> },
    { label: t("cityAdmins.colAppointedBy"), render: (d: OrgDelegation) => <span style={{ color: "var(--ink-600)" }}>{d.appointedByName ?? "—"}</span> },
    { label: t("cityAdmins.colAppointedAt"), render: (d: OrgDelegation) => <span style={{ color: "var(--ink-500)" }}>{fmtDate(d.appointedAt, dateLocale)}</span> },
    {
      label: "",
      style: { width: 1 },
      render: (d: OrgDelegation) => (
        <Button size="sm" variant="ghost" iconL={<Icons.Trash size={14} />} onClick={() => askRevoke(d)}>
          {t("cityAdmins.revoke")}
        </Button>
      ),
    },
  ];

  return (
    <>
      <TopBar
        title={t("cityAdmins.title")}
        crumbs={[t("common.jexcellence"), t("nav.cityAdmins")]}
        actions={
          <Button variant="primary" iconL={<Icons.Plus size={14} />} disabled={!delegationsQ.data} onClick={() => setAppointOpen(true)}>
            {t(`cityAdmins.appoint.${kind}`)}
          </Button>
        }
      />
      <div className="content">
        <p style={{ color: "var(--ink-600)", marginTop: 0, marginBottom: 16, maxWidth: 820 }}>{t("cityAdmins.intro")}</p>
        <div className="tabs">
          {KINDS.map((k) => (
            <button key={k} className={`tab ${kind === k ? "active" : ""}`} onClick={() => setKind(k)}>
              {t(`cityAdmins.tab.${k}`)}
            </button>
          ))}
        </div>
        <p className="section-sub" style={{ marginTop: 0, maxWidth: 820 }}>{t(`cityAdmins.rights.${kind}`)}</p>

        <div className="card" style={{ padding: 0 }}>
          <div style={{ display: "flex", gap: 12, padding: "12px 16px", flexWrap: "wrap", borderBottom: "1px solid var(--line,#eee)" }}>
            <Field label={t("cityAdmins.filterCity")}>
              <Select value={activeCityId} onChange={(e) => setCityId(e.target.value)}>
                <option value="">{t("cityAdmins.allCities")}</option>
                {cities.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </Field>
            <Field label={t("cityAdmins.filterSearch")}>
              <Input
                icon={<Icons.Search size={14} />}
                placeholder={t("cityAdmins.searchPlaceholder")}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </Field>
          </div>

          {delegationsQ.isLoading ? (
            <div style={{ padding: 24, color: "var(--ink-500)" }}>{t("common.loading")}</div>
          ) : delegationsQ.isError ? (
            <div role="alert" style={{ padding: 24, color: "var(--err)" }}>
              {errMsg(t, delegationsQ.error)}{" "}
              <Button size="sm" variant="ghost" onClick={() => delegationsQ.refetch()}>{t("common.retry")}</Button>
            </div>
          ) : rows.length === 0 ? (
            <div style={{ padding: 24, color: "var(--ink-500)" }}>
              {ofKind.length === 0 ? t(`cityAdmins.empty.${kind}`) : t("cityAdmins.noMatch")}
            </div>
          ) : (
            <Table columns={columns} rows={rows} zebra />
          )}
        </div>
      </div>

      {appointOpen && <AppointModal kind={kind} existing={ofKind} onClose={() => setAppointOpen(false)} />}

      <Modal
        open={!!revoking}
        onClose={closeRevoke}
        title={t("cityAdmins.revokeTitle")}
        sub={revoking ? `${personName(revoking)} · ${placeOf(revoking)}` : undefined}
        footer={
          <>
            <Button variant="ghost" disabled={revokeM.isPending} onClick={closeRevoke}>{t("common.cancel")}</Button>
            <Button variant="danger" disabled={revokeM.isPending} onClick={() => revoking && revokeM.mutate(revoking)}>
              {revokeM.isPending ? t("common.loading") : t("cityAdmins.revoke")}
            </Button>
          </>
        }
      >
        <p style={{ margin: 0, color: "var(--ink-600)" }}>{t("cityAdmins.revokeWarning")}</p>
        {revokeM.isError && <ErrorLine text={errMsg(t, revokeM.error)} />}
      </Modal>
    </>
  );
}

function ErrorLine({ text }: { text: string }) {
  return (
    <div role="alert" style={{ marginTop: 12, color: "var(--err)", fontSize: 13.5, display: "flex", gap: 6, alignItems: "flex-start" }}>
      <Icons.Warning size={16} /> <span>{text}</span>
    </div>
  );
}

/** Ville, puis équipe (administrateur d'équipe seulement), puis personne. L'erreur reste dans la modale. */
function AppointModal({ kind, existing, onClose }: { kind: DelegationKind; existing: OrgDelegation[]; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { push } = useToasts();

  const ministriesQ = useQuery({ queryKey: ["ministries"], queryFn: listMinistries });
  const ministries = ministriesQ.data ?? [];
  const [pickedMinistryId, setPickedMinistryId] = useState("");
  // Un seul ministère (CMCI) : rien à choisir.
  const ministryId = pickedMinistryId || (ministries.length === 1 ? ministries[0].id : "");
  const ministryName = ministries.find((m) => m.id === ministryId)?.name ?? "";
  const { tree } = useMinistryTree(ministryId, ministryName);

  const [cityId, setCityId] = useState("");
  const [teamId, setTeamId] = useState("");
  const [userId, setUserId] = useState("");
  const [user, setUser] = useState<UserRef | undefined>(undefined);

  const cityName = useMemo(() => flattenTree(tree).find(({ node }) => node.id === cityId)?.node.name ?? "", [tree, cityId]);

  const teamsQ = useQuery({
    queryKey: ["city-teams", cityId],
    queryFn: () => listCityTeams(cityId),
    enabled: kind === "TEAM" && !!cityId,
  });
  const teams = (teamsQ.data ?? []).filter((x) => !x.archived);

  const placeChosen = !!cityId && (kind === "CITY" || !!teamId);
  const already = placeChosen ? existing.filter((d) => d.city.id === cityId && (kind === "CITY" || d.team?.id === teamId)) : [];

  const appointM = useMutation({
    mutationFn: () => grantOrgDelegation({ kind, cityId, ...(kind === "TEAM" ? { teamId } : {}), userId }),
    onSuccess: (d) => {
      void qc.invalidateQueries({ queryKey: QUERY_KEY });
      push({
        kind: "ok",
        title: t("cityAdmins.appointedToast"),
        msg: t("cityAdmins.appointedToastMsg", { person: d.user.fullName ?? user?.fullName ?? "", place: placeOf(d) }),
      });
      onClose();
    },
  });
  const busy = appointM.isPending;
  const canSubmit = placeChosen && !!userId && !already.some((d) => d.user.id === userId) && !busy;

  const clearPerson = () => { setUserId(""); setUser(undefined); };
  const pickMinistry = (id: string) => { setPickedMinistryId(id); setCityId(""); setTeamId(""); clearPerson(); appointM.reset(); };

  return (
    <Modal
      open
      size="lg"
      onClose={() => !busy && onClose()}
      title={t(`cityAdmins.appoint.${kind}`)}
      sub={ministryName || undefined}
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={onClose}>{t("common.cancel")}</Button>
          <Button variant="primary" disabled={!canSubmit} onClick={() => appointM.mutate()}>
            {busy ? t("common.saving") : t("cityAdmins.confirmAppoint")}
          </Button>
        </>
      }
    >
      <div style={{ display: "grid", gap: 16 }}>
        {ministriesQ.isLoading && <div style={{ color: "var(--ink-500)" }}>{t("common.loading")}</div>}
        {ministriesQ.isError && (
          <div role="alert" style={{ color: "var(--err)" }}>
            {errMsg(t, ministriesQ.error)}{" "}
            <Button size="sm" variant="ghost" onClick={() => ministriesQ.refetch()}>{t("common.retry")}</Button>
          </div>
        )}
        {ministries.length > 1 && (
          <Field label={t("cityAdmins.ministry")}>
            <Select value={ministryId} onChange={(e) => pickMinistry(e.target.value)}>
              <option value="">{t("cityAdmins.pickMinistry")}</option>
              {ministries.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </Select>
          </Field>
        )}

        {ministryId && (
          <Field label={cityName ? t("cityAdmins.cityChosen", { city: cityName }) : t("cityAdmins.cityLabel")} hint={t("cityAdmins.cityHint")}>
            <ScopeTreePicker
              ministryId={ministryId}
              ministryName={ministryName}
              value={cityId ? { level: "LOCALITY", id: cityId } : null}
              onChange={(v) => { setCityId(v.id ?? ""); setTeamId(""); appointM.reset(); }}
              rootLabel={ministryName}
              isSelectable={(n) => n.level === "LOCALITY"}
              disabledHint={() => t("cityAdmins.onlyCities")}
            />
          </Field>
        )}

        {kind === "TEAM" && cityId && (
          <Field label={t("cityAdmins.teamLabel")}>
            {teamsQ.isLoading ? (
              <div style={{ color: "var(--ink-500)", fontSize: 13 }}>{t("common.loading")}</div>
            ) : teamsQ.isError ? (
              <div role="alert" style={{ color: "var(--err)", fontSize: 13 }}>
                {errMsg(t, teamsQ.error)}{" "}
                <Button size="sm" variant="ghost" onClick={() => teamsQ.refetch()}>{t("common.retry")}</Button>
              </div>
            ) : teams.length === 0 ? (
              <div style={{ color: "var(--ink-600)", fontSize: 13 }}>{t("cityAdmins.noTeams")}</div>
            ) : (
              <Select value={teamId} onChange={(e) => { setTeamId(e.target.value); appointM.reset(); }}>
                <option value="">{t("cityAdmins.pickTeam")}</option>
                {teams.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </Select>
            )}
          </Field>
        )}

        {placeChosen && (
          <>
            <div style={{ fontSize: 13, color: "var(--ink-500)" }}>
              {already.length === 0
                ? t("cityAdmins.noneYet")
                : t("cityAdmins.already", { names: already.map((d) => d.user.fullName ?? t("cityAdmins.deletedAccount")).join(", ") })}
            </div>
            <RemoteUserCombobox
              ministryId={ministryId}
              value={userId}
              selected={user}
              onChange={(id, u) => { setUserId(id); setUser(u); appointM.reset(); }}
              t={t}
              excludeIds={already.map((d) => d.user.id)}
              filter={(u) => u.active}
              label={t("cityAdmins.personLabel")}
              hint={t("cityAdmins.personHint")}
            />
            {user && (
              <div style={{ fontSize: 13, color: "var(--ink-600)", marginTop: -8 }}>
                {t("cityAdmins.selectedPerson")} <strong>{user.fullName}</strong> — {userLogin(user)}
              </div>
            )}
          </>
        )}

        {appointM.isError && <ErrorLine text={errMsg(t, appointM.error)} />}
      </div>
    </Modal>
  );
}
