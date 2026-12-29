import { createTranslator, NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { DashboardTileData } from "@/lib/membership";
import messages from "../../../../messages/en-US.json" with { type: "json" };
import DashboardError from "./error";
import { TileCards, type Translate } from "./MembershipTiles";

// Each tile's states (docs/specs/membership-dashboard.md, "Screens and states"), with fixed sample data:
// the end-to-end club's counts change with the other test files, so the empty states are proven here.
const t = createTranslator({ locale: "en-US", messages, namespace: "dashboard.tiles" }) as unknown as Translate;
const m = messages.dashboard.tiles;
const render = (tiles: DashboardTileData[], canManagePositions = false) => renderToStaticMarkup(<TileCards tiles={tiles} canManagePositions={canManagePositions} t={t} />);
const months = (counts: number[]) => counts.map((members, i) => ({ month: `2026-${String(i + 1).padStart(2, "0")}`, members }));

describe("the membership tiles", () => {
  it("shows the member count, or that nobody has a current membership", () => {
    expect(render([{ tile: "members", members: 1234 }])).toContain("1,234 people have a current membership");
    expect(render([{ tile: "members", members: 0 }])).toContain(m.members.empty);
  });

  it("shows the period's dates and its new, renewed and lapsed counts", () => {
    const html = render([{ tile: "movement", period: { start: "2026-07-01", end: "2027-06-30" }, new: 3, renewed: 12, lapsed: 2 }]);
    expect(html).toContain("Jul 1, 2026 to Jun 30, 2027");
    expect(html).toMatch(/New members<\/dt><dd class="ma-num">3<\/dd>.*Renewed<\/dt><dd class="ma-num">12<\/dd>.*Lapsed<\/dt><dd class="ma-num">2<\/dd>/);
  });

  it("hides the bars from screen readers and says the numbers in a sentence and a table", () => {
    const html = render([{ tile: "history", history: months([10, 11, 11, 12, 12, 12, 13, 13, 14, 14, 15, 16]) }]);
    expect(html).toContain("16 members in December 2026, compared with 10 in January 2026.");
    expect(html).toMatch(/<div class="[^"]*bars[^"]*" aria-hidden="true">/);
    expect(html).toContain(m.history.show);
  });

  it("shows each position's holder or Vacant, and links to positions only for those who manage them", () => {
    const holder = { positionId: "p1", positionName: "President", personId: "a", personName: "Pat Sample", startDate: "2026-01-01" };
    const vacant = { positionId: "p2", positionName: "Secretary", personId: null, personName: null, startDate: null };
    const html = render([{ tile: "officers", officers: [holder, vacant] }]);
    expect(html).toContain("<dt>President</dt><dd>Pat Sample</dd>");
    expect(html).toContain(`<dt>Secretary</dt><dd>${m.officers.vacant}</dd>`);
    expect(render([{ tile: "officers", officers: [] }])).toContain(m.officers.empty.replace("'", "&#x27;"));
    expect(render([{ tile: "officers", officers: [] }])).not.toContain("/admin/positions");
    expect(render([{ tile: "officers", officers: [] }], true)).toContain('href="/admin/positions"');
  });

  it("shows the ARRL share, or that there are no voting members", () => {
    const html = render([{ tile: "arrl", voting: 2, arrl: 1, share: 0.5 }]);
    expect(html).toContain("50%");
    expect(html).toContain("1 of 2 voting members are ARRL members.");
    expect(render([{ tile: "arrl", voting: 0, arrl: 0, share: null }])).toContain(m.arrl.empty);
  });
});

describe("the dashboard's error state", () => {
  it("says the dashboard couldn't load and offers a reload", () => {
    const locale = "en-US";
    const error = new Error("sample");
    const html = renderToStaticMarkup(
      <NextIntlClientProvider locale={locale} messages={messages}>
        <DashboardError error={error} reset={() => undefined} />
      </NextIntlClientProvider>,
    );
    expect(html).toContain("ma-alert-danger");
    expect(html).toContain(messages.dashboard.errorTitle.replace("'", "&#x27;"));
    expect(html).toContain(messages.dashboard.tryAgain);
  });
});
