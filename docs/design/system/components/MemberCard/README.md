# MemberCard

A member card summarizes one member: name, callsign, status and the facts an officer checks most.

**Build on:** an `article` with a heading, styled with `ma-card`; actions are `Button` components.

**The consumer provides:** the member's name, callsign, membership status, license class, member-since date and renewal date, plus the actions the viewer's role allows.

- The name is the `title-3` heading; the callsign sits under it in `callsign`.
- The status badge sits top right. Facts are a definition list (`ma-facts`): labels in `ink-muted`, values in `ink`.
- Show only actions the viewer is allowed to take. A member viewing their own card sees "Renew membership"; an officer sees "Record payment" and "Edit".
- On phones, the member list shows one of these cards per row instead of the table.
