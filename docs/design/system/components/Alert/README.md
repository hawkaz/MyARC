# Alert

An alert is a message about the page or the whole account that stays until the situation changes.

**Build on:** a `div` with `role="status"` (info, success) or `role="alert"` (warning or danger that needs action now), styled with `ma-alert` plus one tone class.

**The consumer provides:** the tone, a short title, one or two sentences of body text, and an optional action link or button.

- The title says what happened; the body says what to do. "Your membership lapsed on Dec 31. Renew to keep voting rights and the member directory."
- Every alert has its icon and a full border in its tone. Don't use colored left-edge stripes.
- Use at most one alert per page area. For confirmations after an action, use a short status message near the action instead.
