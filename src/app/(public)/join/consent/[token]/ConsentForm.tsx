"use client";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Alert, Button, Checkbox } from "@/ui";
import styles from "../../join.module.css";
import { giveConsentFromLink } from "./actions";

/** The guardian's confirmation and "Give consent" (docs/specs/youth-consent.md). */
export function ConsentForm({ token, clubName }: { token: string; clubName: string }) {
  const t = useTranslations("youthConsent");
  const router = useRouter();
  const [confirmed, setConfirmed] = useState(false);
  const [problem, setProblem] = useState<"unticked" | "failed" | "noEmail" | "network" | "">("");
  const [busy, setBusy] = useState(false);
  const summary = useRef<HTMLDivElement>(null);
  const [moves, setMoves] = useState(0);
  useEffect(() => {
    if (moves) summary.current?.focus();
  }, [moves]);
  const fail = (reason: typeof problem) => {
    setProblem(reason);
    setMoves((n) => n + 1);
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!confirmed) return fail("unticked");
    setBusy(true);
    try {
      const result = await giveConsentFromLink(token, true);
      // The page reads the link again: consented, it shows the rest of the application.
      if (result.ok) return router.refresh();
      fail(result.code === "noEmail" ? "noEmail" : "failed");
    } catch {
      fail("network");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={styles.form} onSubmit={submit} noValidate aria-busy={busy}>
      {problem && (
        <div ref={summary} tabIndex={-1} className={styles.summary}>
          <Alert
            tone="danger"
            title={problem === "unticked" ? t("unticked") : problem === "failed" ? t("failed") : problem === "noEmail" ? t("noEmail") : t("network")}
            {...(problem === "failed"
              ? {
                  action: (
                    <a className="ma-link" href={`/join/consent/${token}`}>
                      {t("reload")}
                    </a>
                  ),
                }
              : {})}
          />
        </div>
      )}
      <Checkbox
        isSelected={confirmed}
        onChange={(value) => {
          setConfirmed(value);
          if (value && problem === "unticked") setProblem("");
        }}
        isInvalid={problem === "unticked"}
      >
        {t("confirm", { clubName })}
      </Checkbox>
      <div className={styles.actions}>
        <Button type="submit" variant="primary" isUnavailable={busy}>
          {busy ? t("giving") : t("give")}
        </Button>
      </div>
    </form>
  );
}
