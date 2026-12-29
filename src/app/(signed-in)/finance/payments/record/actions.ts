"use server";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { withClub } from "@/db";
import { notifyApplicant } from "@/lib/membership/notify";
import { ManualPaymentError, recordManualPayment, type ManualEffect, type ManualField, type ManualPaymentInput } from "@/lib/payments/manual";
import { parsePrice } from "../../../admin/membership/types/price";
import { viewer } from "../../../viewer";

export type RecordState =
  | { status: "idle" }
  | { status: "recorded"; at: number; key: string; effect: ManualEffect | null; amountCents: number; method: string; name: string }
  | { status: "invalid"; at: number; fields: (ManualField | "form")[] }
  | { status: "forbidden" | "failed"; at: number };

function purposeOf(value: string): ManualPaymentInput["purpose"] | null {
  const [kind, id = ""] = value.split(":");
  if (kind === "application") return { type: "application", applicationId: id };
  if (kind === "renewal") return { type: "renewal", termId: id };
  return null;
}

/** Records the form's payment; on success returns a new key, so the emptied form records a new payment. */
export async function recordPayment(_state: RecordState, form: FormData): Promise<RecordState> {
  const { clubId, person } = await viewer();
  const at = Date.now();
  const text = (name: string) => String(form.get(name) ?? "");
  const purpose = purposeOf(text("purpose"));
  const amountCents = parsePrice(text("amount"));
  // A purpose or amount that can't be read is sent as one the lib refuses, so every wrong field is named together.
  const unread: ManualField[] = [...(purpose ? [] : ["purpose" as const]), ...(amountCents === null ? ["amountCents" as const] : [])];
  const input: ManualPaymentInput = {
    key: text("key"),
    method: text("method"),
    purpose: purpose ?? { type: "application", applicationId: "" },
    payerName: text("payerName"),
    reference: text("reference"),
    paidOn: text("paidOn"),
    amountCents: amountCents ?? 0,
  };
  try {
    const result = await withClub(clubId, (tx) => recordManualPayment(tx, person.id, input));
    // After the commit, as the webhook does; the payment is recorded either way.
    if (result.approvedApplicationId) await notifyApplicant(clubId, result.approvedApplicationId, "approved").catch(() => false);
    revalidatePath("/finance/payments/record");
    return { status: "recorded", at, key: randomUUID(), effect: result.effect, amountCents: input.amountCents, method: input.method, name: input.payerName.trim() };
  } catch (error) {
    if (!(error instanceof ManualPaymentError)) return { status: "failed", at };
    if (error.reason === "forbidden") return { status: "forbidden", at };
    if (error.reason !== "invalid") {
      // Paid or changed meanwhile: read the list again, so the choice that isn't due goes away.
      revalidatePath("/finance/payments/record");
      return { status: "invalid", at, fields: ["purpose"] };
    }
    const fields = [...new Set([...error.fields, ...unread])];
    return { status: "invalid", at, fields: fields.length > 0 ? fields : ["form"] };
  }
}
