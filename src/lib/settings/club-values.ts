/** The 50 states and the District of Columbia, as USPS two-letter codes. */
export const US_STATES = [
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS",
  "KY", "LA", "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC",
  "ND", "OH", "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY",
] as const;

/** A club's legal form; 501(c) status is a separate tax status. */
export const ENTITY_TYPES = ["unincorporatedAssociation", "nonprofitCorporation"] as const;

/** Logo types the installer and branding accept. SVG is left out, since it can carry scripts. */
export const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export const LOGO_MAX_BYTES = 256 * 1024;

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/** The names src/lib/uploads gives files: <club id>/<kind>-<uuid>.<ext>. */
export const UPLOAD_FILE = new RegExp(`^(${UUID})/[a-z]+-${UUID}\\.(png|jpg|webp)$`);

/** The roster's fields, in the order the roster shows them (docs/specs/roster.md). */
export const ROSTER_FIELDS = ["name", "callSign", "licenseClass", "membershipType", "email", "phone", "address"] as const;
export type RosterField = (typeof ROSTER_FIELDS)[number];
/** Who may see a roster field, from widest to narrowest. */
export const ROSTER_LEVELS = ["public", "members", "board"] as const;
export type RosterLevel = (typeof ROSTER_LEVELS)[number];

/** The membership dashboard's tiles, in the order the dashboard shows them (docs/specs/membership-dashboard.md). */
export const DASHBOARD_TILES = ["members", "movement", "history", "officers", "arrl"] as const;
export type DashboardTile = (typeof DASHBOARD_TILES)[number];
/** Who sees a dashboard tile: members (and the board) or the board only. */
export const DASHBOARD_LEVELS = ["members", "board"] as const;
export type DashboardLevel = (typeof DASHBOARD_LEVELS)[number];

/** The details a member changes themselves (docs/specs/my-membership.md), in the order the forms show them. */
export const SELF_SERVICE_FIELDS = ["name", "phone", "address", "callSign"] as const;
export type SelfServiceField = (typeof SELF_SERVICE_FIELDS)[number];
