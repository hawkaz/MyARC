"use server";
import { notFound, redirect } from "next/navigation";
import { withClub } from "@/db";
import { enqueue } from "@/lib/jobs";
import { CARD_PDF_JOB, CARD_PDF_RETRY, mayGetCard, type CardPdfPayload } from "@/lib/membership";
import { viewer } from "../../viewer";

/**
 * Queues a card PDF (docs/specs/membership-cards.md): the signed-in person's own, or, with
 * membership.manage, the member's named in the form. mayGetCard decides, so a forged person ID
 * queues nothing and gets not found.
 */
export async function createCardPdf(form: FormData): Promise<void> {
  const { clubId, person } = await viewer();
  const named = form.get("person");
  const personId = typeof named === "string" && named ? named : person.id;
  let queued: boolean;
  try {
    queued = await withClub(clubId, async (tx) => {
      if (!(await mayGetCard(tx, person.id, personId))) return false;
      const payload: CardPdfPayload = { requesterId: person.id, personId };
      await enqueue(clubId, CARD_PDF_JOB, payload, { retry: CARD_PDF_RETRY });
      return true;
    });
  } catch (error) {
    console.error("Queueing the card PDF failed:", error instanceof Error ? error.name : "unknown error");
    redirect("/membership/card/pdf?error=start");
  }
  if (!queued) notFound();
  redirect("/membership/card/pdf");
}
