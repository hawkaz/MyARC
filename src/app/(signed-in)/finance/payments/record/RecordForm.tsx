"use client";
import { useTranslations } from "next-intl";
import { startTransition, useActionState, useState, type FormEvent, type MouseEvent } from "react";
import { formatCalendarDate, formatMoney } from "@/lib/format";
import { Alert, Button, RadioGroup, Select, TextField } from "@/ui";
import { centsToText } from "../../../admin/membership/types/price";
import { SaveResult } from "../../../admin/SaveResult";
import styles from "../../../admin/admin.module.css";
import { recordPayment, type RecordState } from "./actions";
import type { Purpose } from "./load";
import type { ManualEffect } from "@/lib/payments/manual";

const idle = { status: "idle" } as const;
// The ids the error summary links to, in the form's order.
const ID = { purpose: "payment-purpose", method: "payment-method", payerName: "payment-payer", reference: "payment-reference", paidOn: "payment-date", amountCents: "payment-amount" } as const;
const ORDER = ["purpose", "method", "payerName", "reference", "paidOn", "amountCents", "form"] as const;
const FIELDS = ORDER.filter((field): field is keyof typeof ID => field !== "form");
const ARIA_VALIDATION = "aria";
// The fields a problem can name, and the methods in the order offered.
const F = { purpose: "purpose", method: "method", payerName: "payerName", reference: "reference", paidOn: "paidOn", amountCents: "amountCents" } as const;
const METHODS = ["check", "cash", "zelle"] as const;
const CASH = "cash";

// A summary link moves focus into its field: the trigger of a list, the first choice of a group.
function focusField(event: MouseEvent<HTMLAnchorElement>, id: string) {
  const target = document.getElementById(id)?.closest(".ma-field")?.querySelector<HTMLElement>("input, button, textarea");
  if (!target) return;
  event.preventDefault();
  target.focus();
  target.scrollIntoView({ block: "center" });
}

