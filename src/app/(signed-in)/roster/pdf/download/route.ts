import { withClub } from "@/db";
import { clubDate, currentRosterPdf } from "@/lib/membership";
import { readSetting } from "@/lib/settings";
import { viewer } from "../../../viewer";

export const dynamic = "force-dynamic";

// The signed-in person's newest roster PDF (docs/specs/roster-export.md); not found for anyone who no
// longer may download the roster, or when there is no finished PDF made at their level in the last day.
// The job audited its making.
export async function GET(): Promise<Response> {
  const { clubId, person } = await viewer();
  const file = await withClub(clubId, async (tx) => {
    const current = await currentRosterPdf(tx, clubId, person.id);
    if (!current?.pdf || !current.job) return null;
    return { bytes: current.pdf, date: clubDate(current.job.finishedAt ?? current.job.createdAt, await readSetting(tx, clubId, "club.timeZone")) };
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
