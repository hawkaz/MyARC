"use client";
import { useTranslations } from "next-intl";
import { startTransition, useActionState, useState, type FormEvent, type MouseEvent } from "react";
import { formatMoney } from "@/lib/format";
import { Alert, Button, ConfirmDialog, DataTable, RadioGroup, TextField, type DataTableColumn } from "@/ui";
import { centsToText, parsePrice } from "../../../../admin/membership/types/price";
import { SaveResult } from "../../../../admin/SaveResult";
import styles from "../../../../admin/admin.module.css";
import listStyles from "../../payments.module.css";
import { refund, type RefundState } from "./actions";

const idle = { status: "idle" } as const;
// The ids the error summary links to, in the form's order.
const ID = { amountCents: "refund-amount", method: "refund-method", reference: "refund-reference", refundedOn: "refund-date" } as const;
type Field = keyof typeof ID;
const FIELDS: Field[] = ["amountCents", "method", "reference", "refundedOn"];
// The fields a problem can name.
const F = { amountCents: "amountCents", method: "method", reference: "reference", refundedOn: "refundedOn" } as const;
const METHODS = ["check", "cash", "zelle"] as const;
const CASH = "cash";
const ARIA_VALIDATION = "aria";

// A summary link moves focus into its field: the input, or the first choice of a group.
function focusField(event: MouseEvent<HTMLAnchorElement>, id: string) {
  const target = document.getElementById(id)?.closest(".ma-field")?.querySelector<HTMLElement>("input, button, textarea");
  if (!target) return;
  event.preventDefault();
  target.focus();
  target.scrollIntoView({ block: "center" });
}

type EarlierRow = { id: string; date: string; amount: string };

/** The refunds already stored against the payment, oldest first. */
export function EarlierRefunds({ rows }: { rows: EarlierRow[] }) {
  const t = useTranslations("refund");
  const columns: DataTableColumn<EarlierRow>[] = [
    { id: "date", name: t("refundedOn"), cell: (row) => row.date },
    { id: "amount", name: t("amount"), numeric: true, cell: (row) => row.amount },
  ];
  return <DataTable label={t("earlierTable")} columns={columns} rows={rows} empty={t("noEarlier")} />;
}

type Props = { currency: string; paymentId: string; firstKey: string; payer: string; provider: string; processor: boolean; leftCents: number; leftText: string; today: string };

