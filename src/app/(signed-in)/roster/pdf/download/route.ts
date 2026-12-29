import { withClub } from "@/db";
import { clubDate, latestRosterPdfJob, readRosterPdf, rosterViewerLevel } from "@/lib/membership";
import { readSetting } from "@/lib/settings";
import { viewer } from "../../../viewer";

export const dynamic = "force-dynamic";

// The signed-in person's newest roster PDF (docs/specs/roster-export.md); not found for anyone who no
// longer may download the roster, or when there is no finished PDF. The job audited its making.
export async function GET(): Promise<Response> {
  const { clubId, person } = await viewer();
  const file = await withClub(clubId, async (tx) => {
    if ((await rosterViewerLevel(tx, person.id)) === "public") return null;
    const job = await latestRosterPdfJob(clubId, person.id);
    if (job?.state !== "completed") return null;
    const bytes = await readRosterPdf(tx, clubId, person.id, job.id);
    return bytes && { bytes, date: clubDate(job.finishedAt ?? job.createdAt, await readSetting(tx, clubId, "club.timeZone")) };
  });
  if (!file) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(file.bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="roster-${file.date}.pdf"`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    },
  });
}
