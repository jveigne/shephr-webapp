import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Badge, Button, Modal, Toggle } from "@/components/primitives";
import { Icons } from "@/components/icons";
import { useToasts } from "@/context/ToastContext";
import { ApiRequestError } from "@/services/api";
import { fetchOffersSwitch, updateOffersSwitch } from "@/services/platformService";

const QUERY_KEY = ["platform", "offers-switch"];

/**
 * « Offres actives » (JP 29/12) : coupé, plus aucun contrôle d'offre payante dans les applications ; remis, le
 * fonctionnement payant revient tel quel. L'état n'est JAMAIS supposé : sans réponse du serveur, pas
 * d'interrupteur. Il ne bouge qu'après confirmation, puis réponse du serveur.
 */
export function OffersSwitchCard({ onOpenSubscriptions }: { onOpenSubscriptions: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { push } = useToasts();
  /** Position demandée, en attente de confirmation ; `null` = modale fermée. */
  const [target, setTarget] = useState<boolean | null>(null);

  const q = useQuery({ queryKey: QUERY_KEY, queryFn: fetchOffersSwitch });
  const live = q.data?.liveStripeSubscriptions ?? 0;

  const saveM = useMutation({
    mutationFn: (enabled: boolean) => updateOffersSwitch(enabled),
    onSuccess: (state) => {
      qc.setQueryData(QUERY_KEY, state);
      setTarget(null);
      push({ kind: "ok", title: t(state.enabled ? "offersSwitch.onToast" : "offersSwitch.offToast"), msg: "" });
    },
    // La modale reste ouverte avec l'erreur ; l'état réel est relu (la réponse a pu se perdre après l'écriture).
    onError: () => { void qc.invalidateQueries({ queryKey: QUERY_KEY }); },
  });

  const ask = (next: boolean) => {
    saveM.reset();
    void q.refetch(); // le nombre d'abonnements Stripe annoncé doit être celui de maintenant
    setTarget(next);
  };
  const close = () => { if (!saveM.isPending) setTarget(null); };
  const errText = (e: unknown) => {
    if (e instanceof ApiRequestError && e.status === 403) return t("offersSwitch.refused");
    return e instanceof Error ? e.message : t("common.error");
  };

  return (
    <div className="card" style={{ marginBottom: 18, padding: 16 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <h3 style={{ margin: 0 }}>{t("offersSwitch.title")}</h3>
        {q.data && (
          <Badge tone={q.data.enabled ? "ok" : "gray"} dot>
            {t(q.data.enabled ? "offersSwitch.stateOn" : "offersSwitch.stateOff")}
          </Badge>
        )}
        <span style={{ flex: 1 }} />
        {q.data && (
          <Toggle checked={q.data.enabled} onChange={ask} label={t("offersSwitch.title")} />
        )}
      </div>
      {q.isLoading ? (
        <p style={{ margin: "8px 0 0", color: "var(--ink-500)" }}>{t("common.loading")}</p>
      ) : !q.data ? (
        <p role="alert" style={{ margin: "8px 0 0", color: "var(--err)" }}>
          {t("offersSwitch.loadError")} {errText(q.error)}{" "}
          <Button size="sm" variant="ghost" onClick={() => q.refetch()}>{t("common.retry")}</Button>
        </p>
      ) : (
        <>
          <p className="section-sub" style={{ margin: "8px 0 0" }}>
            {t(q.data.enabled ? "offersSwitch.hintOn" : "offersSwitch.hintOff")}
          </p>
          {!q.data.enabled && live > 0 && (
            <StripeWarning count={live} onOpenSubscriptions={onOpenSubscriptions} />
          )}
        </>
      )}

      <Modal
        open={target !== null}
        onClose={close}
        title={t(target ? "offersSwitch.onTitle" : "offersSwitch.offTitle")}
        footer={
          <>
            <Button variant="ghost" disabled={saveM.isPending} onClick={close}>{t("common.cancel")}</Button>
            <Button
              variant={target ? "primary" : "danger"}
              disabled={saveM.isPending}
              onClick={() => target !== null && saveM.mutate(target)}
            >
              {saveM.isPending ? t("common.saving") : t(target ? "offersSwitch.onConfirm" : "offersSwitch.offConfirm")}
            </Button>
          </>
        }
      >
        <ul style={{ margin: 0, paddingLeft: 18, color: "var(--ink-700)", display: "grid", gap: 8 }}>
          {(target ? ["onEffect1", "onEffect2", "onEffect3"] : ["offEffect1", "offEffect2", "offEffect3"]).map((k) => (
            <li key={k}>{t(`offersSwitch.${k}`)}</li>
          ))}
        </ul>
        {target === false && live > 0 && <StripeWarning count={live} />}
        {saveM.isError && (
          <p role="alert" style={{ margin: "12px 0 0", color: "var(--err)" }}>
            {t("offersSwitch.saveError")} {errText(saveM.error)}
          </p>
        )}
      </Modal>
    </div>
  );
}

function StripeWarning({ count, onOpenSubscriptions }: { count: number; onOpenSubscriptions?: () => void }) {
  const { t } = useTranslation();
  return (
    <div style={{ marginTop: 12, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", color: "var(--err)", fontSize: 13.5 }}>
      <Icons.Warning size={16} />
      <span style={{ flex: "1 1 260px" }}>{t("offersSwitch.stripeWarning", { count })}</span>
      {onOpenSubscriptions && (
        <Button size="sm" variant="ghost" onClick={onOpenSubscriptions}>{t("offersSwitch.openSubscriptions")}</Button>
      )}
    </div>
  );
}