/** Records a Zelle, cash or check payment against an application or a renewal (docs/specs/manual-payments.md). */
export function RecordForm({ purposes, firstKey, today }: { purposes: Purpose[]; firstKey: string; today: string }) {
  const t = useTranslations("manualPayment");
  const [state, record, recording] = useActionState<RecordState, FormData>(recordPayment, idle);
  const key = state.status === "recorded" ? state.key : firstKey;
  const [purpose, setPurpose] = useState<string | null>(null);
  const [payer, setPayer] = useState("");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<string | null>(null);
  // What choosing a purpose last filled in, so a new choice replaces it unless the treasurer typed over it.
  const [filled, setFilled] = useState({ payer: "", amount: "" });
  // Fields changed since the last try: their error from that try no longer applies.
  const [edited, setEdited] = useState<string[]>([]);
  const wrong = state.status === "invalid" ? ORDER.filter((field) => state.fields.includes(field) && !edited.includes(field)) : [];
  const errorFor = (field: (typeof ORDER)[number]) => (wrong.includes(field) ? { isInvalid: true, errorMessage: errorText[field] } : {});
  // Every key written out, so the message check sees each one.
  const errorText: Record<(typeof ORDER)[number], string> = {
    purpose: t("errors.purpose"),
    method: t("errors.method"),
    payerName: t("errors.payerName"),
    reference: t("errors.reference"),
    paidOn: t("errors.paidOn"),
    amountCents: t("errors.amountCents"),
    form: t("errors.form"),
  };
  const methodText: Record<string, string> = { check: t("methods.check"), cash: t("methods.cash"), zelle: t("methods.zelle") };
  const empty = (
    <Alert tone="info" title={t("emptyTitle")}>
      {t("empty")}
    </Alert>
  );
  const recordedText = (s: Extract<RecordState, { status: "recorded" }>) => t("recorded", { amount: formatMoney(s.amountCents), method: s.method, name: s.name });
  const effectText: Record<ManualEffect, string> = {
    approved: t("effects.approved"),
    waitingForApproval: t("effects.waitingForApproval"),
    waitingForPayment: t("effects.waitingForPayment"),
    renewed: t("effects.renewed"),
    notRenewed: t("effects.notRenewed"),
  };
  const touch = (field: string) => setEdited((current) => [...current, field]);
  const labelOf = (p: Purpose) =>
    p.kind === "application"
      ? t("applicationOption", { name: p.name, type: p.typeName, due: formatMoney(p.dueCents) })
      : t("renewalOption", { name: p.name, type: p.typeName, date: formatCalendarDate(p.endDate!) });
  const choose = (id: string | null) => {
    setPurpose(id);
    touch(F.purpose);
    const chosen = purposes.find((p) => p.id === id);
    if (!chosen) return;
    // Filled in from what was chosen, as a start the treasurer can change.
    const due = chosen.dueCents > 0 ? centsToText(chosen.dueCents) : "";
    if (!payer || payer === filled.payer) setPayer(chosen.name);
    if (!amount || amount === filled.amount) setAmount(due);
    setFilled({ payer: chosen.name, amount: due });
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setEdited([]);
    startTransition(() => record(form));
  };
  // A recorded payment empties the form for the next one.
  const [recordedAt, setRecordedAt] = useState(0);
  if (state.status === "recorded" && state.at !== recordedAt) {
    setRecordedAt(state.at);
    setPurpose(null);
    setPayer("");
    setAmount("");
    setMethod(null);
    setFilled({ payer: "", amount: "" });
  }

  if (purposes.length === 0) {
    // The last payment due was just recorded, or there was none: say so, and offer no form.
    return (
      <div className={styles.form}>
        {state.status === "recorded" && (
          <SaveResult key={state.at} keepAddress>
            <Alert tone="success" title={state.effect ? recordedText(state) : t("duplicate")}>
              {state.effect && effectText[state.effect]}
            </Alert>
          </SaveResult>
        )}
        {empty}
      </div>
    );
  }
  return (
    <form key={key} onSubmit={submit} className={styles.form} noValidate>
      {state.status === "invalid" && (
        <SaveResult key={state.at} keepAddress>
          <Alert
            tone="danger"
            title={t("invalid")}
            action={
              <ul className={styles.errorList}>
                {FIELDS.filter((field) => state.fields.includes(field)).map((field) => (
                  <li key={field}>
                    <a className="ma-link" href={`#${ID[field]}`} onClick={(event) => focusField(event, ID[field])}>
                      {errorText[field]}
                    </a>
                  </li>
                ))}
                {state.fields.includes("form") && <li>{errorText.form}</li>}
              </ul>
            }
          >
            {t("invalidFix")}
          </Alert>
        </SaveResult>
      )}
      {(state.status === "forbidden" || state.status === "failed") && (
        <SaveResult key={state.at} keepAddress>
          <Alert tone="danger" title={t("notRecorded")}>
            {state.status === "forbidden" ? t("forbidden") : t("failed")}
          </Alert>
        </SaveResult>
      )}
      {state.status === "recorded" && (
        <SaveResult key={state.at} keepAddress>
          <Alert tone="success" title={state.effect ? recordedText(state) : t("duplicate")}>
            {state.effect && effectText[state.effect]}
          </Alert>
        </SaveResult>
      )}
      <input type="hidden" name="key" value={key} />
      <input type="hidden" name="purpose" value={purpose ?? ""} />
      <Select
        id={ID.purpose}
        label={t("fields.purpose")}
        description={t("fields.purposeHelp")}
        placeholder={t("fields.purposePlaceholder")}
        options={purposes.map((p) => ({ id: p.id, label: labelOf(p) }))}
        value={purpose}
        onChange={choose}
        isRequired
        validationBehavior={ARIA_VALIDATION}
        {...errorFor(F.purpose)}
      />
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
      <TextField id={ID.payerName} name="payerName" label={t("fields.payerName")} description={t("fields.payerNameHelp")} value={payer} onChange={(v) => (setPayer(v), touch(F.payerName))} isRequired validationBehavior={ARIA_VALIDATION} {...errorFor(F.payerName)} />
      <TextField id={ID.reference} name="reference" label={t("fields.reference")} description={t("fields.referenceHelp")} onChange={() => touch(F.reference)} isRequired={method !== CASH} validationBehavior={ARIA_VALIDATION} {...errorFor(F.reference)} />
      <TextField id={ID.paidOn} name="paidOn" type="date" label={t("fields.paidOn")} defaultValue={today} onChange={() => touch(F.paidOn)} isRequired validationBehavior={ARIA_VALIDATION} {...errorFor(F.paidOn)} />
      <TextField id={ID.amountCents} name="amount" label={t("fields.amount")} description={t("fields.amountHelp")} inputMode="decimal" value={amount} onChange={(v) => (setAmount(v), touch(F.amountCents))} isRequired validationBehavior={ARIA_VALIDATION} {...errorFor(F.amountCents)} />
      <div>
        <Button type="submit" variant="primary" isUnavailable={recording}>
          {recording ? t("recording") : t("record")}
        </Button>
      </div>
    </form>
  );
}
