# Layout

Every signed-in screen uses the same shell, so members and officers always know where they are. See the AppShell preview for the default.

## The shell

- **Top bar** (`topbar-height`, `header` fill, `on-header` text): the "Skip to main content" link first, then the menu button (below 1024px only), the club logo and name linking home, the search field, help, and the account menu showing the member's callsign. After the page scrolls, add `shadow-raised`.
- **Sidebar** (1024px and wider, `sidebar-width`, `surface-raised`, 1px `line` border on its right): navigation grouped by role. Members see Home, My membership, Events, Directory and Elections. Officers also see Members, Payments, Ledger, Email, Reports and Settings. Show only what the member's role allows. Mark the current page with `brand-soft`, `brand` text and `aria-current="page"`.
- **Below 1024px**, the sidebar becomes a modal drawer over `scrim`, opened by the menu button and closed by Escape, the close button or a tap on the scrim.
- **Content** sits on `surface`, no wider than `content-max`, with `space-6` side padding (`space-5` below 640px).
- **Footer** in `small` and `ink-muted`: the club's contact link, privacy, the "Powered by MyARC" badge and the version number.
- Landmarks in order: `header`, `nav`, `main`, `footer`.

## Breakpoints

Write media queries in em so they follow the member's text size: 40em (640px), 64em (1024px) and 90em (1440px). Phones get one column; 640px and up allows two-column forms and card grids; 1024px and up shows the sidebar; 1440px and up only adds margin.

## Page anatomy

1. A breadcrumb, only when the page is more than one level deep.
2. The `title-1` page title, with one line of `ink-muted` description when the title needs it.
3. Page actions on the right of the title: at most one primary button and up to two secondary ones. Below 640px, they go under the title, with the primary at full width.
4. The content, with sections separated by `space-7` and headed in `title-2`.

## Page types

- **List** (Members, Payments, Events): a filter row, then a table, then pagination. Put the count in the description ("214 members, 12 renewals due"). Phones show each row as a card.
- **Detail** (one member, one event): a summary card with the key facts and status, then tabs for history, payments and notes.
- **Form** (add member, club settings): one column within `measure`, sections headed in `title-2`, and labels above the fields. Long forms get a save bar fixed to the bottom of the screen. Never use placeholders as labels.
- **Dashboard** (officer home): a card grid of 1, 2 or 3 columns, with the most urgent task (renewals due, unpaid invoices) first.
- **Wizard** (first-run setup, importing members): a step list, one task per page, and Back and Continue buttons in the same place on every step.

## Tables

- Header cells in `small`, `ink-muted`, with a 2px `line-strong` rule below. Rows are separated by `line`; hovered rows get `surface-sunken`.
- Set callsigns in `callsign`, and right-align money and counts with tabular figures.
- Sortable columns are buttons inside the header cell, with an arrow and `aria-sort`.
- On narrow screens, the table scrolls sideways inside its own container with the first column fixed, or switches to a card per row. The page never scrolls sideways.

## Feedback

- **Loading:** show text ("Loading members…") with `aria-busy` on the region. Use no spinners longer than a second and no skeleton shimmer.
- **Success:** a short `role="status"` message near the action ("Payment recorded").
- **Errors:** list them at the top of the form with links to the fields, and show each message under its field.
- **Destructive actions:** confirm in a dialog that names the thing ("Delete the event Field Day 2027?") and labels the button with the verb ("Delete event").
