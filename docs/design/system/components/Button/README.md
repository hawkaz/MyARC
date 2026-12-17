# Button

Buttons start an action; use a link instead when the result is going somewhere else.

**Build on:** `Button` from react-aria-components, styled with `ma-btn` plus one variant class.

**The consumer provides:** the label (a verb plus the thing: "Record payment"), the variant, an optional leading icon, and `onPress`.

| Variant | Class | Use |
| --- | --- | --- |
| Primary | `ma-btn ma-btn-primary` | The one action the page is for. At most one per view. |
| Secondary | `ma-btn` | Every other action. |
| Quiet | `ma-btn ma-btn-quiet` | Low-stakes actions in toolbars and cards ("Edit"). |
| Danger | `ma-btn ma-btn-danger` | The confirm button inside a delete dialog only, never on the page itself. |

- The default height is `control-height` (44px). Add `ma-btn-compact` (`control-height-compact`) only inside dense tables and toolbars.
- Keyboard focus shows the 3px `focus-ring` outline. Never remove it.
- Don't disable a button to signal missing input. Let it run and show what is missing. When it truly can't run, set `aria-disabled="true"`, keep it focusable, and explain why next to it.
- An icon-only button needs an `aria-label` and a tooltip, and is allowed only for close, menu and search.
