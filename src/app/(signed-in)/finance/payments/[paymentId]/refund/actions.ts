"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withClub } from "@/db";
import { refundPayment, RefundError, type RefundField } from "@/lib/payments/refunds";
import { parsePrice } from "../../../../admin/membership/types/price";
import { viewer } from "../../../../viewer";

export type RefundState =
  | { status: "idle" }
  | { status: "invalid"; at: number; fields: (RefundField | "tooMuch" | "form")[] }
  | { status: "forbidden" | "notConnected" | "failed" | "notFound" | "error"; at: number };

/** Refunds the form's payment; on success goes back to the payment list, which says what happened. */
export async function refund(_state: RefundState, form: FormData): Promise<RefundState> {
  const { clubId, person } = await viewer();
  const at = Date.now();
  const text = (name: string) => String(form.get(name) ?? "");
  const amountCents = parsePrice(text("amount"));
  try {
    await withClub(clubId, (tx) =>
      refundPayment(tx, person.id, {
        key: text("key"),
        paymentId: text("paymentId"),
        // An amount that can't be read is sent as one the lib refuses, so every wrong field is named together.
        amountCents: amountCents ?? 0,
        // Used only for a payment refunded by hand; the lib decides that from the payment itself.
        method: text("method"),
        reference: text("reference"),
        refundedOn: text("refundedOn"),
      }),
    );
  } catch (error) {
    // Not a refusal: say it couldn't be saved, without claiming nothing was refunded.
    if (!(error instanceof RefundError)) {
      console.error(`Refunding a payment failed: ${error instanceof Error ? error.name : "unknown error"}`);
      return { status: "error", at };
    }
    if (error.reason === "invalid") return { status: "invalid", at, fields: error.fields.length > 0 ? error.fields : ["form"] };
    if (error.reason === "tooMuch") return { status: "invalid", at, fields: ["tooMuch"] };
    return { status: error.reason, at };
  }
  revalidatePath("/finance/payments");
  // The list reads the refund back by its key, so the address can't make it say something else.
  redirect(`/finance/payments?refunded=${encodeURIComponent(text("key"))}`);
}
