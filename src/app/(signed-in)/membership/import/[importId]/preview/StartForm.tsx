"use client";
import { useTranslations } from "next-intl";
import { useActionState, useEffect, useRef, type ReactNode } from "react";
import { Alert, Button } from "@/ui";
import { startMemberImport, type StartState } from "../../actions";
import styles from "../../import.module.css";

/** Step 3's one primary action: start the import. A refusal says why, and nothing changes. */
export function StartForm({ importId, back, payments = false }: { importId: string; back: ReactNode; payments?: boolean }) {
  const t = useTranslations("memberImport");
  const [state, formAction, pending] = useActionState<StartState, FormData>(startMemberImport, null);
  const summary = useRef<HTMLDivElement>(null);
  const errors = { problems: t("startErrors.problems"), notDraft: t("startErrors.notDraft"), empty: t("startErrors.empty"), failed: t("startErrors.failed") };
  useEffect(() => {
    if (state) summary.current?.focus();
  }, [state]);
  return (
    <form action={formAction} className={styles.form}>
      {state && (
        <div ref={summary} tabIndex={-1}>
          <Alert tone="danger" title={t("startFailed")}>
            {errors[state.error]}
          </Alert>
        </div>
      )}
      <input type="hidden" name="importId" value={importId} />
      <div className={styles.actions}>
        <Button type="submit" variant="primary" isUnavailable={pending}>
          {pending ? t("importing") : payments ? t("importPayments") : t("import")}
        </Button>
        {back}
      </div>
    </form>
  );
}
