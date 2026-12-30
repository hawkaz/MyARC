"use client";
import { useTranslations } from "next-intl";
import { startTransition, useActionState, type FormEvent } from "react";
import { Alert, Button, Checkbox } from "@/ui";
import styles from "../../admin.module.css";
import { SaveResult } from "../../SaveResult";
import { saveYouth, type SaveState } from "./actions";

const idle = { status: "idle" } as const;
const ON = "on";

/** The youth membership switch (docs/specs/youth-consent.md). */
export function YouthForm({ enabled }: { enabled: boolean }) {
  const t = useTranslations("youthSettings");
  const [saved, save, saving] = useActionState<SaveState, FormData>(saveYouth, idle);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    startTransition(() => save(form));
  };
  return (
    <form onSubmit={submit} className={styles.form} noValidate>
      <div>
        <Checkbox name="enabled" value={ON} defaultSelected={enabled} aria-describedby="youth-enabled-help">
          {t("enabled")}
        </Checkbox>
        <p id="youth-enabled-help" className="ma-small ma-muted">
          {t("enabledHelp")}
        </p>
      </div>
      <div>
        <Button type="submit" variant="primary" isUnavailable={saving}>
          {saving ? t("saving") : t("save")}
        </Button>
      </div>
      {saved.status !== "idle" && (
        <SaveResult key={saved.at}>
          {saved.status === "saved" ? (
            <Alert tone="success" title={saved.on ? t("savedOn") : t("savedOff")}>
              {saved.on ? t("savedOnNext") : t("savedOffNext")}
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
