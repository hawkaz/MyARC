# Checkbox

A checkbox turns one independent option on or off; its label says what "on" means.

**Build on:** `Checkbox` from react-aria-components (a group of them in `CheckboxGroup`), styled with `ma-check`.

**The consumer provides:** the label, the checked state and its change handler.

- The whole label is clickable, and the row is at least `control-height` tall.
- The box is 24px with a 2px `line-strong` border, and turns `brand` with an `on-brand` check when it is on.
- Write labels as positive statements ("Show my callsign in the member directory"), never as double negatives.
- Use a switch only for settings that apply immediately; use checkboxes inside forms that are saved with a button.
