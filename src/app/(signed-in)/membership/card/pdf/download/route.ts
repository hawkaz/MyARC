import { withClub } from "@/db";
import { currentCardPdf } from "@/lib/membership";
import { viewer } from "../../../../viewer";

export const dynamic = "force-dynamic";

// The signed-in person's newest card PDF (docs/specs/membership-cards.md); not found when there is
// none made in the last day, or they may no longer get that card. The job audited its making.
export async function GET(): Promise<Response> {
  const { clubId, person } = await viewer();
  const pdf = await withClub(clubId, async (tx) => (await currentCardPdf(tx, clubId, person.id)).pdf);
  if (!pdf) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": 'attachment; filename="membership-card.pdf"',
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    },
  });
}
