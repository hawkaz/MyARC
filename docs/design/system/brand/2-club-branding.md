# Club branding

Each club puts its own logo and colors on its copy of MyARC. A club changes how the product looks, never how it reads: meaning, contrast and focus stay the same for every club.

## What a club can set

Club admins set these under **Settings → Club branding**. Each one falls back to the MyARC default when left empty.

| Setting | Required | Drives |
| --- | --- | --- |
| Club name | Yes | Top bar, page titles ("Members · Club name"), emails, receipts |
| Logo for light backgrounds | No | Top bar, emails, receipts, sign-in page |
| Logo for dark backgrounds | No | The same places in the dark theme |
| Square icon | No | Browser tab and home-screen icon. Without one, the app uses `myarc-app-icon.svg`. |
| Primary color | No | `brand`, `brand-strong`, `brand-soft`, `on-brand` |
| Secondary color | No | `header` and `on-header`: the top bar and the band at the top of public pages |

Everything else is fixed for every club: the surfaces, `ink`, the lines, the `signal` family, the status colors, `focus-ring`, the type and the spacing. That keeps "Lapsed" looking like "Lapsed" and keyboard focus visible on every club's site.

## How the app derives colors

A club picks a color for its identity, not for contrast, so the app derives the tokens from it rather than using it raw. For each theme, the app keeps the color's hue and moves only its lightness (in OKLCH), lowering chroma if needed to stay inside sRGB, until every pair passes.

**Primary color → brand family**

- **Light theme:** `brand-soft` sits at lightness 0.94 with chroma no higher than 0.04. Darken `brand` until it reaches 4.5:1 on `surface`, `surface-sunken` and `brand-soft`, and white text reaches 4.5:1 on it. `brand-strong` is 0.07 darker; `on-brand` is white.
- **Dark theme:** `brand-soft` sits at lightness 0.27 with chroma no higher than 0.05. Lighten `brand` until it reaches 4.5:1 on `surface-raised` and `brand-soft`, and `on-brand` (#062326) reaches 4.5:1 on it. `brand-strong` is 0.08 lighter.
- A color that already passes is used exactly as chosen.

**Secondary color → header**

- Use the color as `header` if white or `ink` text reaches 4.5:1 on it, and set `on-header` to whichever reaches the higher ratio.
- If neither does, nudge the lightness until one passes.

**Examples**

| Club picks | Light `brand` | Dark `brand` | What happened |
| --- | --- | --- | --- |
| Maroon #8C1D2F | #8C1D2F | #DB676F | Light kept exactly; dark lightened |
| Gold #E8B923 | #836600 | #E8B923 | Light darkened so it works as text; dark kept exactly |
| Green #2E7D32 | #29782D | #529F53 | Light darkened slightly; dark lightened |

## What the admin sees

- A live preview of the top bar, a primary button, a link, a selected nav item and a status badge, in both themes, updating as the color changes.
- The chosen swatch next to each derived swatch with its ratio, and one plain sentence when the app changed something: "We darkened your gold for text and buttons so everyone can read them. Your logo isn't changed."
- Saving is always allowed, because the derived values always pass. There is no manual override below WCAG 2.2 AA.

## Logo checks

- Accept SVG or PNG. A PNG must be at least 128px tall with a transparent background. Keep uploads under 1 MB.
- The logo shows 40px tall in the top bar, no wider than 200px, and links to the club's home page. Its alt text is the club name.
- The app measures the logo's opaque pixels against `header` in each theme. Below 3:1, it warns the admin and offers two fixes: upload a version for that background, or show the logo on a white plate with `radius-md` and `space-1` padding.
- Logos are never recolored, cropped or stretched by the app.

## Where each brand appears

- **The club's brand:** every member-facing page, emails (logo in the header, `brand` on buttons), receipts and PDFs, the browser tab and the home-screen icon.
- **The MyARC brand:** the "Powered by MyARC" badge in the footer (shown by default; admins can hide it), the setup wizard before a club is branded, instance-level admin pages (updates, backups, system settings), the docs and the GitHub repository.

## Implementation

- Store each club's settings as data, with the derived values per theme. Never compile them into the build.
- The server emits one small style block per club that overrides only the club tokens under `[data-theme="light"]` and `[data-theme="dark"]`. Cache it and recompute it when the settings change.
- Emails can't rely on CSS variables or dark mode, so inline the light-theme values in them.
