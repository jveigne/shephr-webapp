import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Icons } from "@/components/icons";
import { Badge, Button, Field, Input, Modal } from "@/components/primitives";
import { useToasts } from "@/context/ToastContext";
import { useDebounced } from "@/hooks/useDebounced";
import {
  COUNTRY_CODE_RE,
  DOCUMENT_MAIL_MESSAGE_MAX as MESSAGE_MAX,
  DOCUMENT_MAIL_SUBJECT_MAX as SUBJECT_MAX,
  canMailDocument,
  countDocumentMailRecipients,
  sendDocumentsMail,
  type AdminDocument,
} from "@/services/documentService";

const listTitle = { fontSize: 11, textTransform: "uppercase" as const, letterSpacing: 0.5, color: "var(--ink-400)", fontWeight: 600, margin: "0 0 6px" };

/**
 * Envoi de documents par e-mail aux comptes d'un ministère filtrés par indicatif pays (identifiant
 * renseigné) — /admin/documents/mail. Aucune pièce jointe : un bouton par document vers son lien
 * universel, qui l'ouvre dans l'application. Le message est fixe ; l'aperçu reprend le texte du
 * backend (catalogue `mail/messages*.properties`, clés `email.documentsShared.*`).
 */
export function DocumentMailModal({
  open, onClose, onSent, ministryId, ministryName, documents, errText,
}: {
  open: boolean;
  onClose: () => void;
  onSent: () => void;
  ministryId: string;
  ministryName: string;
  documents: AdminDocument[];
  errText: (e: unknown) => string;
}) {
  const { t } = useTranslation();
  const { push } = useToasts();
  const [countryCode, setCountryCode] = useState("+237");
  const code = useDebounced(countryCode.trim());
  const codeValid = COUNTRY_CODE_RE.test(code);

  const recipientsQ = useQuery({
    queryKey: ["document-mail-recipients", ministryId, code],
    queryFn: () => countDocumentMailRecipients(ministryId, code),
    enabled: open && !!ministryId && codeValid,
  });

  const sendable = documents.filter(canMailDocument);
  const blocked = documents.filter((d) => !canMailDocument(d));
  const reachable = recipientsQ.data?.reachable ?? 0;
  const canSend = codeValid && blocked.length === 0 && documents.length > 0 && reachable > 0 && !recipientsQ.isFetching;

  // Objet et corps préremplis avec le texte par défaut. Laissés tels quels (ou vidés), ils ne sont PAS
  // envoyés : chaque destinataire reçoit alors le texte par défaut dans SA langue. Modifiés, ils partent
  // tels quels à tout le monde.
  const many = documents.length > 1;
  const p = (k: string, o?: Record<string, unknown>) => t(`documents.mail.preview.${k}`, o);
  const defaultSubject = p(many ? "subjectMany" : "subjectOne", { ministry: ministryName });
  const defaultBody = `${p(many ? "introMany" : "introOne", { ministry: ministryName })}\n\n${p(many ? "actionMany" : "actionOne")}`;
  const [subject, setSubject] = useState(defaultSubject);
  const [body, setBody] = useState(defaultBody);
  const customSubject = subject.trim() && subject.trim() !== defaultSubject ? subject.trim() : undefined;
  const customBody = body.trim() && body.trim() !== defaultBody ? body.trim() : undefined;
  const greeting = p("greeting", { name: p("sampleName") });
  const paragraphs = (body.trim() || defaultBody).split(/\n\s*\n/).map((s) => s.trim()).filter(Boolean);

  const sendM = useMutation({
    mutationFn: () => sendDocumentsMail({
      ministryId,
      countryCode: code,
      documentIds: documents.map((d) => d.id),
      subject: customSubject,
      message: customBody,
    }),
    onSuccess: (r) => {
      push({ kind: "ok", title: t("documents.mail.sentTitle"), msg: t("documents.mail.sentMsg", { count: r.recipients }) });
      onSent();
    },
    onError: (e) => push({ kind: "error", title: t("documents.mail.sendError"), msg: errText(e) }),
  });


  const close = sendM.isPending ? undefined : onClose;

  return (
    <Modal
      open={open}
      onClose={close}
      size="lg"
      title={t("documents.mail.title")}
      sub={t("documents.mail.sub", { ministry: ministryName })}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={sendM.isPending}>{t("common.cancel")}</Button>
          <Button variant="primary" iconL={<Icons.Mail size={14} />} disabled={!canSend || sendM.isPending} onClick={() => sendM.mutate()}>
            {sendM.isPending ? t("documents.mail.sending") : t("documents.mail.send")}
          </Button>
        </>
      }
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <Field label={t("documents.mail.countryLabel")} hint={t("documents.mail.countryHint")}>
          <Input value={countryCode} onChange={(e) => setCountryCode(e.target.value)} placeholder="+237" style={{ maxWidth: 160 }} />
          <div style={{ fontSize: 13, marginTop: 6 }}>
            {!codeValid ? (
              <span style={{ color: "var(--err)" }}>{t("documents.mail.countryInvalid")}</span>
            ) : recipientsQ.isFetching ? (
              <span style={{ color: "var(--ink-500)" }}>{t("documents.mail.recipientsLoading")}</span>
            ) : recipientsQ.isError ? (
              <span style={{ color: "var(--err)" }}>{errText(recipientsQ.error)}</span>
            ) : recipientsQ.data && reachable === 0 ? (
              <span style={{ color: "var(--err)" }}>{t("documents.mail.noRecipients")}</span>
            ) : recipientsQ.data ? (
              <span style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <Badge tone="ok" dot>{t("documents.mail.recipients", { count: reachable })}</Badge>
                {recipientsQ.data.matching > reachable && (
                  <span style={{ color: "var(--ink-500)" }}>
                    {t("documents.mail.recipientsSkipped", { count: recipientsQ.data.matching - reachable })}
                  </span>
                )}
              </span>
            ) : null}
          </div>
        </Field>

        {blocked.length > 0 && (
          <div>
            <p style={{ ...listTitle, color: "var(--err)" }}>{t("documents.mail.blockedTitle")}</p>
            <ul style={{ margin: 0, paddingLeft: 18, color: "var(--ink-700)", fontSize: 13.5 }}>
              {blocked.map((d) => <li key={d.id}>{d.title}</li>)}
            </ul>
            <p style={{ margin: "6px 0 0", fontSize: 13, color: "var(--err)" }}>{t("documents.mail.blockedHint")}</p>
          </div>
        )}

        <Field label={t("documents.mail.subjectLabel")}>
          <Input value={subject} maxLength={SUBJECT_MAX} onChange={(e) => setSubject(e.target.value)} placeholder={defaultSubject} />
        </Field>
        <Field label={t("documents.mail.bodyLabel")} hint={t("documents.mail.bodyHint")}>
          <textarea
            className="input"
            rows={6}
            maxLength={MESSAGE_MAX}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder={defaultBody}
          />
          <div style={{ display: "flex", gap: 12, alignItems: "center", fontSize: 12.5, color: "var(--ink-500)", marginTop: 4, flexWrap: "wrap" }}>
            <span>{customSubject || customBody ? t("documents.mail.customHint") : p("languageHint")}</span>
            {(customSubject || customBody) && (
              <button
                type="button"
                style={{ background: "none", border: 0, padding: 0, cursor: "pointer", color: "var(--green-800)", font: "inherit" }}
                onClick={() => { setSubject(defaultSubject); setBody(defaultBody); }}
              >
                {t("documents.mail.resetText")}
              </button>
            )}
          </div>
        </Field>

        <div>
          <p style={listTitle}>{t("documents.mail.previewTitle")}</p>
          <div style={{ border: "1px solid var(--line)", borderRadius: 8, padding: 12, background: "var(--bg-soft, transparent)" }}>
            <div style={{ fontWeight: 600, marginBottom: 8 }}>
              {t("documents.mail.previewSubject", { subject: subject.trim() || defaultSubject })}
            </div>
            <div style={{ fontSize: 13.5, color: "var(--ink-700)", display: "flex", flexDirection: "column", gap: 10 }}>
              <span>{greeting}</span>
              {paragraphs.map((para, i) => <span key={i} style={{ whiteSpace: "pre-wrap" }}>{para}</span>)}
              {sendable.map((d) => (
                <span key={d.id}>
                  <a
                    href={d.shareUrl!}
                    target="_blank"
                    rel="noreferrer"
                    style={{ display: "inline-block", padding: "10px 18px", background: "#2f4a3a", color: "#fff", borderRadius: 8, fontWeight: 600, textDecoration: "none" }}
                  >
                    {d.title}
                  </a>
                </span>
              ))}
              <span style={{ fontSize: 12.5, color: "var(--ink-500)" }}>{p("noApp")}</span>
              <span>{p("closing")}</span>
              <span style={{ whiteSpace: "pre-wrap" }}>{`${p("signature")}\n${p("noReply")}`}</span>
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
}
