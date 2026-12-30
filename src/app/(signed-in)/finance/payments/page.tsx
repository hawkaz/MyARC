import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { formatDate } from "@/lib/format";
import { can } from "@/lib/permissions";
import { LIST_LIMIT, listPayments, listPayouts, PAYMENT_STATUSES, type PaymentFilters, type PaymentStatus } from "@/lib/payments/refunds";
import { readSetting } from "@/lib/settings";
import { Button, Select, TextField } from "@/ui";
import { SignedInShell } from "../../SignedInShell";
import { viewer } from "../../viewer";
import styles from "../../admin/admin.module.css";
import { paymentWords } from "./words";
import { PaymentsTable, PayoutsTable, type PaymentListRow, type PayoutListRow } from "./PaymentTables";
import listStyles from "./payments.module.css";

export const dynamic = "force-dynamic";

const path = "/finance/payments";
const ANY = "any";
const DATE = /^\d{4}-\d{2}-\d{2}$/;
// A real calendar date: 2010-13-45 is left out like any other value that can't be read.
const isDate = (value: string) => DATE.test(value) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
const PROVIDERS = ["stripe", "square", "paypal", "zelle", "cash", "check", "import"] as const;

type Search = { from?: string | string[]; to?: string | string[]; provider?: string | string[]; status?: string | string[] };

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("paymentList");
  return { title: t("title") };
}

const one = (value: string | string[] | undefined) => (typeof value === "string" ? value : undefined);

/** The filters from the address; a value that isn't valid is left out, so the filter shows empty. */
function filtersFrom(search: Search): PaymentFilters {
  const from = one(search.from);
  const to = one(search.to);
  const provider = one(search.provider);
  const status = one(search.status);
  // Dates given the wrong way round are swapped, so the range still means what was meant.
  const [start, end] = from && to && isDate(from) && isDate(to) && from > to ? [to, from] : [from, to];
  return {
    ...(start && isDate(start) ? { from: start } : {}),
    ...(end && isDate(end) ? { to: end } : {}),
    ...(provider && (PROVIDERS as readonly string[]).includes(provider) ? { provider } : {}),
    ...(status && (PAYMENT_STATUSES as readonly string[]).includes(status) ? { status: status as PaymentStatus } : {}),
  };
}

// Every payment, refund and payout (P1-09, docs/specs/refunds.md); for people with finance.view.
export default async function PaymentListPage({ searchParams }: { searchParams: Promise<Search> }) {
  const { clubId, person } = await viewer();
  const filters = filtersFrom(await searchParams);
  const found = await withClub(clubId, async (tx) =>
    (await can(tx, person.id, "finance.view"))
      ? { payments: await listPayments(tx, filters), payouts: await listPayouts(tx, filters), timeZone: await readSetting(tx, clubId, "club.timeZone") }
      : null,
  );
  if (!found) notFound();
  const t = await getTranslations("paymentList");
  const words = await paymentWords();
  const { timeZone } = found;
  const date = (at: Date) => formatDate(at, { timeZone });
  const filtered = Object.keys(filters).length > 0;
  const payments: PaymentListRow[] = found.payments.slice(0, LIST_LIMIT).map((p) => ({
    id: p.id,
    date: date(p.paidAt),
    payer: p.payerName ?? t("unknownPayer"),
    method: words.provider(p.provider),
    gross: words.money(p.grossCents, p.currency),
    fee: words.money(p.feeCents, p.currency),
    net: words.money(p.netCents, p.currency),
    ...words.status(p),
  }));
  const payouts: PayoutListRow[] = found.payouts.slice(0, LIST_LIMIT).map((o) => ({
    id: o.id,
    date: date(o.arrivedAt),
    method: words.provider(o.provider),
    amount: words.money(o.amountCents, o.currency),
  }));
  const providerOptions = [{ id: ANY, label: t("allProviders") }, ...PROVIDERS.map((id) => ({ id, label: words.provider(id) }))];
  const statusOptions = [{ id: ANY, label: t("allStatuses") }, ...PAYMENT_STATUSES.map((id) => ({ id, label: words.statuses[id] }))];
  return (
    <SignedInShell current={path}>
      <div className="ma-pagehead">
        <div className={styles.section}>
          <h1 className="ma-title-1">{t("title")}</h1>
          <p className="ma-muted">
            {t("intro")} {t("timeZone", { zone: timeZone })}
          </p>
        </div>
      </div>
      <div className={listStyles.page}>
        <form method="get" action={path} className={styles.filter} aria-label={t("filters")}>
          <TextField name="from" type="date" label={t("from")} defaultValue={filters.from ?? ""} />
          <TextField name="to" type="date" label={t("to")} defaultValue={filters.to ?? ""} />
          <Select name="provider" label={t("provider")} options={providerOptions} defaultSelectedKey={filters.provider ?? ANY} />
          <Select name="status" label={t("status")} options={statusOptions} defaultSelectedKey={filters.status ?? ANY} />
          <Button type="submit">{t("filter")}</Button>
          {filtered && (
            <Link className="ma-btn" href={path}>
              {t("clear")}
            </Link>
          )}
        </form>
        <section className={listStyles.section} aria-labelledby="payments">
          <h2 id="payments" className="ma-title-2">
            {t("payments")}
          </h2>
          {found.payments.length > LIST_LIMIT && <p>{t("more", { count: LIST_LIMIT })}</p>}
          <PaymentsTable rows={payments} empty={filtered ? t("empty") : t("emptyNone")} />
        </section>
        <section className={listStyles.section} aria-labelledby="payouts">
          <h2 id="payouts" className="ma-title-2">
            {t("payouts")}
          </h2>
          <p className={`ma-muted ${listStyles.intro}`}>{t("payoutsIntro")}</p>
          {found.payouts.length > LIST_LIMIT && <p>{t("more", { count: LIST_LIMIT })}</p>}
          <PayoutsTable rows={payouts} empty={filtered ? t("emptyPayouts") : t("emptyPayoutsNone")} />
        </section>
      </div>
    </SignedInShell>
  );
}
