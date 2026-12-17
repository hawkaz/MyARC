# Design principles and UI process

_From the MyARC planning documents, December 2026._

The interface is judged by one test: a member who uses it twice a year can renew, RSVP or vote without help. The rules below go into `docs/design/principles.md` and, in short form, into `.claude/rules/ui.md` so every UI change follows them.

## Principles

1. **Start from top tasks.** Each role’s home page shows its three to five most common tasks first. Everything else is one level down.
2. **One primary action per screen.** Secondary actions are quieter, and destructive actions are separated and confirmed.
3. **One thing per page for forms.** Long processes such as applying, voting or filing an expense are split into short steps with a progress indicator and a check-your-answers page.
4. **Progressive disclosure.** Advanced options stay behind a clearly labelled “More options” until needed. Switched-off modules don’t appear at all.
5. **Use the members’ words.** Labels use the glossary and plain language: “Renew membership”, not “Extend term”. No jargon, no abbreviations without a full form.
6. **Recognition over recall.** Show choices, recent items and defaults instead of asking people to remember codes or paths.
7. **Built for older eyes and hands.** Large text that can be enlarged without breaking the layout, high contrast, large click targets, and no time limits that can’t be extended.
8. **Every state designed.** Each screen has an empty state that says what to do first, a loading state, a clear error with a fix, and a success message.
9. **Calm visual design.** A restrained palette from the club’s branding, generous spacing, no decorative animation, and motion reduced when the system asks.
10. **Mobile first for members, desktop for officers.** Member tasks work fully on a phone; treasurer and admin screens are designed for a larger screen and still work on a tablet.

## Process for each screen

1. Write the screen’s job in one sentence and list the tasks it serves, using the requirement IDs.
2. Set up the design system once as a Design System artifact in Claude: colors, type, spacing and components, matched to the React Aria component set.
3. Mock up the screen as a Design artifact and review it with the person who will use it. Change the mockup, not the code, until it is right.
4. Build it in Claude Code with the `frontend-design` plugin, telling it to follow `docs/design/principles.md` and to avoid bold, decorative defaults.
5. Have Claude open the running app in Chrome, take screenshots at phone and desktop widths, and compare them with the mockup.
6. Run the UX reviewer subagent and the accessibility checks; then use the design critique, accessibility review and UX copy skills on anything they flag.
7. Test with five real members per round, watching them try the top tasks without help. Fix what trips them up and test again.

## Writing in the interface

- Buttons say what happens: “Send renewal reminders”, not “Submit”.
- Errors say what went wrong and how to fix it, next to the field.
- Confirmations say what changed and what happens next.
- Dates, money and times use US formats and the club’s time zone.

## Design system

The product’s working name is MyARC, and the [MyARC design system](https://claude.ai/artifact/Stszt4Ju4xBS2LtgF51ceW) sets its default look: logo, color tokens for light and dark themes, type, spacing, components and page layout. It also sets the club branding rules: a club’s logo and colors replace the defaults, and the app adjusts a club’s color until every text pair reaches WCAG 2.2 AA contrast.

- Keep a copy of the system’s files in `docs/design/system/`, so Claude Code reads them from the repository.
- Point `.claude/rules/ui.md` at that folder: screens use its tokens and `ma-` component classes, never a hard-coded color, size or font.
- When the design system changes, refresh the copy before building anything that uses the change.
