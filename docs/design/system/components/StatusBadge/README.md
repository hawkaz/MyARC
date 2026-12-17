# StatusBadge

A status badge shows the state of a membership, payment or event in one or two words with an icon.

**Build on:** a plain `span` (React Aria has no badge); styled with `ma-badge` plus one tone class.

**The consumer provides:** the tone and the word. The icon is fixed by the tone.

| Tone | Class | Icon | Words used |
| --- | --- | --- | --- |
| Success | `ma-badge-success` | check-circle | Active, Paid, Approved |
| Warning | `ma-badge-warning` | clock | Grace period, Due soon |
| Danger | `ma-badge-danger` | x-circle | Lapsed, Declined, Refunded |
| Info | `ma-badge-info` | info | Pending, Draft |
| Brand | `ma-badge-brand` | none | Officer, Life member |
| Neutral | `ma-badge` | none | Guest, Archived |

- Never show a status by color alone: every status badge carries its word, and the status tones carry their icon.
- Keep the text to one or two words; put explanations in the row or card, not the badge.
