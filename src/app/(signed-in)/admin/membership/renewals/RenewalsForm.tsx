"use client";
import { useTranslations } from "next-intl";
import { startTransition, useActionState, useState, type FormEvent } from "react";
import { Alert, Button, TextField } from "@/ui";
import styles from "../../admin.module.css";
import { SaveResult } from "../../SaveResult";
import { saveRenewals, type SaveState } from "./actions";

const idle = { status: "idle" } as const;
const ARIA_VALIDATION = "aria" as const;
// The ids the error summary links to, by field.
const ID = { reminderDays: "renewal-reminder-days", graceDays: "renewal-grace-days", lapseNotice: "renewal-lapse-notice" } as const;
type Field = keyof typeof ID;
const F = { reminderDays: "reminderDays", graceDays: "graceDays", lapseNotice: "lapseNotice" } as const;

/** The renewal settings form (docs/specs/renewals.md). Lengths and ranges are checked on the server, so the error says why. */
export function RenewalsForm({ values }: { values: Record<Field, string> }) {
  const t = useTranslations("renewalSettings");
  const [saved, save, saving] = useActionState<SaveState, FormData>(saveRenewals, idle);
  // Fields changed since the last save: their error from that save no longer applies.
  const [edited, setEdited] = useState<Field[]>([]);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setEdited([]);
    startTransition(() => save(form));
  };
  const problems = saved.status === "invalid" ? saved.problems : [];
  // Each problem's message, by field and code.
  const messages: Record<string, string> = {
    "reminderDays.required": t("errors.reminderDays.required"),
    "reminderDays.outOfRange": t("errors.reminderDays.outOfRange"),
    "reminderDays.tooMany": t("errors.reminderDays.tooMany"),
    "graceDays.outOfRange": t("errors.graceDays.outOfRange"),
    "lapseNotice.tooLong": t("errors.lapseNotice.tooLong"),
  };
  const message = (field: Field, code: string) => messages[`${field}.${code}`] ?? t("failed");
  const errorFor = (field: Field) => {
    const problem = problems.find((p) => p.field === field);
    return problem && !edited.includes(field) ? { isInvalid: true, errorMessage: message(field, problem.code) } : {};
  };
  const common = (name: Field) => ({
    id: ID[name],
    name,
    defaultValue: values[name],
    onChange: () => setEdited((current) => (current.includes(name) ? current : [...current, name])),
    // An invalid mark from the server must not block the next try, as native validation would.
    validationBehavior: ARIA_VALIDATION,
    ...errorFor(name),
  });
  return (
    <form onSubmit={submit} className={styles.form} noValidate>
      {saved.status === "invalid" && (
        <SaveResult key={saved.at}>
          <Alert
            tone="danger"
            title={t("invalid")}
            action={
              <ul className={styles.list}>
                {problems.map((problem) => (
                  <li key={`${problem.field}.${problem.code}`}>
                    <a className="ma-link" href={`#${ID[problem.field]}`}>
                      {message(problem.field, problem.code)}
                    </a>
                  </li>
                ))}
              </ul>
            }
          >
            {t("invalidFix")}
          </Alert>
        </SaveResult>
      )}
      <TextField label={t("reminderDays")} description={t("reminderDaysHelp")} {...common(F.reminderDays)} />
      <TextField label={t("graceDays")} description={t("graceDaysHelp")} inputMode="numeric" {...common(F.graceDays)} />
      <TextField label={t("lapseNotice")} description={t("lapseNoticeHelp")} multiline {...common(F.lapseNotice)} />
      <div>
        <Button type="submit" variant="primary" isUnavailable={saving}>
          {saving ? t("saving") : t("save")}
        </Button>
      </div>
      {(saved.status === "saved" || saved.status === "forbidden" || saved.status === "failed") && (
        <SaveResult key={saved.at}>
          {saved.status === "saved" ? (
            <Alert tone="success" title={t("saved")}>
              {t("savedNext")}
            </Alert>
          ) : (
            <Alert tone="danger" title={t("invalid")}>
              {saved.status === "forbidden" ? t("forbidden") : t("failed")}
            </Alert>
          )}
        </SaveResult>
      )}
    </form>
  );
}
