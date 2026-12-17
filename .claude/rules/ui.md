---
paths:
  - "src/**/*.tsx"
  - "src/**/*.css"
  - "src/ui/**"
---

# Interface rules

Full rules: docs/design/principles.md. Look and tokens: docs/design/system/README.md and its brand/ sections.

- Start from the role's top three to five tasks; everything else is one level down.
- One primary action per screen. Destructive actions are separated and confirmed in a dialog that names the thing.
- Long forms are short steps with a progress indicator and a check-your-answers page.
- Use the glossary's words and plain language. Buttons start with a verb: "Renew membership", not "Submit".
- Every screen has an empty, loading, error and success state.
- Colors, type, spacing, radius and sizes come only from docs/design/system/tokens.json. Never hard-code a color, size or font.
- Text 4.5:1 on its ground, controls and focus rings 3:1, in light and dark themes. Never remove the focus-ring outline.
- Targets at least control-height (44px). Sizes in rem so the browser's text size scales everything.
- A status always shows an icon and a word, never color alone.
- Clubs may override only brand, brand-strong, brand-soft, on-brand, header and on-header. Status colors, surfaces, ink and focus-ring are fixed.
- Build controls on React Aria Components. Icons from lucide-react; icon-only buttons need an aria-label.
- No decorative animation; honor prefers-reduced-motion.
- Member screens work fully on a phone; officer screens are designed for desktop and still work on a tablet.