/** Refunds all or part of a payment: through the processor, or recorded by hand (docs/specs/refunds.md). Confirmed in a dialog first. */
export function RefundForm({ currency, paymentId, firstKey, payer, provider, processor, leftCents, leftText, today }: Props) {
  const t = useTranslations("refund");
  const [state, send, sending] = useActionState<RefundState, FormData>(refund, idle);
  const [method, setMethod] = useState<string | null>(null);
  const [pending, setPending] = useState<{ form: FormData; amount: string } | null>(null);
  // Fields changed since the last try: their error from that try no longer applies.
  const [edited, setEdited] = useState<Field[]>([]);
  const touch = (field: Field) => setEdited((current) => [...current, field]);
  const fields = state.status === "invalid" ? state.fields : [];
  // Every key written out, so the message check sees each one.
  const errorText: Record<Field, string> = {
    amountCents: fields.includes("tooMuch") ? t("errors.tooMuch", { left: leftText }) : t("errors.amountCents", { left: leftText }),
    method: t("errors.method"),
    reference: t("errors.reference"),
    refundedOn: t("errors.refundedOn"),
  };
  // The fields the last try named (an amount over what is left names the amount), and those still unchanged since.
  const named = FIELDS.filter((field) => fields.includes(field) || (field === "amountCents" && fields.includes("tooMuch")));
  const wrong = named.filter((field) => !edited.includes(field));
  const errorFor = (field: Field) => (wrong.includes(field) ? { isInvalid: true, errorMessage: errorText[field] } : {});
  const methodText: Record<string, string> = { check: t("methods.check"), cash: t("methods.cash"), zelle: t("methods.zelle") };
  const problems: Record<string, string> = {
    forbidden: t("forbidden"),
    notConnected: t("notConnected", { provider }),
    failed: t("failed"),
    notFound: t("notFound"),
    error: t("error"),
  };
  // The result of the last try closes the dialog it was sent from.
  const [seen, setSeen] = useState(0);
  if (state.status !== "idle" && state.at !== seen) {
    setSeen(state.at);
    setPending(null);
    setEdited([]);
  }

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const cents = parsePrice(String(form.get("amount") ?? ""));
    // An amount that can't be refunded isn't confirmed: it goes straight to the check, which says what is wrong.
    if (cents === null || cents < 1 || cents > leftCents) startTransition(() => send(form));
    else setPending({ form, amount: formatMoney(cents, { currency }) });
  };
  const confirm = () => {
    if (pending) startTransition(() => send(pending.form));
  };

  return (
    <form onSubmit={submit} className={styles.form} noValidate aria-labelledby="refund-heading">
      <h2 id="refund-heading" className={`ma-title-2 ${listStyles.flush}`}>
        {t("submit")}
      </h2>
      <p className={`ma-muted ${listStyles.flush}`}>{processor ? t("processorIntro", { provider }) : t("manualIntro")}</p>
      {state.status === "invalid" && (
        <SaveResult key={state.at} keepAddress>
          <Alert
            tone="danger"
            title={t("invalid")}
            action={
              <ul className={styles.errorList}>
                {wrong.map((field) => (
                  <li key={field}>
                    <a className="ma-link" href={`#${ID[field]}`} onClick={(event) => focusField(event, ID[field])}>
                      {errorText[field]}
                    </a>
                  </li>
                ))}
                {fields.includes("form") && <li>{t("errors.form")}</li>}
              </ul>
            }
          >
            {t("invalidFix")}
          </Alert>
        </SaveResult>
      )}
      {state.status !== "idle" && state.status !== "invalid" && (
        <SaveResult key={state.at} keepAddress>
          <Alert tone="danger" title={t("notRefunded")}>
            {problems[state.status]}
          </Alert>
        </SaveResult>
      )}
      <input type="hidden" name="key" value={firstKey} />
      <input type="hidden" name="paymentId" value={paymentId} />
      <TextField
        id={ID.amountCents}
        name="amount"
        label={t("fields.amount")}
        description={t("fields.amountHelp", { left: leftText })}
        inputMode="decimal"
        defaultValue={centsToText(leftCents)}
        onChange={() => touch(F.amountCents)}
        isRequired
        validationBehavior={ARIA_VALIDATION}
        {...errorFor(F.amountCents)}
      />
      {!processor && (
        <>
          <RadioGroup
            id={ID.method}
            name="method"
            label={t("fields.method")}
            value={method}
            options={METHODS.map((m) => ({ id: m, label: methodText[m]! }))}
            onChange={(value) => (setMethod(value), touch(F.method))}
            isRequired
            validationBehavior={ARIA_VALIDATION}
            {...errorFor(F.method)}
          />
          <TextField id={ID.reference} name="reference" label={t("fields.reference")} description={t("fields.referenceHelp")} onChange={() => touch(F.reference)} isRequired={method !== CASH} validationBehavior={ARIA_VALIDATION} {...errorFor(F.reference)} />
          <TextField id={ID.refundedOn} name="refundedOn" type="date" label={t("fields.refundedOn")} defaultValue={today} onChange={() => touch(F.refundedOn)} isRequired validationBehavior={ARIA_VALIDATION} {...errorFor(F.refundedOn)} />
        </>
      )}
      <div>
        <Button type="submit" variant="primary" isUnavailable={sending}>
          {sending && !pending ? t("busy") : t("submit")}
        </Button>
      </div>
      <ConfirmDialog
        isOpen={pending !== null}
        onOpenChange={(open) => !open && !sending && setPending(null)}
        title={t("confirmTitle", { amount: pending?.amount ?? "", payer })}
        confirmLabel={t("confirm", { amount: pending?.amount ?? "" })}
        cancelLabel={t("cancel")}
        onConfirm={confirm}
        busyText={sending ? t("busy") : undefined}
      >
        {processor ? t("confirmProcessor", { provider }) : t("confirmManual")}
      </ConfirmDialog>
    </form>
  );
}
