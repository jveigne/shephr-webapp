import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button, Modal } from "@/components/primitives";
import { useToasts } from "@/context/ToastContext";
import { generateResetCode, type AdminResetCode, type AdminUserResponse } from "@/services/userService";

/** Numéro au format wa.me (indicatif + numéro national sans zéro de tête), ou `null` s'il manque une partie. */
function waNumber(r: AdminResetCode): string | null {
  const cc = (r.countryCode ?? "").replace(/\D/g, "");
  const raw = (r.phoneNumber ?? "").trim();
  const digits = raw.replace(/\D/g, "");
  if (!digits) return null;
  if (raw.startsWith("+")) return digits;
  return cc ? cc + digits.replace(/^0+/, "") : null;
}

/** JP 30/12 — code de réinitialisation à remettre à une personne sans adresse e-mail. Monté avec `key={user.id}`. */
export function ResetCodeModal({ user, onClose }: { user: AdminUserResponse; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const { push } = useToasts();
  const [result, setResult] = useState<AdminResetCode | null>(null);
  const fail = (e: unknown) => push({ kind: "error", title: t("common.failure"), msg: e instanceof Error ? e.message : t("common.error") });
  const generate = useMutation({ mutationFn: () => generateResetCode(user.id), onSuccess: setResult, onError: fail });

  const message = result
    ? t("users.codeMessage", { identifier: result.identifier, code: result.code, interpolation: { escapeValue: false } })
    : "";
  const number = result ? waNumber(result) : null;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message);
      push({ kind: "ok", title: t("users.codeCopied"), msg: "" });
    } catch (e) { fail(e); }
  };

  return (
    <Modal open onClose={onClose} title={t("users.codeTitle")} sub={user.fullName}
      footer={result
        ? <><Button variant="ghost" onClick={copy}>{t("users.codeCopy")}</Button>
            <Button variant="primary" onClick={() => window.open(`https://wa.me/${number ?? ""}?text=${encodeURIComponent(message)}`, "_blank", "noopener")}>
              {t("users.codeWhatsapp")}</Button></>
        : <><Button variant="ghost" onClick={onClose}>{t("common.cancel")}</Button>
            <Button variant="primary" disabled={!user.username || generate.isPending} onClick={() => generate.mutate()}>
              {generate.isPending ? t("common.loading") : t("users.codeGenerate")}</Button></>}>
      {result ? (
        <div style={{ textAlign: "center" }}>
          <div style={{ fontFamily: "var(--font-mono)", fontSize: 34, letterSpacing: 8, color: "var(--ink-900)" }}>{result.code}</div>
          <p style={{ margin: "10px 0 0", color: "var(--ink-600)" }}>
            {t("users.codeFor", {
              identifier: result.identifier, interpolation: { escapeValue: false },
              date: new Date(result.expiresAt).toLocaleString(i18n.language, { dateStyle: "short", timeStyle: "short" }),
            })}
          </p>
          <p style={{ margin: "8px 0 0", fontSize: 13, color: "var(--ink-500)" }}>
            {number ? t("users.codeOnce") : `${t("users.codeOnce")} ${t("users.codeNoPhone")}`}
          </p>
        </div>
      ) : (
        <p style={{ margin: 0, color: "var(--ink-600)" }}>{t(user.username ? "users.codeIntro" : "users.codeNoUsername")}</p>
      )}
    </Modal>
  );
}
