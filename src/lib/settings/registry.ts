import { z } from "zod";
import { defineSetting } from "./define.ts";
import { DASHBOARD_LEVELS, ENTITY_TYPES, LOGO_TYPES, ROSTER_LEVELS, SELF_SERVICE_FIELDS, UPLOAD_FILE, US_STATES, type DashboardLevel, type DashboardTile, type RosterField, type RosterLevel, type SelfServiceField } from "./club-values.ts";

const timeZones = new Set(["UTC", ...Intl.supportedValuesOf("timeZone")]);
const rosterLevel = z.enum(ROSTER_LEVELS);
const dashboardLevel = z.enum(DASHBOARD_LEVELS);
const color = z.union([z.literal(""), z.string().regex(/^#[0-9a-f]{6}$/, "Must be a lowercase #rrggbb color")]);

/**
 * Every club setting (P0-04). Add a feature's settings here: a key (area.camelCaseName),
 * a zod schema, a default that passes it, and whether it is secret (encrypted at rest).
 */
export const settingRegistry = {
  /** The IANA time zone club dates and times are shown in; pass it to src/lib/format.ts. */
  "club.timeZone": defineSetting({
    schema: z.string().refine((zone) => timeZones.has(zone), "Must be an IANA time zone name"),
    default: "UTC",
    secret: false,
  }),
  /** The web address members use to reach MyARC, such as https://members.example.org (P0-07): an http or https origin. */
  "club.address": defineSetting({
    schema: z.url({ protocol: /^https?$/ }).refine((url) => URL.parse(url)?.origin === url.replace(/\/$/, ""), "Must be an origin, with no path or user"),
    default: "http://localhost:3000",
    secret: false,
  }),
  /** Who must sign in with a passkey or authenticator app (P0-07, docs/specs/strong-sign-in.md): role keys and position names. */
  "auth.strongSignIn": defineSetting({
    schema: z.object({ roles: z.array(z.string().min(1)), positions: z.array(z.string().trim().min(1)) }),
    default: { roles: ["administrator", "treasurer"], positions: ["Treasurer"] },
    secret: false,
  }),
  /** The club's state (P0-03), set by the installer; empty until then. */
  "club.state": defineSetting({ schema: z.union([z.literal(""), z.enum(US_STATES)]), default: "", secret: false }),
  /** The club's legal form, set by the installer; empty until then. */
  "club.entityType": defineSetting({ schema: z.union([z.literal(""), z.enum(ENTITY_TYPES)]), default: "", secret: false }),
  /** The month (1 to 12) the club's fiscal year starts on its first day; January by default. */
  "club.fiscalYearStart": defineSetting({ schema: z.number().int().min(1).max(12), default: 1, secret: false }),
  /** The club's primary and secondary colors for clubTheme (P0-06); empty uses the design system's. */
  "club.colors": defineSetting({ schema: z.object({ primary: color, secondary: color }), default: { primary: "", secondary: "" }, secret: false }),
  /** The club's logo (P0-06): the file's name on the uploads volume (src/lib/uploads), its type and alt text. */
  "club.logo": defineSetting({
    schema: z.union([
      z.null(),
      z.object({
        file: z.string().regex(UPLOAD_FILE),
        type: z.enum(LOGO_TYPES),
        alt: z.string().trim().min(1).max(200),
      }),
    ]),
    default: null,
    secret: false,
  }),
  /** The club's call sign (P0-06), uppercase; empty until an administrator sets it. */
  "club.callSign": defineSetting({ schema: z.union([z.literal(""), z.string().regex(/^[A-Z0-9/]{3,12}$/)]), default: "", secret: false }),
  /** The folder uploaded files are kept in (P0-06): the uploads volume. Not edited in the admin area. */
  "uploads.path": defineSetting({ schema: z.string().startsWith("/"), default: "/var/lib/myarc/uploads", secret: false }),
  /** Which modules are on (P0-05): module key to on or off. A module not named here uses its default; core modules are always on. */
  "club.modules": defineSetting({ schema: z.record(z.string(), z.boolean()), default: {}, secret: false }),
  /**
   * Payment processor credentials (P1-07, docs/specs/payments-core.md): provider name to the keys
   * its adapter needs, such as a webhook signing secret. Encrypted at rest.
   */
  "payments.credentials": defineSetting({
    schema: z.record(z.string().regex(/^[a-z][a-z0-9_]{0,31}$/), z.record(z.string().max(100), z.string().max(4096))),
    default: {},
    secret: true,
  }),
  /** How to pay the club by Zelle, cash or check, shown to applicants (P1-08, docs/specs/application-checkout.md); empty until the treasurer writes it. */
  "payments.manualInstructions": defineSetting({ schema: z.string().max(2000), default: "", secret: false }),
  /** Positions told about payments (P1-10, docs/specs/payment-notifications.md), by name as auth.strongSignIn names them. */
  "payments.noticePositions": defineSetting({
    schema: z.array(z.string().trim().min(1).max(100)).max(50),
    default: ["Treasurer"],
    secret: false,
  }),
  /** Days before expiry to remind a member to renew (P1-11, docs/specs/renewals.md), largest first, without repeats. */
  "renewals.reminderDays": defineSetting({
    schema: z
      .array(z.number().int().min(1).max(365))
      .min(1)
      .max(6)
      .refine((days) => days.every((day, i) => i === 0 || day < days[i - 1]!), "Largest first, without repeats"),
    default: [30, 14, 3],
    secret: false,
  }),
  /** Days after expiry a term stays in grace before it lapses. */
  "renewals.graceDays": defineSetting({ schema: z.number().int().min(0).max(365), default: 30, secret: false }),
  /** The club's own text in the lapse notice; empty until the membership manager writes it. */
  "renewals.lapseNotice": defineSetting({ schema: z.string().max(2000), default: "", secret: false }),
  /** Whether the club accepts members under 13, with a parent or guardian's consent (P1-20, docs/specs/youth-consent.md); off by default. */
  "membership.youth": defineSetting({ schema: z.boolean(), default: false, secret: false }),
  /** Which transport delivers the club's email (P0-13); `none` until an administrator sets one up. */
  "email.transport": defineSetting({ schema: z.enum(["none", "smtp", "brevo"]), default: "none", secret: false }),
  /** The sender of the club's system email. */
  "email.from": defineSetting({
    schema: z.object({ name: z.string().max(200), address: z.union([z.literal(""), z.email()]) }),
    default: { name: "", address: "" },
    secret: false,
  }),
  /** The SMTP relay. `secure`: TLS from the start (port 465); otherwise STARTTLS. An empty username sends without authentication. */
  "email.smtp": defineSetting({
    schema: z.object({
      host: z.string(),
      port: z.number().int().min(1).max(65535),
      secure: z.boolean(),
      username: z.string(),
    }),
    default: { host: "", port: 587, secure: false, username: "" },
    secret: false,
  }),
  "email.smtpPassword": defineSetting({ schema: z.string(), default: "", secret: true }),
  "email.brevoApiKey": defineSetting({ schema: z.string(), default: "", secret: true }),
  /** When the worker writes a backup (P0-14): five cron fields in the club's time zone. Daily at 03:00. */
  "backup.schedule": defineSetting({
    schema: z
      .string()
      .trim()
      .regex(/^[\d*/,-]+(\s+[\d*/,-]+){2}(\s+[\dA-Za-z*/,-]+){2}$/, "Must be a cron expression with five fields"),
    default: "0 3 * * *",
    secret: false,
  }),
  /** How many backups to keep; older ones are removed after each new backup. */
  "backup.keep": defineSetting({ schema: z.number().int().min(1).max(365), default: 14, secret: false }),
  /** Optional upload of each backup to S3-compatible storage; off by default. An empty endpoint means Amazon S3. */
  "backup.storage": defineSetting({
    schema: z.object({
      enabled: z.boolean(),
      endpoint: z.union([
        z.literal(""),
        z.url({ protocol: /^https?$/ }).refine((url) => !URL.parse(url)?.username && !URL.parse(url)?.password, "Must not hold a username or password"),
      ]),
      region: z.string().trim().max(100),
      bucket: z.string().trim().max(255),
      accessKeyId: z.string().trim().max(255),
    }),
    default: { enabled: false, endpoint: "", region: "", bucket: "", accessKeyId: "" },
    secret: false,
  }),
  /** Where the worker downloads the FCC's weekly amateur license file (P1-15, docs/specs/fcc-license-data.md). */
  "fcc.licenseDataAddress": defineSetting({
    schema: z.url({ protocol: /^https?$/ }),
    default: "https://data.fcc.gov/download/pub/uls/complete/l_amat.zip",
    secret: false,
  }),
  /** Who sees each roster field (P1-17, docs/specs/roster.md): public, members or board. Nothing is public until the club chooses. */
  "roster.visibility": defineSetting<Record<RosterField, RosterLevel>>({
    schema: z.strictObject({
      name: rosterLevel,
      callSign: rosterLevel,
      licenseClass: rosterLevel,
      membershipType: rosterLevel,
      email: rosterLevel,
      phone: rosterLevel,
      address: rosterLevel,
    } satisfies Record<RosterField, typeof rosterLevel>),
    default: { name: "members", callSign: "members", licenseClass: "members", membershipType: "members", email: "members", phone: "board", address: "board" },
    secret: false,
  }),
  /** Who sees each membership dashboard tile (P1-22, docs/specs/membership-dashboard.md): members or the board only. */
  "dashboard.tiles": defineSetting<Record<DashboardTile, DashboardLevel>>({
    schema: z.strictObject({
      members: dashboardLevel,
      movement: dashboardLevel,
      history: dashboardLevel,
      officers: dashboardLevel,
      arrl: dashboardLevel,
    } satisfies Record<DashboardTile, typeof dashboardLevel>),
    default: { members: "members", movement: "board", history: "board", officers: "members", arrl: "board" },
    secret: false,
  }),
  /** Which details a member changes wait for the membership manager (P1-13, docs/specs/my-membership.md). */
  "membership.reviewedFields": defineSetting<SelfServiceField[]>({
    schema: z.array(z.enum(SELF_SERVICE_FIELDS)).refine((fields) => new Set(fields).size === fields.length, "Each detail at most once"),
    default: ["name", "callSign"],
    secret: false,
  }),
  "backup.storageSecretKey": defineSetting({ schema: z.string(), default: "", secret: true }),
};
