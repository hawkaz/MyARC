# AppShell

The app shell is the frame around every signed-in page: top bar, sidebar navigation, main content and footer.

**Build on:** plain landmarks (`header`, `nav`, `main`, `footer`) styled with `ma-shell`; the account menu is `MenuTrigger` and `Menu` from react-aria-components, and the mobile drawer is `Modal` with `Dialog`.

**The consumer provides:** the club's name and logo (or nothing, for the MyARC default), the navigation items the member's role allows, the current page, and the signed-in member's callsign.

- The top bar is `topbar-height` on `header` with `on-header` text. Without a club logo, it shows the MyARC mark beside the club name.
- The sidebar is `sidebar-width` on `surface-raised`; the current page uses `brand-soft`, `brand` text and `aria-current="page"`.
- The footer carries the "Powered by MyARC" badge (`powered-by-myarc.svg`, or the reversed file in the dark theme).
- Below 1024px the sidebar becomes a drawer behind a menu button. See Layout for breakpoints and page anatomy.
