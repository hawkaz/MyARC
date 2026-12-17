# TextField

A text field collects one line of text with a visible label above it.

**Build on:** `TextField`, `Label`, `Input`, `Text slot="description"` and `FieldError` from react-aria-components, styled with `ma-field`, `ma-label`, `ma-input`, `ma-help` and `ma-error`.

**The consumer provides:** the label, the value and its change handler, optional help text, the validation message, and the input type (`email`, `tel` and so on) so phones show the right keyboard.

- Labels always sit above the field and stay visible. Never use a placeholder as the label.
- Help text goes under the label's field in `ma-help` and is tied to the input by `aria-describedby` (React Aria does this).
- Validate when the field loses focus or the form is submitted, not on every keystroke. An invalid field gets `aria-invalid="true"`, a 2px `danger` edge and a message with an icon that says how to fix it.
- Callsign fields add `ma-input-callsign` (mono, uppercase) and accept lowercase input.
- Fields are at most 28rem wide; size them to the expected answer.
