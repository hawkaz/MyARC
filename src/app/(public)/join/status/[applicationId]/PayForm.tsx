"use client";
import { useEffect, useState } from "react";
import { Button } from "@/ui";
import styles from "./status.module.css";

type Props = {
  /** The server action that starts the chosen processor's checkout. */
  action: (form: FormData) => Promise<void>;
  /** Hidden fields sent with the processor's name, such as the status key or the renewal link. */
  fields: Record<string, string>;
  /** Each processor with its button text, such as "Pay with Stripe". */
  providers: { name: string; label: string }[];
  busyLabel: string;
};

/**
 * One button per connected processor; each sends the payer to that processor's hosted checkout. A single one is the
 * page's primary action. Used by the application status page and the renewal page.
 */
export function PayForm({ action, fields, providers, busyLabel }: Props) {
  const [busy, setBusy] = useState<string | null>(null);
  // Back from the processor's page with the browser's Back button, the page comes from the cache with the buttons busy.
  useEffect(() => {
    const reset = (event: PageTransitionEvent) => event.persisted && setBusy(null);
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);
  return (
    <form
      action={action}
      aria-busy={busy !== null}
      className={styles.actions}
      // The pressed button names the processor; it is read when the form is sent, before the buttons change.
      onSubmit={(event) => setBusy((event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") ?? providers[0]?.name ?? "")}
    >
      {Object.entries(fields).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      {providers.map((provider) => (
        <Button key={provider.name} variant={providers.length === 1 ? "primary" : "secondary"} type="submit" name="provider" value={provider.name} isUnavailable={busy !== null}>
          {busy === provider.name ? busyLabel : provider.label}
        </Button>
      ))}
    </form>
  );
}
