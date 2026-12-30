import { getTranslations } from "next-intl/server";
import { formatMoney } from "@/lib/format";
import styles from "./import.module.css";

const KEYS = {
  members: ["rows", "newPeople", "matchedPeople", "records", "terms", "households", "householdMembers", "unchanged"],
  payments: ["rows", "newPayments", "recorded", "payers", "amountCents", "feeCents", "netCents"],
} as const;
const MONEY = new Set<string>(["amountCents", "feeCents", "netCents"]);

/** An import's counts, each label beside its number; a payment import's totals in dollars and cents. */
export async function Counts({ counts, kind = "members" }: { counts: Record<string, number>; kind?: keyof typeof KEYS }) {
  const t = await getTranslations("memberImport");
  const labels: Record<string, string> = {
    rows: t("counts.rows"),
    newPeople: t("counts.newPeople"),
    matchedPeople: t("counts.matchedPeople"),
    records: t("counts.records"),
    terms: t("counts.terms"),
    households: t("counts.households"),
    householdMembers: t("counts.householdMembers"),
    unchanged: t("counts.unchanged"),
    newPayments: t("counts.newPayments"),
    recorded: t("counts.recorded"),
    payers: t("counts.payers"),
    amountCents: t("counts.amountCents"),
    feeCents: t("counts.feeCents"),
    netCents: t("counts.netCents"),
  };
  return (
    <dl className={styles.counts}>
      {KEYS[kind].map((key) => (
        <div key={key}>
          <dt>{labels[key]}</dt>
          <dd className="ma-num">{MONEY.has(key) ? formatMoney(counts[key] ?? 0) : counts[key]}</dd>
        </div>
      ))}
    </dl>
  );
}
