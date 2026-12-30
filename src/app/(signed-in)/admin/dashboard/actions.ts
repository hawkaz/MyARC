"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withClub } from "@/db";
import { setDashboardTiles, type DashboardTiles } from "@/lib/membership";
import { can } from "@/lib/permissions";
import { DASHBOARD_TILES } from "@/lib/settings/club-values";
import { viewer } from "../../viewer";

/** Saves who sees each dashboard tile (docs/specs/membership-dashboard.md); refused, and nothing changed, without membership.manage. */
export async function saveDashboardTilesForm(form: FormData): Promise<void> {
  const { clubId, person } = await viewer();
  const tiles = Object.fromEntries(DASHBOARD_TILES.map((tile) => [tile, String(form.get(tile) ?? "")])) as DashboardTiles;
  let result: string;
  try {
    result = await withClub(clubId, async (tx) => {
      if (!(await can(tx, person.id, "membership.manage"))) return "error=forbidden";
      await setDashboardTiles(tx, person.id, tiles);
      return `saved=${Date.now()}`;
    });
  } catch {
    // A refused map and any other failure both change nothing.
    result = "error=failed";
  }
  // A second save would otherwise come back to the first one's cached page.
  revalidatePath("/admin/dashboard");
  revalidatePath("/");
  redirect(`/admin/dashboard?${result}`);
}
