# Membership dashboard

Requirements: P1-22, P1-14
Issue: #148

## The job

The board sees the club's membership at a glance on the signed-in dashboard, and chooses which of those tiles members see too.

## Who uses it

- The board: anyone with `membership.view` (the Administrator and Membership manager roles have it). Sees every tile.
- Members: a signed-in person with a current term (active or grace, as `rosterCounts` counts them). Sees the tiles the board shows to members.
- The membership manager (`membership.manage`): chooses each tile's visibility.
- Anyone else signed in (an applicant, a lapsed member without `membership.view`) sees no membership tiles.

## The model

- **Tiles**, in order: `members` (member count, from `rosterCounts`), `movement` (new, renewed and lapsed this period), `history` (members by month), `officers` (today's position holders, from `currentHolders`) and `arrl` (the share of voting members who are ARRL members, from `arrlShare`).
- **Tile visibility** is `members` or `board`, kept in the `dashboard.tiles` setting.
- **This period** is the club's current membership year: from the first day of the `club.fiscalYearStart` month on or before today, for one year. Today is the club's date in `club.timeZone`.
- A **counted term** has status `active`, `grace` or `lapsed`: it was a real membership. Pending and cancelled terms never count.
- **New**: people whose first counted term starts in the period. **Renewed**: people with a counted term starting in the period who have an earlier counted term. **Lapsed**: people with a lapsed term ending in the period and no current term now. Each is a count of people.
- **Members by month**: for each of the last 12 months, ending with this one, the people with a counted term covering the month's last day (today for this month): started on or before it and ending on or after it, or never ending.

## Acceptance criteria

1. The `dashboard.tiles` setting maps each of the five tiles to `members` or `board`. Its default is `members` for `members` and `officers` and `board` for the rest. A map with a missing tile or an unknown level is refused.
2. `setDashboardTiles(tx, actor, tiles)` saves the setting (audited as `setting.update`) and throws `MembershipError` (`tiles:invalid`) for a bad map; `getDashboardTiles(tx)` returns it.
3. `membershipPeriod(fiscalYearStart, today)` returns `{ start, end }`: with the year starting in July, 2026-12-29 gives 2026-07-01 to 2027-06-30, and 2026-03-01 gives 2025-07-01 to 2026-06-30.
4. `membershipMovement(tx, today)` returns `{ period, new, renewed, lapsed }` as in the model. A person whose only earlier term was cancelled or pending is new, not renewed; a lapsed person who renewed later is not lapsed; another club's terms are never counted.
5. `membershipHistory(tx, today)` returns 12 `{ month: "YYYY-MM", members }` entries, oldest first, ending with today's month, counted as in the model, for this club only.
6. `dashboardViewerLevel(tx, personId)` returns `board` with `membership.view`, else `members` with a current term, else null; null for everyone while the membership module is off.
7. `dashboardFor(tx, personId, today)` returns `{ level, tiles }` where `tiles` holds only the tiles the viewer may see, each with its data, in tile order; nothing is read for a tile the viewer may not see. A null level gives no tiles.
8. Part 2: the dashboard shows the tiles `dashboardFor` returns, as in "Screens and states". The board sees all five, a member with the default setting sees the member count and officers, and someone without a current term sees none. The chart's table is reachable by keyboard and screen reader, and the page passes the axe WCAG 2.2 AA checks on phone and desktop in light and dark themes.
9. Part 3: `/admin/dashboard` (menu: Dashboard tiles, in the officers group, permission `membership.manage`) explains who members and the board are, then shows one select per tile (Members and the board, or Board only) with the club's current setting selected. Saving calls `setDashboardTiles`, so it is audited, and shows "Dashboard tiles saved" above the form with the tiles members now see (or that they see none). Anyone without `membership.manage` gets not found; a save after the permission is gone changes nothing and says so.
10. End-to-end tests: the membership manager shows members by month to members and a member then sees it on the dashboard; a member gets not found on the screen; a save after losing the permission changes nothing. The screen passes the axe WCAG 2.2 AA checks on phone and desktop in light and dark themes.

## Screens and states

- **Dashboard** (`/`, part 2): after the existing tasks card, one card per tile the viewer may see, in tile order.
  - Member count: the number and a sentence ("Nobody has a current membership yet." for none).
  - This membership year: the period's dates, then new members, renewed and lapsed.
  - Members by month: a card of its own full row from 40em. A sentence comparing this month with 12 months ago, 12 bars (hidden from screen readers, `ink-muted` on the card) and a "Show members for each month" disclosure (new `Disclosure` in `src/ui`) holding the table that is the chart's text equivalent.
  - Officers: each position with its holder or "Vacant"; with no positions, a sentence, and for people with `admin.positions` a link to add them.
  - ARRL members: the share as a percentage and "1 of 2 voting members are ARRL members."; with no voting members, a sentence.
  - Loading: the existing "Loading your dashboard…". Error: a danger alert saying the dashboard couldn't load, with Reload dashboard. Someone who sees no tiles sees only the tasks card.
- **Dashboard tiles** (`/admin/dashboard`, part 3): heading, a sentence, what each level means (as a list), a link to the dashboard, a select per tile (the member count's is labelled "Member count", so it doesn't read like the level) and Save dashboard tiles; the result shows above the form. Success: a success alert naming the tiles members see. Error: a danger alert, nothing saved (no permission any more, or a server failure). No loading file: it reads one setting, as the roster visibility screen does.

## Settings

- `dashboard.tiles`: `{ members, movement, history, officers, arrl }`, each `members` or `board`. Default: `members` for the member count and officers, `board` for the rest.

## Out of scope

- Choosing a period other than the current membership year.
- Membership history beyond 12 months, or by membership type.
- Financial tiles (Phase 2).

## Open questions

None.

## Assumptions

- Built in three pull requests: the setting and counting functions; the dashboard tiles; the tile visibility screen.
- No new table: tile visibility is one setting, like `roster.visibility`, and settings are already in the full data export.
- The board is `membership.view`, because the tiles are membership data; the membership manager sets visibility with `membership.manage`, as for the roster.
- "This period" is the membership year from `club.fiscalYearStart`, the year terms are dated by. New and renewed use a term's start date, so a renewal paid early counts in the period it starts.
- Members by month uses term dates, not statuses, because statuses aren't kept by date; a member in their grace period after the month's last day is not counted for that month.
- The Officers tile lists every position and its holder, as the Officer history page does: positions have no flag saying which the bylaws name as officers.
- Numbers and month names use the app's default locale, as `src/lib/format.ts` does; there is no club locale setting.
- "The board" on the tile visibility screen means the officers allowed to view membership records, and the screen says so, as Roster visibility explains its "Board only" level; it may differ from the bylaws' board.
- The tile visibility screen's end-to-end tests run with the branding tests, one project at a time, because they change a club-wide setting that `e2e/dashboard.spec.ts` reads; they put the default back when they finish.
- Lapsed uses the expiry date of the lapsed term, so a term that expired just before the period and lapsed after its grace period started counts in the period it expired.
