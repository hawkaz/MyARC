import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { formatCalendarDate, formatDate, formatDateTime, formatMoney } from "@/lib/format";
import { getSetting } from "@/lib/settings";
import { Alert, StatusBadge } from "@/ui";
import { SaveResult } from "../../../admin/SaveResult";
import { SignedInShell } from "../../../SignedInShell";
import { viewer } from "../../../viewer";
import styles from "../approvals.module.css";
import { DecisionForm } from "../DecisionForm";
import { MESSAGE_FIELD } from "../limits";
import { loadApplication } from "../load";
import { approvalLabels, STATUS_TONES } from "../tones";

export const dynamic = "force-dynamic";

const listPath = "/membership/approvals";
const SAVED = ["approve", "reject", "ask", "message"] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Params = { params: Promise<{ applicationId: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { clubId, person } = await viewer();
  const { applicationId } = await params;
  const data = await withClub(clubId, (tx) => loadApplication(tx, person.id, applicationId));
  const t = await getTranslations("approvals");
  return { title: t("pageTitle", { name: data?.application.name ?? "" }) };
}

// One application (P1-04, P1-05, docs/specs/approvals.md): its details, answers and history, and the approver's decision.
export default async function ApplicationPage({ params, searchParams }: Params & { searchParams: Promise<{ saved?: string; emailed?: string; error?: string; at?: string }> }) {
  const { clubId, person } = await viewer();
  const { applicationId } = await params;
  const { saved, emailed, error, at } = await searchParams;
  const data = await withClub(clubId, (tx) => loadApplication(tx, person.id, applicationId));
  if (!data) notFound();
  const t = await getTranslations("approvals");
  const labels = await approvalLabels();
  const timeZone = await getSetting(clubId, "club.timeZone");
  const { application: app, typeName, answers, history, paidCents, householdMembers } = data;
  const savedKey = SAVED.find((key) => key === saved);
  const savedTitle = { approve: t("saved.approve"), reject: t("saved.reject"), ask: t("saved.ask"), message: t("saved.message") };
  const decided = app.status === "approved" || app.status === "rejected";
  // Only the messages the page knows: the address can hold anything.
  // A household member's call sign on file names that member and links to them.
  const takenAt = /^householdMembers\.(\d+)\.callSign\.taken$/.exec(error ?? "");
  const takenMember = takenAt ? householdMembers[Number(takenAt[1])] : undefined;
  const errorText = takenMember
    ? t("errors.householdMembers.callSign.taken", { name: takenMember.name, callSign: takenMember.callSign ?? "" })
    : error
      ? Object.hasOwn(labels.errors, error)
        ? labels.errors[error]
        : labels.errors.failed
      : undefined;
  const errorTarget = takenMember ? `#household-member-${takenAt![1]}` : error?.startsWith("message.") ? `#${MESSAGE_FIELD}` : "#decide";
  const money = (cents: number) => (cents === 0 ? t("free") : formatMoney(cents));
  const details: [string, ReactNode][] = [
    [t("email"), app.email],
    [
      t("callSign"),
      app.callSign ? (
        <span className={styles.stack}>
          <span className="ma-callsign">{app.callSign}</span>
          {app.licenseLookup === "not_found" && !decided && <Alert tone="warning" title={t("notFound")} />}
        </span>
      ) : (
        t("noCallSign")
      ),
    ],
    [t("licenseClass"), app.licenseClass ?? t("notGiven")],
    [t("licenseExpiresOn"), app.licenseExpiresOn ? formatCalendarDate(app.licenseExpiresOn) : t("notGiven")],
    [t("type"), typeName],
    [t("submitted"), app.submittedAt ? formatDate(app.submittedAt, { timeZone }) : t("notGiven")],
    [t("amountDue"), money(app.priceCents ?? 0)],
    // Nothing to pay, nothing to show as paid.
    ...((app.priceCents ?? 0) > 0 ? [[t("paid"), formatMoney(paidCents)] as [string, ReactNode]] : []),
  ];
  // A person's ID is an approver; "system" and "applicant" without fromApplicant are MyARC routing the application.
  const who = (actor: string, fromApplicant: boolean) =>
    fromApplicant ? t("fromApplicant", { name: app.name }) : UUID.test(actor) ? t("fromClub") : t("fromSystem");
  return (
    <SignedInShell current={listPath}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("pageTitle", { name: app.name })}</h1>
      </div>
      <div className={styles.page}>
        <p>
          <Link className="ma-link" href={listPath}>
            {t("back")}
          </Link>
        </p>
        {savedKey && (
          <SaveResult>
            <Alert tone="success" title={savedTitle[savedKey]}>
              {emailed === "notSetUp" ? t("notEmailed") : emailed === "failed" ? t("emailFailed") : t("emailed")}
            </Alert>
          </SaveResult>
        )}
        {errorText && (
          <SaveResult>
            <Alert tone="danger" title={t("failedTitle")}>
              <a href={errorTarget} className="ma-link">
                {errorText}
              </a>
            </Alert>
          </SaveResult>
        )}
        <p>
          <StatusBadge tone={STATUS_TONES[app.status]}>{labels.statuses[app.status]}</StatusBadge>
        </p>
        <section className={styles.section} aria-labelledby="details">
          <h2 id="details" className="ma-title-2">
            {t("details")}
          </h2>
          <dl className={styles.details}>
            {details.map(([term, value]) => (
              <div key={term}>
                <dt className="ma-label">{term}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </section>
        {householdMembers.length > 0 && (
          <section className={styles.section} aria-labelledby="household">
            <h2 id="household" className="ma-title-2">
              {t("householdMembers")}
            </h2>
            <ul className={styles.household}>
              {householdMembers.map((member, index) => (
                <li key={member.id} id={`household-member-${index}`} className={styles.householdMember}>
                  <h3 className="ma-title-3">
                    {member.personId ? (
                      <Link className="ma-link" href={`/membership/members/${member.personId}`}>
                        {member.name}
                      </Link>
                    ) : (
                      member.name
                    )}
                  </h3>
                  <dl className={styles.details}>
                    {(
                      [
                        [t("householdKind"), member.kind || t("notGiven")],
                        [
                          t("callSign"),
                          member.callSign ? (
                            <span className={styles.stack}>
                              <span className="ma-callsign">{member.callSign}</span>
                              {member.licenseLookup === "not_found" && !decided && <Alert tone="warning" title={t("notFound")} />}
                            </span>
                          ) : (
                            t("noCallSign")
                          ),
                        ],
                        [t("licenseClass"), member.licenseClass ?? t("notGiven")],
                        [t("licenseExpiresOn"), member.licenseExpiresOn ? formatCalendarDate(member.licenseExpiresOn) : t("notGiven")],
                      ] as [string, ReactNode][]
                    ).map(([term, value]) => (
                      <div key={term}>
                        <dt className="ma-label">{term}</dt>
                        <dd>{value}</dd>
                      </div>
                    ))}
                  </dl>
                </li>
              ))}
            </ul>
          </section>
        )}
        <section className={styles.section} aria-labelledby="answers">
          <h2 id="answers" className="ma-title-2">
            {t("answers")}
          </h2>
          {answers.length === 0 ? (
            <p>{t("noAnswers")}</p>
          ) : (
            <dl className={styles.details}>
              {answers.map((answer) => (
                <div key={answer.id}>
                  <dt className="ma-label">{answer.label}</dt>
                  <dd className={styles.message}>{answer.value === true ? t("yes") : answer.value === false ? t("no") : answer.value}</dd>
                </div>
              ))}
            </dl>
          )}
        </section>
        <section className={styles.section} aria-labelledby="history">
          <h2 id="history" className="ma-title-2">
            {t("history")}
          </h2>
          <ol className={styles.history}>
            {history
              .filter((event) => event.toStatus !== "draft")
              .map((event) => (
                <li key={event.id} className={styles.event}>
                  <span className="ma-muted">
                    {formatDateTime(event.createdAt, { timeZone })} · {who(event.actor, event.fromApplicant)}
                  </span>
                  {event.toStatus && <span>{t("statusChange", { status: labels.statuses[event.toStatus] })}</span>}
                  {event.message && <p className={styles.message}>{event.message}</p>}
                </li>
              ))}
          </ol>
        </section>
        <section className={styles.section} aria-labelledby="decide">
          <h2 id="decide" className="ma-title-2" tabIndex={-1}>
            {decided ? t("decision") : t("decide")}
          </h2>
          {decided ? (
            <>
              <p>
                {app.status === "approved"
                  ? householdMembers.length > 0
                    ? t("decidedApprovedHousehold", { date: formatDate(app.decidedAt!, { timeZone }), count: householdMembers.length })
                    : t("decidedApproved", { date: formatDate(app.decidedAt!, { timeZone }) })
                  : t("decidedRejected", { date: formatDate(app.decidedAt!, { timeZone }) })}
              </p>
              {app.personId && (
                <p>
                  <Link className="ma-link" href={`/membership/members/${app.personId}`}>
                    {t("viewMember")}
                  </Link>
                </p>
              )}
            </>
          ) : (
            <DecisionForm
              key={`${app.updatedAt.getTime()}-${at ?? ""}`}
              applicationId={app.id}
              name={app.name}
              waiting={app.status === "needs_information"}
              householdCount={householdMembers.length}
              error={error?.startsWith("message.") ? errorText : undefined}
            />
          )}
        </section>
      </div>
    </SignedInShell>
  );
}
