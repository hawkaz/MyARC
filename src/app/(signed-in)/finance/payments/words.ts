// Plain words for payment methods and statuses, shared by the payment list and the member record.
import { getTranslations } from "next-intl/server";
import { formatMoney } from "@/lib/format";
import type { PaymentRow, PaymentStatus } from "@/lib/payments/refunds";

export async function paymentWords() {
  const t = await getTranslations("paymentList");
  // Every key written out, so the message check sees each one.
  const providers: Record<string, string> = {
    stripe: t("providers.stripe"),
    square: t("providers.square"),
    paypal: t("providers.paypal"),
    zelle: t("providers.zelle"),
    cash: t("providers.cash"),
    check: t("providers.check"),
    import: t("providers.import"),
  };
  const statuses: Record<PaymentStatus, string> = { paid: t("statuses.paid"), partlyRefunded: t("statuses.partlyRefunded"), refunded: t("statuses.refunded") };
  // A provider MyARC has no word for shows its stored name.
  const money = (cents: number, currency: string) => formatMoney(cents, { currency });
  // The status and, under it, what was refunded and what is pending.
  const status = (p: PaymentRow) => ({
    status: p.status,
    statusLabel: statuses[p.status],
    refunded: p.refundedCents > 0 && p.status !== "refunded" ? t("refunded", { amount: money(p.refundedCents, p.currency) }) : null,
    pending: p.pendingCents > 0 ? t("pending", { amount: money(p.pendingCents, p.currency) }) : null,
  });
  return { provider: (name: string) => providers[name] ?? name, statuses, money, status };
}
