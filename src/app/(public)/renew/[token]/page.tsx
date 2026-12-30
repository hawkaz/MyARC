import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { formatCalendarDate, formatMoney } from "@/lib/format";
import { Alert, StatusBadge } from "@/ui";
import { SaveResult } from "../../../(signed-in)/admin/SaveResult";
import { clubBranding, PublicPage } from "../../../PublicPage";
import { PayForm } from "../../join/status/[applicationId]/PayForm";
import { Refresh } from "../../join/status/[applicationId]/Refresh";
import { payRenewal } from "./actions";
import { loadRenewal } from "./load";
import styles from "./renew.module.css";

// Reads the link on each request.
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ token: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

const one = (value: string | string[] | undefined) => (typeof value === "string" ? value : undefined);

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("renewal");
  const branding = await clubBranding();
  // The address is a bearer link: never sent on to another site, never indexed.
  return { title: t("pageTitle", { clubName: branding?.name ?? "" }), referrer: "no-referrer", robots: { index: false, follow: false } };
}

// The one-click renewal page (P1-12, docs/specs/renewal-links.md), reached by the link in a renewal reminder. No sign-in.
export default async function RenewPage({ params, searchParams }: Props) {
  const { token } = await params;
  const query = await searchParams;
  const [checkout, payError, at] = [one(query.checkout), one(query.payError), one(query.at)];
  const branding = await clubBranding();
  if (!branding) notFound();
  const found = await loadRenewal(branding.clubId, token, checkout === "done" || checkout === "slow");
  const t = await getTranslations("renewal");

  if (found.state !== "open") {
    const paid = found.state === "paid";
    return (
      <PublicPage branding={branding}>
        <div className={styles.page}>
          <h1 className={`ma-title-1 ${styles.heading}`}>{paid ? t("title") : t("refusedTitle")}</h1>
          {paid ? (
            <SaveResult keepAddress>
              <Alert tone="success" title={t("paid")}>
                {t("paidText", { clubName: branding.name })}
              </Alert>
            </SaveResult>
          ) : (
            <>
              <p className={styles.text}>{t("refusedText")}</p>
              <p className={styles.text}>{t("refusedNext")}</p>
              <p className={styles.action}>
                <a href="/sign-in" className="ma-link">
                  {t("signIn")}
                </a>
              </p>
            </>
          )}
        </div>
      </PublicPage>
    );
  }

  // Each processor by its own name, as the payment settings screen shows it.
  const providerNames = ((await getTranslations("paymentSettings")).raw as (key: string) => unknown)("providers") as Readonly<Record<string, { name: string }>>;
  const providers = found.providers.map((name) => ({
    name,
    label: t("payWith", { provider: Object.hasOwn(providerNames, name) ? providerNames[name]!.name : name }),
  }));
  const payErrors: Record<string, string> = {
    failed: t("payErrors.failed"),
    provider: t("payErrors.provider"),
    notDue: t("payErrors.notDue"),
    notFound: t("payErrors.notFound"),
  };
  // Back from checkout before the webhook: no pay buttons while the processor confirms, so nobody pays twice.
  const confirming = checkout === "done";
  const slow = checkout === "slow";
  const waiting = confirming || slow;
  const returned = confirming
    ? { tone: "info" as const, title: t("confirming"), text: t("confirmingText") }
    : slow
      ? { tone: "warning" as const, title: t("slow"), text: t("slowText") }
      : checkout === "cancelled"
        ? { tone: "info" as const, title: t("cancelled"), text: t("cancelledText") }
        : undefined;
  const paying = found.dueCents > 0;
  return (
    <PublicPage branding={branding}>
      <div className={styles.page}>
        <h1 className={`ma-title-1 ${styles.heading}`}>{t("title")}</h1>
        {returned && (
          <SaveResult keepAddress={waiting}>
            <Alert tone={returned.tone} title={returned.title}>
              {returned.text}
            </Alert>
          </SaveResult>
        )}
        {confirming && <Refresh />}
        {payError && (
          <SaveResult>
            <Alert tone="danger" title={t("payFailed")}>
              {Object.hasOwn(payErrors, payError) ? payErrors[payError] : payErrors.failed}
            </Alert>
          </SaveResult>
        )}
        <dl className={styles.facts}>
          <div>
            <dt className="ma-muted">{t("member")}</dt>
            <dd>{found.name}</dd>
          </div>
          <div>
            <dt className="ma-muted">{t("type")}</dt>
            <dd>{found.typeName}</dd>
          </div>
          <div>
            <dt className="ma-muted">{found.inGrace ? t("expired") : t("expires")}</dt>
            <dd className={styles.date}>
              {formatCalendarDate(found.endDate)}
              {found.inGrace && <StatusBadge tone="warning">{t("graceBadge")}</StatusBadge>}
            </dd>
          </div>
        </dl>
        {found.inGrace && (
<p className={styles.text}>{t("graceText")}</p>
        )}
        {!paying && <p className={styles.text}>{t("payErrors.notDue")}</p>}
        {paying && (!waiting || (slow && found.manualInstructions)) && (
          <section className={styles.section} aria-labelledby="renewal-pay">
            <h2 id="renewal-pay" className={`ma-title-2 ${styles.heading}`}>
              {t("payTitle", { amount: formatMoney(found.dueCents) })}
            </h2>
            {providers.length > 0 && !waiting && (
              <>
                <p className={styles.text}>{t("payOnline")}</p>
                <PayForm key={at ?? ""} action={payRenewal} fields={{ token }} providers={providers} busyLabel={t("payBusy")} />
              </>
            )}
            {found.manualInstructions && providers.length > 0 && !waiting && <h3 className={`ma-title-3 ${styles.heading}`}>{t("otherWays")}</h3>}
            {found.manualInstructions ? (
              <>
                <p className={styles.text}>{found.manualInstructions}</p>
                <p className={`ma-muted ${styles.text}`}>{t("manualNext")}</p>
              </>
            ) : (
              providers.length === 0 && <p className={styles.text}>{t("noWays")}</p>
            )}
          </section>
        )}
      </div>
    </PublicPage>
  );
}
