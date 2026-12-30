"use client";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { Button, ConfirmDialog } from "@/ui";
import { decideChange } from "./actions";
import styles from "./changes.module.css";

const APPROVE = "approve";
const REJECT = "reject";

/** Approve (the primary action) or reject one change; rejecting asks first, in a dialog naming the person and the detail. */
export function DecisionButtons({ changeId, what }: { changeId: string; what: string }) {
  const t = useTranslations("memberChanges");
  const form = useRef<HTMLFormElement>(null);
  const decision = useRef<HTMLInputElement>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const submit = (value: string) => {
    decision.current!.value = value;
    setBusy(true);
    form.current!.requestSubmit();
  };
  return (
    <form ref={form} action={decideChange} className={styles.actions} aria-busy={busy}>
      <input type="hidden" name="changeId" value={changeId} />
      <input ref={decision} type="hidden" name="decision" value={APPROVE} />
      <Button variant="primary" isUnavailable={busy} onPress={() => submit(APPROVE)} aria-label={t("approveLabel", { what })}>
        {t("approve")}
      </Button>
      <Button variant="danger" isUnavailable={busy} onPress={() => setConfirming(true)} aria-label={t("rejectLabel", { what })}>
        {t("reject")}
      </Button>
      <ConfirmDialog
        isOpen={confirming}
        onOpenChange={setConfirming}
        title={t("rejectTitle", { what })}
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
