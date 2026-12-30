"use server";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { withClub } from "@/db";
import { signedInPerson } from "@/lib/auth";
import { enqueue } from "@/lib/jobs";
import { MembershipError, ROSTER_PDF_JOB, ROSTER_PDF_RETRY, rosterFor, type RosterPdfPayload } from "@/lib/membership";
import { clubBranding } from "../../PublicPage";
import { rosterFilter } from "./filter";

/**
 * Queues a PDF of the roster as listed (docs/specs/roster-export.md), for the same people who may
 * download the CSV. The filter is checked now, so a refused one queues nothing.
 */
export async function createRosterPdf(form: FormData): Promise<void> {
  const branding = await clubBranding();
  if (!branding) notFound();
  const viewer = await signedInPerson(branding.clubId, await headers());
  if (!viewer || (viewer.needsStrong && !viewer.strong)) notFound();
  const text = (key: string) => form.getAll(key).filter((value): value is string => typeof value === "string");
  const filter = rosterFilter({ type: text("type"), status: text("status"), household: text("household") });
  let queued: boolean;
  try {
    queued = await withClub(branding.clubId, async (tx) => {
      if ((await rosterFor(tx, viewer.id, filter)).level === "public") return false;
      const payload: RosterPdfPayload = { personId: viewer.id, filter };
      await enqueue(branding.clubId, ROSTER_PDF_JOB, payload, { retry: ROSTER_PDF_RETRY });
      return true;
    });
  } catch (error) {
    if (error instanceof MembershipError) notFound();
    console.error("Queueing the roster PDF failed:", error instanceof Error ? error.name : "unknown error");
    redirect("/roster/pdf?error=start");
  }
  if (!queued) notFound();
  redirect("/roster/pdf");
}
