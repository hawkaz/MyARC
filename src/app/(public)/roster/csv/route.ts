import { headers } from "next/headers";
import { withClub } from "@/db";
import { signedInPerson } from "@/lib/auth";
import { MembershipError, rosterCsv, rosterViewerLevel } from "@/lib/membership";
import { clubBranding } from "../../../PublicPage";
import { rosterFilter } from "../filter";

export const dynamic = "force-dynamic";

const notFound = () => new Response(null, { status: 404 });

// The roster as CSV (docs/specs/roster-export.md): for signed-in people with directory.view or viewAll, with the
// filter in the address, built by rosterCsv from what the roster shows this viewer. Each download is audited.
export async function GET(request: Request): Promise<Response> {
  const branding = await clubBranding();
  if (!branding) return notFound();
  const viewer = await signedInPerson(branding.clubId, await headers());
  if (!viewer || (viewer.needsStrong && !viewer.strong)) return notFound();
  // Every value of a repeated key, so rosterFilter takes the first, as the page does.
  const params = new URL(request.url).searchParams;
  const search = { type: params.getAll("type"), status: params.getAll("status"), household: params.getAll("household") };
  const file = await withClub(branding.clubId, async (tx) => {
    // The page's rule for showing the link: a member's or the board's roster, not the public one.
    if ((await rosterViewerLevel(tx, viewer.id)) === "public") return null;
    return rosterCsv(tx, viewer.id, rosterFilter(search));
  }).catch((error: unknown) => {
    if (error instanceof MembershipError) return null;
    throw error;
  });
  if (!file) return notFound();
  return new Response(file.csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${file.filename}"`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    },
  });
}
