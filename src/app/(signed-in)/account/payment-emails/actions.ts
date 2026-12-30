"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withClub } from "@/db";
import { isModuleOn } from "@/lib/modules";
import { setPaymentNoticeChoice } from "@/lib/payments/notify";
import { viewer } from "../../viewer";

/** Saves how the signed-in person hears about payments: only their own choice. */
export async function savePaymentEmailsForm(form: FormData): Promise<void> {
  const { clubId, person } = await viewer();
  let result: string;
  try {
    result = await withClub(clubId, async (tx) => {
      // With the finance module off the page answers not found, so a save changes nothing and goes there.
      if (!(await isModuleOn(tx, "finance"))) return "off";
      const mode = String(form.get("mode") ?? "");
      await setPaymentNoticeChoice(tx, person.id, person.id, mode);
      return `saved=${mode}`;
    });
  } catch {
    result = "error=failed";
  }
  // A second save would otherwise come back to the first one's cached page.
  revalidatePath("/account/payment-emails");
  redirect(result === "off" ? "/account/payment-emails" : `/account/payment-emails?${result}`);
}
