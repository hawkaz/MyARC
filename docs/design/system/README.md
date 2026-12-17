MyARC is open-source club management for amateur radio clubs: membership, dues, the treasurer's ledger, events, email and elections. Each club runs its own copy and puts its own logo and color on it. This system is the default look, the rules every screen follows, and the rules for how a club's branding takes over. Build every screen from these tokens and components; never hard-code a color, size or font.

The product's job is to make club volunteers' lives easier. The brand should feel like a well-run club station: calm, organized, welcoming to newcomers, and readable by everyone, including members with low vision.

## Content fundamentals

Write like a helpful club officer: plain, warm and brief.

- **Address the reader as "you."** Call the club by its name ("Your dues to the club are paid through Dec 31"). Don't speak as "we" for the software.
- **Sentence case everywhere**: page titles, buttons, menu items, column headers. No all caps, except callsigns.
- **Lead buttons with a verb and name the thing**: "Renew membership", "Record payment", "Send to members". Not "Submit", "OK" or "Click here".
- **Callsigns are always uppercase and set in `callsign`**: "N0CALL". Accept lowercase input and convert it.
- **Use ham terms where hams use them** (callsign, net, QSL, Field Day, repeater). Spell out everything else, and spell out acronyms on first use in help text ("Volunteer Examiner (VE) session").
- **Errors say what happened and what to do next**: "Enter a callsign, like N0CALL." "That card was declined. Try another card or pay the treasurer in person."
- **Confirmations repeat the facts**: "Payment of $25.00 recorded for N0CALL."
- **Empty states invite the first step**: "No events yet. Add your club's first meeting or net."
- **No exclamation marks, no emoji, no "Oops."** Don't joke in errors or anything about money.
- **Dates and money follow the club's locale setting**: "Jan 15, 2027", "$25.00". Always show the time zone with event times.

## Visual foundations

### Color

Colors are semantic tokens with a `light` and a `dark` theme. The product follows the device's setting and lets each member override it. Use the role, never the hex value.

- **Surfaces:** `surface` is the page, `surface-raised` holds cards, tables, inputs and the bars, and `surface-sunken` is for hover rows and wells. Set text in `ink`, with `ink-muted` for secondary text.
- **Brand:** `brand` is for primary buttons, links and the selected nav item. Put `on-brand` text on `brand` and `brand-strong`; use `brand-soft` for selected and hover backgrounds. A club's color replaces this family (see Club branding).
- **Signal:** `signal` amber is the station dot in the logo and the "Live" badge on an active net; `signal-soft` and `signal-ink` carry warnings. `signal` is a fill only: put `on-signal` text on it, and use `signal-ink` when amber has to be text or an icon.
- **Status:** `success`, `danger` and `info`, each with a `-soft` background. A status color never appears alone. It always comes with an icon and a word ("Active", "Lapsed").
- **Lines:** `line` is a decorative divider. Any edge that defines a control (inputs, checkboxes, secondary buttons) uses `line-strong`, which reaches 3:1.
- Every text token's usage note names the grounds it reaches 4.5:1 on, in both themes. Don't put text on a ground its note doesn't list.

### Type

- Set everything in **Atkinson Hyperlegible Next**. The Braille Institute designed it for low-vision readers, and it ships with the app under the SIL Open Font License, so clubs load no outside fonts.
- Use **Atkinson Hyperlegible Mono** only for `callsign` and `code`: callsigns, frequencies, tones and IDs. The fixed width lines callsigns up in tables.
- Use the styles as named: `title-1` once per page as the h1, `title-2` for sections, `title-3` for cards and dialogs, and `body` for everything else. Use `label` for form labels and button text, and `small` for help text, timestamps, badges and table headers. `display` appears only on sign-in and public landing pages.
- Sizes are in rem so the member's browser text size scales the whole product. Never set text smaller than `small` (0.875rem). Keep running text and forms within `measure`.

### Space, shape and depth

- Use the spacing scale only, `space-1` (4px) to `space-8` (64px). For cards use `space-5` padding; for pages use `space-6` side padding on desktop and `space-5` on phones.
- **Radius:** `radius-md` for buttons, inputs and alerts; `radius-lg` for cards and dialogs; `radius-pill` only for status badges and counters; `radius-sm` for checkboxes.
- **Borders, not shadows:** cards are `surface-raised` with a 1px `line` border. Only menus, popovers and dialogs float, with `shadow-overlay`. The top bar takes `shadow-raised` only after the page scrolls.

### States

- **Focus:** every interactive element shows a 3px `focus-ring` outline, offset 2px, on keyboard focus. Never remove it. Clubs can't change `focus-ring`.
- **Hover:** fills step to `brand-strong`; quiet controls get `brand-soft`; table rows get `surface-sunken`.
- **Selected:** use `brand-soft` with `brand` text, plus `aria-current` or `aria-selected`.
- **Invalid:** give the field a 2px `danger` edge and put a message with an icon under it. Never rely on the red edge alone.
- **Disabled:** avoid it. Prefer leaving the control enabled and explaining what is missing when it is used. When a control must be disabled, use `ink-muted` on `surface-sunken` and say why next to it.

### Motion

Keep motion short and quiet: 150ms ease-out color and opacity changes only. Nothing slides, bounces or autoplays. Under `prefers-reduced-motion: reduce`, drop transitions entirely.

### Imagery

The product ships no photos. Clubs upload their own (Field Day, the station, meetings), and every upload requires alt text. Don't use stock photos of radios or people.

## Iconography

- Use **Lucide** (ISC License) through `lucide-react`: 24px grid, 2px stroke, round caps. Size icons `icon-md` (20px) in buttons, nav and alerts, and `icon-lg` (24px) when they stand alone.
- Pair every icon with a visible word, except the universally known close, menu and search buttons. Those get an `aria-label` and a tooltip.
- Status icons are fixed: check-circle for success, clock for pending or grace period, alert-triangle for warning, x-circle for danger or lapsed, and info for information.
- No emoji in the interface.
- The component previews in this system draw simplified stand-ins on the same 24px, 2px-stroke grid. The product uses Lucide's own files.

## Accessibility baseline

The minimum is WCAG 2.2 AA, on every screen, in both themes and for every club's colors.

- Text reaches 4.5:1 on its ground, and controls, focus rings and meaningful icons reach 3:1. The tokens already do this, and the club color rules keep it true.
- Targets are at least `control-height` (44px), well above the 24px minimum in WCAG 2.2 SC 2.5.8.
- Everything works by keyboard. Build components on React Aria Components (Apache-2.0) to get keyboard behavior, focus management and screen-reader semantics.
- The sticky top bar must never cover the focused element. Set `scroll-padding-top` to `topbar-height` plus `space-4`.
- Pages reflow at 320px wide and at 200% zoom with no horizontal scrolling, except inside data tables.
- Every page has one h1, landmarks (header, nav, main, footer) and a "Skip to main content" link as the first focusable element.

## Components

Build the components on React Aria Components. Their styles are in `components/bundle.css` as `ma-` classes, and each component has a guideline and a live preview. See Logo, Club branding and Layout for the rest of the rules.
