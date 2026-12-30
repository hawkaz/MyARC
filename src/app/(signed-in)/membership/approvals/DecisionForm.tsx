"use client";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { Button, ConfirmDialog, TextField } from "@/ui";
import { decideApplication } from "./actions";
import styles from "./approvals.module.css";
import { MAX_MESSAGE_LENGTH, MESSAGE_FIELD } from "./limits";

// The intents decideApplication takes.
const APPROVE = "approve";
const ASK = "ask";
const MESSAGE = "message";
const REJECT = "reject";
const ARIA_VALIDATION = "aria";
const APPROVE_HELP = "decision-approve-help";

/**
 * The approver's choices for an undecided application: approve (the primary action), or write to
 * the applicant to ask for more information, send a message or reject. Rejecting asks first, and
 * only once there is a message. While the applicant owes an answer (waiting), only a message or a
 * rejection is possible. The page gives it a new key after each try, so the buttons come back.
 */
export function DecisionForm({
  applicationId,
  name,
  waiting,
  householdCount = 0,
  error,
}: {
  applicationId: string;
  name: string;
  waiting: boolean;
  householdCount?: number;
  error?: string | undefined;
}) {
  const t = useTranslations("approvals");
  const form = useRef<HTMLFormElement>(null);
  const intent = useRef<HTMLInputElement>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState(false);
  const fieldError = missing ? t("errors.message.required") : error;
  const submit = (value: string) => {
    intent.current!.value = value;
    setBusy(true);
    form.current!.requestSubmit();
  };
  const reject = () => {
    const field = document.getElementById(MESSAGE_FIELD) as HTMLTextAreaElement | null;
    if (!field?.value.trim()) {
      setMissing(true);
      field?.focus();
      return;
    }
    setConfirming(true);
  };
  return (
    <form ref={form} action={decideApplication} className={styles.form} aria-busy={busy}>
      <input type="hidden" name="applicationId" value={applicationId} />
      <input ref={intent} type="hidden" name="intent" value={MESSAGE} />
      <TextField
        id={MESSAGE_FIELD}
        name="message"
        label={t("message")}
        description={t("messageHelp")}
        multiline
        // The server checks the message; the browser must not block a corrected one because the last try was refused.
        validationBehavior={ARIA_VALIDATION}
        maxLength={MAX_MESSAGE_LENGTH}
        onChange={() => setMissing(false)}
        {...(fieldError ? { isInvalid: true, errorMessage: fieldError } : {})}
      />
      <p id={APPROVE_HELP} className="ma-help">
        {waiting ? t("waitingHelp") : householdCount > 0 ? t("approveHelpHousehold", { count: householdCount }) : t("approveHelp")}
      </p>
      <div className={styles.actions}>
        {!waiting && (
          <>
            <Button variant="primary" isUnavailable={busy} onPress={() => submit(APPROVE)} aria-describedby={APPROVE_HELP}>
              {t("approve")}
            </Button>
            <Button isUnavailable={busy} onPress={() => submit(ASK)}>
              {t("ask")}
            </Button>
          </>
        )}
        <Button variant={waiting ? "primary" : "secondary"} isUnavailable={busy} onPress={() => submit(MESSAGE)}>
          {t("send")}
        </Button>
      </div>
      <div className={styles.separate}>
        <Button variant="danger" isUnavailable={busy} onPress={reject}>
          {t("reject")}
        </Button>
      </div>
      <ConfirmDialog
        isOpen={confirming}
        onOpenChange={setConfirming}
        title={t("rejectTitle", { name })}
        confirmLabel={t("reject")}
        cancelLabel={t("cancel")}
        busyText={busy ? t("rejecting") : undefined}
        onConfirm={() => submit(REJECT)}
      >
        {t("rejectBody")}
      </ConfirmDialog>
    </form>
  );
}
