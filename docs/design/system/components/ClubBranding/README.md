# ClubBranding

This preview shows how one club color becomes the `brand` family, with contrast guaranteed in both themes.

**What it demonstrates:** the default MyARC teal beside two club colors, run through the derivation in the Club branding section. Switch the page between light and dark to see each theme's derived values.

- Only `brand`, `brand-strong`, `brand-soft` and `on-brand` change. Status colors, `focus-ring`, surfaces and type stay the same for every club.
- Maroon #8C1D2F already passes in light, so it is used exactly; dark lightens it to #DB676F.
- Gold #E8B923 is too light for text on the light page, so light darkens it to #836600; dark uses it exactly.
- The app applies a club's values by overriding those four tokens under each `data-theme`, the same way this preview does.
