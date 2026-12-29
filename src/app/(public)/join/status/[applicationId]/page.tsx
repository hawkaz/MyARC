import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { formatDateTime, formatMoney } from "@/lib/format";
import type { ApplicationStatus } from "@/lib/membership";
import { getSetting } from "@/lib/settings";
import { Alert, StatusBadge, type StatusTone } from "@/ui";
import { SaveResult } from "../../../../(signed-in)/admin/SaveResult";
import { clubBranding, PublicPage } from "../../../../PublicPage";
import { payApplication } from "./actions";
import { AnswerForm } from "./AnswerForm";
import { PayForm } from "./PayForm";
import { Refresh } from "./Refresh";
import { ANSWER_FIELD, QUESTION } from "./ids";
import { loadStatus } from "./load";
import styles from "./status.module.css";

// Reads the application on each request.
export const dynamic = "force-dynamic";

// The status key stays in the address after a message is shown, so a reload still opens the page.
const KEEP = ["key"];

const TONES: Record<ApplicationStatus, StatusTone> = {
  draft: "info",
  submitted: "info",
  waiting_for_payment: "warning",
  waiting_for_approval: "info",
  needs_information: "warning",
  approved: "success",
  rejected: "danger",
};

type Props = { params: Promise<{ applicationId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

// The address can hold anything: a repeated name arrives as a list, so take only a single value.
const one = (value: string | string[] | undefined) => (typeof value === "string" ? value : undefined);

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("applicationStatus");
  const branding = await clubBranding();
  return { title: t("pageTitle", { clubName: branding?.name ?? "" }), referrer: "no-referrer" };
}

// An applicant's status page (P1-05, docs/specs/approvals.md), reached by the link in the club's emails.
export default async function ApplicationStatusPage({ params, searchParams }: Props) {
  const { applicationId } = await params;
  const query = await searchParams;
  const [key, sent, error, at] = [one(query.key), one(query.sent), one(query.error), one(query.at)];
  const [checkout, payError] = [one(query.checkout), one(query.payError)];
  const branding = await clubBranding();
  const found = branding ? await loadStatus(branding.clubId, applicationId, key) : null;
  if (!branding || !found) notFound();
  const t = await getTranslations("applicationStatus");
  const timeZone = await getSetting(branding.clubId, "club.timeZone");
  const statuses: Record<ApplicationStatus, string> = {
    draft: t("statuses.submitted"),
    submitted: t("statuses.submitted"),
    waiting_for_payment: t("statuses.waiting_for_payment"),
    waiting_for_approval: t("statuses.waiting_for_approval"),
    needs_information: t("statuses.needs_information"),
    approved: t("statuses.approved"),
    rejected: t("statuses.rejected"),
  };
  const explanations: Record<ApplicationStatus, string> = {
    draft: t("explanations.submitted"),
    submitted: t("explanations.submitted"),
    waiting_for_payment: t("explanations.waiting_for_payment", { amount: formatMoney(found.dueCents) }),
    waiting_for_approval: t("explanations.waiting_for_approval"),
    needs_information: t("explanations.needs_information"),
    approved: t("explanations.approved", { clubName: branding.name }),
    rejected: found.messages.some((message) => !message.fromApplicant) ? t("explanations.rejected") : t("explanations.rejectedNoMessage"),
  };
  const errors: Record<string, string> = {
    "message.required": t("errors.required"),
    "message.tooLong": t("errors.tooLong"),
    "status.notAllowed": t("errors.notAllowed"),
    "answers.invalid": t("errors.answers"),
    failed: t("errors.failed"),
  };
  const errorText = error ? (Object.hasOwn(errors, error) ? errors[error] : errors.failed) : undefined;
  const fieldError = error?.startsWith("message.") ? errorText : undefined;
  // Each processor by its own name, as the payment settings screen shows it.
  // next-intl types raw() only for single messages, so the providers object is read untyped (as admin/payments/text.ts does).
  const providerNames = ((await getTranslations("paymentSettings")).raw as (key: string) => unknown)("providers") as Readonly<Record<string, { name: string }>>;
  const providers = found.providers.map((name) => ({ name, label: Object.hasOwn(providerNames, name) ? providerNames[name]!.name : name }));
  const payErrors: Record<string, string> = {
    failed: t("payErrors.failed"),
    provider: t("payErrors.provider"),
    notDue: t("payErrors.notDue"),
    notFound: t("payErrors.notFound"),
  };
  // Back from checkout: the webhook may already have confirmed the payment, or not yet.
  // While confirming, the address keeps checkout=done and the page reads itself again, so it shows the payment once it arrives;
  // the pay buttons stay hidden meanwhile, so nobody pays twice.
  const confirming = checkout === "done" && found.status === "waiting_for_payment";
  // After a few minutes of confirming: the processor hasn't confirmed yet, so no buttons, but the other ways to pay show.
  const slow = checkout === "slow" && found.status === "waiting_for_payment";
  const returned = confirming
    ? { tone: "info" as const, title: t("confirming"), text: t("confirmingText") }
    : slow
      ? { tone: "warning" as const, title: t("slow"), text: t("slowText") }
    : checkout === "done"
      ? { tone: "success" as const, title: t("paid"), text: found.status === "approved" ? t("paidApproved", { clubName: branding.name }) : t("paidText") }
      : checkout === "cancelled" && found.paying
        ? { tone: "info" as const, title: t("cancelled"), text: t("cancelledText") }
        : undefined;
  // The club's latest message is the question the answer box answers.
  const question = found.messages.filter((message) => !message.fromApplicant).at(-1);
  return (
    <PublicPage branding={branding}>
      <div className={styles.page}>
        <h1 className={`ma-title-1 ${styles.heading}`}>{t("title", { name: found.name })}</h1>
        {sent && (
          <SaveResult keep={KEEP}>
            <Alert tone="success" title={t("sent")}>
              {t("sentText")}
            </Alert>
          </SaveResult>
        )}
        {errorText && (
          <SaveResult keep={KEEP}>
            <Alert tone="danger" title={t("notSent")}>
              {fieldError ? (
                <a href={`#${ANSWER_FIELD}`} className="ma-link">
                  {errorText}
                </a>
              ) : (
                errorText
              )}
            </Alert>
          </SaveResult>
        )}
        {returned && (
          <SaveResult keep={KEEP} keepAddress={confirming}>
            <Alert tone={returned.tone} title={returned.title}>
              {returned.text}
            </Alert>
          </SaveResult>
        )}
        {confirming && <Refresh />}
        {payError && (
          <SaveResult keep={KEEP}>
            <Alert tone="danger" title={t("payFailed")}>
              {Object.hasOwn(payErrors, payError) ? payErrors[payError] : payErrors.failed}
            </Alert>
          </SaveResult>
        )}
        <section className={styles.section} aria-labelledby="application-status">
          <h2 id="application-status" className={`ma-title-2 ${styles.heading}`}>
            {t("status")}
          </h2>
          <p className={styles.heading}>
            <StatusBadge tone={TONES[found.status]}>{statuses[found.status]}</StatusBadge>
          </p>
          <p className={styles.text}>{explanations[found.status]}</p>
        </section>
        {found.paying && (!(confirming || slow) || found.manualInstructions) && (
          <section className={styles.section} aria-labelledby="application-pay">
            <h2 id="application-pay" className={`ma-title-2 ${styles.heading}`}>
              {t("payTitle", { amount: formatMoney(found.dueCents) })}
            </h2>
            {providers.length > 0 && !(confirming || slow) && (
              <>
                <p className={styles.text}>{t("payOnline")}</p>
                <PayForm
                  key={at ?? ""}
                  action={payApplication}
                  fields={{ applicationId, key: key! }}
                  providers={providers.map((provider) => ({ name: provider.name, label: t("payWith", { provider: provider.label }) }))}
                  busyLabel={t("payBusy")}
                />
              </>
            )}
            {found.manualInstructions && providers.length > 0 && !(confirming || slow) && <h3 className={`ma-title-3 ${styles.heading}`}>{t("otherWays")}</h3>}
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
        <section className={styles.section} aria-labelledby="application-messages">
          <h2 id="application-messages" className={`ma-title-2 ${styles.heading}`}>
            {t("messages")}
          </h2>
          {found.messages.length === 0 ? (
            <p className={styles.text}>{t("noMessages")}</p>
          ) : (
            <ol className={styles.messages}>
              {found.messages.map((message) => (
                <li key={message.id} className={styles.message}>
                  <span className="ma-muted">
                    {formatDateTime(message.at, { timeZone })} · {message.fromApplicant ? t("fromYou") : t("fromClub", { clubName: branding.name })}
                  </span>
                  <p className={styles.text} id={message.id === question?.id ? QUESTION : undefined}>
                    {message.message}
                  </p>
                </li>
              ))}
            </ol>
          )}
        </section>
        {found.status === "needs_information" && (
          <section className={styles.section} aria-labelledby="application-answer">
            <h2 id="application-answer" className={`ma-title-2 ${styles.heading}`}>
              {t("answerTitle")}
            </h2>
            <AnswerForm key={at ?? ""} applicationId={applicationId} statusKey={key!} error={fieldError} questionId={question ? QUESTION : undefined} />
          </section>
        )}
      </div>
    </PublicPage>
  );
}
