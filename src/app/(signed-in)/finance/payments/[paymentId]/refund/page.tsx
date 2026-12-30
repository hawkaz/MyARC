import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { and, asc, eq } from "drizzle-orm";
import { refund, withClub } from "@/db";
import { clubDate } from "@/lib/membership/rules";
import { formatDate } from "@/lib/format";
import { can } from "@/lib/permissions";
import { providers } from "@/lib/payments";
import { listPayments } from "@/lib/payments/refunds";
import { readSetting } from "@/lib/settings";
import { Alert } from "@/ui";
import { SignedInShell } from "../../../../SignedInShell";
import { viewer } from "../../../../viewer";
import { paymentWords } from "../../words";
import listStyles from "../../payments.module.css";
import { EarlierRefunds, RefundForm } from "./RefundForm";

export const dynamic = "force-dynamic";

const listPath = "/finance/payments";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("refund");
  return { title: t("title") };
}

// Refunds all or part of one payment (P1-09, docs/specs/refunds.md); only for people with finance.post.
export default async function RefundPage({ params }: { params: Promise<{ paymentId: string }> }) {
  const { clubId, person } = await viewer();
  const { paymentId } = await params;
  const found = await withClub(clubId, async (tx) => {
    if (!(await can(tx, person.id, "finance.post"))) return null;
    const [payment] = await listPayments(tx, { paymentId });
    if (!payment) return null;
    const refunds = await tx.select({ id: refund.id, amountCents: refund.amountCents, refundedAt: refund.refundedAt }).from(refund).where(and(eq(refund.clubId, clubId), eq(refund.paymentId, payment.id))).orderBy(asc(refund.refundedAt), asc(refund.id));
    const timeZone = await readSetting(tx, clubId, "club.timeZone");
    return { payment, refunds, timeZone };
  });
  if (!found) notFound();
  const { payment, refunds, timeZone } = found;
  const t = await getTranslations("refund");
  const words = await paymentWords();
  const money = (cents: number) => words.money(cents, payment.currency);
  const provider = words.provider(payment.provider);
  const payer = payment.payerName ?? (await getTranslations("paymentList"))("unknownPayer");
  const leftCents = payment.grossCents - payment.refundedCents - payment.pendingCents;
  const processor = Object.hasOwn(providers, payment.provider);
  const details: [string, string][] = [
    [t("payer"), payer],
    [t("paidOn"), formatDate(payment.paidAt, { timeZone })],
    [t("method"), provider],
    [t("gross"), money(payment.grossCents)],
    // Zelle, cash and check have no processor, so no processor fee.
    ...(processor ? [[t("fee"), money(payment.feeCents)] as [string, string]] : []),
    [t("left"), money(leftCents)],
  ];
  return (
    <SignedInShell current={listPath}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
        <Link className="ma-btn" href={listPath}>
          {t("back")}
        </Link>
      </div>
      <div className={listStyles.page}>
        <section className={listStyles.section} aria-labelledby="payment">
          <h2 id="payment" className="ma-title-2">
            {t("payment")}
          </h2>
          <dl className={listStyles.details}>
            {details.map(([term, value]) => (
              <div key={term}>
                <dt>{term}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          {payment.pendingCents > 0 && <p>{t("pendingNote", { amount: money(payment.pendingCents) })}</p>}
        </section>
        <section className={listStyles.section} aria-labelledby="earlier">
          <h2 id="earlier" className="ma-title-2">
            {t("earlier")}
          </h2>
          <EarlierRefunds rows={refunds.map((r) => ({ id: r.id, date: formatDate(r.refundedAt, { timeZone }), amount: money(r.amountCents) }))} />
        </section>
        {leftCents > 0 ? (
          <RefundForm
            currency={payment.currency}
            paymentId={payment.id}
            firstKey={randomUUID()}
            payer={payer}
            provider={provider}
            processor={processor}
            leftCents={leftCents}
            leftText={money(leftCents)}
            today={clubDate(new Date(), timeZone)}
          />
        ) : (
          <Alert tone="info" title={t("nothingLeftTitle")}>
            {t("nothingLeft")}
          </Alert>
        )}
      </div>
    </SignedInShell>
  );
}
