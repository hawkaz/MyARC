import { BellRing, CalendarClock, ClipboardList, FileUp, Inbox, CreditCard, HandCoins, ReceiptText, DatabaseBackup, Download, History, House, IdCard, Info, KeyRound, ListChecks, Mail, Palette, Settings, ShieldCheck, ShieldUser, UsersRound, Contact, Eye, EyeOff, LayoutDashboard, Baby, BadgeCheck, UserPen } from "lucide-react";
import { defineModule, definePermissions, ModuleError, type ModuleDefinition } from "./define.ts";

/**
 * Every module (P0-05): a feature area a club can switch on or off. Add a module here with
 * its menu items, permissions and notification types; describe each permission in
 * messages/en-US.json under permissions.<key>, and give each menu label and group a message
 * under nav.<label>, listed in src/app/(signed-in)/SignedInShell.tsx.
 */
export const builtinModules = [
  defineModule({
    key: "dashboard",
    core: true,
    permissions: [],
    // Everyone who signs in manages their own passkeys.
    menu: [
      { href: "/", label: "dashboard", icon: House },
      { href: "/account/passkeys", label: "passkeys", icon: KeyRound },
      { href: "/account/security", label: "security", icon: ShieldCheck },
    ],
  }),
  defineModule({
    key: "admin",
    core: true,
    permissions: definePermissions("admin", ["access", "settings", "roles", "positions", "export"]),
    // Admin pages (backup storage, email, branding, strong sign-in) add their items here, in the officers group.
    // Officer history is club information, so every signed-in person sees it, outside the officers group.
    menu: [
      { href: "/officers/history", label: "officerHistory", icon: History },
      { href: "/admin", label: "admin", icon: Settings, group: "officers", permission: "admin.access" },
      { href: "/admin/positions", label: "positions", icon: UsersRound, group: "officers", permission: "admin.access" },
      { href: "/admin/email", label: "email", icon: Mail, group: "officers", permission: "admin.settings" },
      { href: "/admin/branding", label: "branding", icon: Palette, group: "officers", permission: "admin.access" },
      { href: "/admin/strong-sign-in", label: "strongSignIn", icon: ShieldUser, group: "officers", permission: "admin.settings" },
      { href: "/admin/backups", label: "backups", icon: DatabaseBackup, group: "officers", permission: "admin.settings" },
      { href: "/admin/export", label: "export", icon: Download, group: "officers", permission: "admin.export" },
      { href: "/admin/jobs", label: "jobs", icon: ListChecks, group: "officers", permission: "admin.access" },
      { href: "/admin/about", label: "about", icon: Info, group: "officers", permission: "admin.access" },
    ],
  }),
  defineModule({
    key: "membership",
    permissions: definePermissions("membership", ["view", "manage", "approve"]),
    menu: [
      // Every signed-in person sees their own membership (docs/specs/my-membership.md).
      { href: "/membership/me", label: "myMembership", icon: BadgeCheck },
      { href: "/admin/membership/types", label: "membershipTypes", icon: IdCard, group: "officers", permission: "membership.manage" },
      { href: "/admin/membership/renewals", label: "renewals", icon: CalendarClock, group: "officers", permission: "membership.manage" },
      { href: "/admin/membership/youth", label: "youthMembership", icon: Baby, group: "officers", permission: "membership.manage" },
      { href: "/admin/application-fields", label: "applicationFields", icon: ClipboardList, group: "officers", permission: "membership.manage" },
      { href: "/membership/approvals", label: "approvals", icon: Inbox, group: "officers", permission: "membership.approve" },
      { href: "/membership/changes", label: "memberChanges", icon: UserPen, group: "officers", permission: "membership.manage" },
      { href: "/membership/import", label: "memberImport", icon: FileUp, group: "officers", permission: "membership.manage" },
      { href: "/admin/roster", label: "rosterVisibility", icon: Eye, group: "officers", permission: "membership.manage" },
      { href: "/admin/dashboard", label: "dashboardTiles", icon: LayoutDashboard, group: "officers", permission: "membership.manage" },
    ],
  }),
  defineModule({
    key: "finance",
    permissions: definePermissions("finance", ["view", "post"]),
    menu: [
      { href: "/finance/payments", label: "paymentList", icon: ReceiptText, group: "officers", permission: "finance.view" },
      { href: "/admin/payments", label: "payments", icon: CreditCard, group: "officers", permission: "finance.post" },
      { href: "/finance/payments/record", label: "recordPayment", icon: HandCoins, group: "officers", permission: "finance.post" },
      // Every signed-in person chooses how they hear about payments, so the choice is ready when they take a position.
      { href: "/account/payment-emails", label: "paymentEmails", icon: BellRing },
    ],
  }),
  defineModule({
    key: "directory",
    permissions: definePermissions("directory", ["view", "viewAll"]),
    // The roster page (docs/specs/roster.md) also answers signed out, with the public fields.
    menu: [
      { href: "/roster", label: "roster", icon: Contact, permission: "directory.view" },
      // Every signed-in person chooses what other members see about them.
      { href: "/account/roster", label: "rosterPrivacy", icon: EyeOff },
    ],
  }),
] as const;

const added = new Map<string, ModuleDefinition>();

/** Adds a module at run time, for tests and plug-ins; returns a function that removes it. */
export function registerModule(definition: ModuleDefinition): () => void {
  if (moduleByKey(definition.key)) throw new ModuleError(`Module ${definition.key} is already registered`);
  defineModule(definition);
  added.set(definition.key, definition);
  return () => added.delete(definition.key);
}

/** The built-in modules, then any registered ones. */
export function listModules(): readonly ModuleDefinition[] {
  return [...builtinModules, ...added.values()];
}

export function moduleByKey(key: string): ModuleDefinition | undefined {
  return listModules().find((definition) => definition.key === key);
}

/** The module that declares this permission, or undefined. */
export function moduleOfPermission(permission: string): ModuleDefinition | undefined {
  return listModules().find((definition) => definition.permissions.includes(permission));
}

/** The module that declares this notification type, or undefined. */
export function moduleOfNotification(type: string): ModuleDefinition | undefined {
  return listModules().find((definition) => definition.notifications?.includes(type));
}
