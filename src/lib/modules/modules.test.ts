import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { and, eq } from "drizzle-orm";
import { Package } from "lucide-react";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditEntry, club, person, role, rolePermission, setting, withClub, type ClubTransaction } from "@/db";
import { migrate } from "@/db/migrate";
import { hasMessage } from "@/i18n/keys";
import messages from "../../../messages/en-US.json";
import { writeSetting } from "@/lib/settings";
import { can, grantRole, isPermission, seedDefaultRoles, type Permission } from "@/lib/permissions";
import {
  builtinModules,
  defineModule,
  isModuleOn,
  menuFor,
  ModuleError,
  moduleStates,
  notificationEnabled,
  registerModule,
  saveModuleSwitches,
  setModuleEnabled,
} from ".";

const clubA = randomUUID();
const clubB = randomUUID();
const actor = "system";
// Sample people: an administrator and a member.
const admin = randomUUID();
const member = randomUUID();
const inventoryView = "inventory.view" as Permission;
let removeInventory: () => void;

const inA = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubA, fn);
const roleId = (tx: ClubTransaction, key: string) =>
  tx.select({ id: role.id }).from(role).where(eq(role.key, key)).then((rows) => rows[0]!.id);

// What each person sees of the Inventory module.
async function inventoryFor(personId: string) {
  return inA(async (tx) => ({
    menu: (await menuFor(tx, personId)).map((item) => item.href).filter((href) => href.startsWith("/inventory")),
    canView: await can(tx, personId, inventoryView),
    notifies: await notificationEnabled(tx, "inventory.lowStock"),
  }));
}

beforeAll(async () => {
  await migrate();
  // A sample module that exists only for these tests.
  removeInventory = registerModule(
    defineModule({
      key: "inventory",
      permissions: ["inventory.view", "inventory.manage"],
      notifications: ["inventory.lowStock"],
      menu: [
        { href: "/inventory", label: "inventory.nav", icon: Package },
        { href: "/inventory/manage", label: "inventory.manage", permission: "inventory.manage" },
      ],
    }),
  );
  for (const id of [clubA, clubB]) {
    await withClub(id, async (tx) => {
      await tx.insert(club).values({ id, name: "Sample Club" });
      await seedDefaultRoles(tx, actor);
    });
  }
  await inA(async (tx) => {
    await tx.insert(person).values([
      { id: admin, clubId: clubA, name: "Alice N0CALL" },
      { id: member, clubId: clubA, name: "Bob N0CALL" },
    ]);
    // Both roles may view the inventory; only the administrator may manage it.
    const administrator = await roleId(tx, "administrator");
    const memberRole = await roleId(tx, "member");
    await tx.insert(rolePermission).values([
      { clubId: clubA, roleId: administrator, permission: "inventory.view" },
      { clubId: clubA, roleId: administrator, permission: "inventory.manage" },
      { clubId: clubA, roleId: memberRole, permission: "inventory.view" },
    ]);
    await grantRole(tx, actor, administrator, { person: admin });
    await grantRole(tx, actor, memberRole, { person: member });
  });
});

afterAll(async () => {
  removeInventory();
  // Clubs stay: their audit entries are append-only.
  for (const id of [clubA, clubB]) {
    await withClub(id, async (tx) => {
      await tx.delete(role).where(eq(role.clubId, id));
      await tx.delete(person).where(eq(person.clubId, id));
      await tx.delete(setting).where(eq(setting.clubId, id));
    });
  }
});

describe("module registry", () => {
  it("declares dashboard and admin as core modules and membership, finance and directory as switchable", () => {
    expect(builtinModules.map((m) => [m.key, Boolean("core" in m && m.core)])).toEqual([
      ["dashboard", true],
      ["admin", true],
      ["membership", false],
      ["finance", false],
      ["directory", false],
    ]);
  });

  it("gives every menu label and group a message, translated by the signed-in shell", () => {
    const shell = readFileSync("src/app/(signed-in)/SignedInShell.tsx", "utf8");
    const keys = builtinModules.flatMap((m) => ("menu" in m ? m.menu : []).flatMap((item) => [item.label, ...("group" in item ? [item.group] : [])]));
    for (const key of new Set(keys)) {
      expect(hasMessage(messages, `nav.${key}`), key).toBe(true);
      expect(shell, key).toContain(`tNav("${key}")`);
    }
  });

  it("names every switchable module on the admin page", () => {
    const page = readFileSync("src/app/(signed-in)/admin/page.tsx", "utf8");
    for (const m of builtinModules.filter((m) => !("core" in m && m.core))) {
      expect(hasMessage(messages, `admin.modules.${m.key}`), m.key).toBe(true);
      expect(page, m.key).toContain(`t("modules.${m.key}")`);
    }
  });

  it("rejects a module whose keys don't start with its own key", () => {
    expect(() => defineModule({ key: "radio", permissions: ["inventory.view"] })).toThrow(ModuleError);
    expect(() => defineModule({ key: "radio", permissions: [], notifications: ["net.started"] })).toThrow(ModuleError);
  });

  it("rejects registering a module key twice", () => {
    expect(() => registerModule({ key: "finance", permissions: [] })).toThrow(ModuleError);
  });

  it("counts a registered module's permissions as known only while it is registered", () => {
    expect(isPermission("inventory.view")).toBe(true);
    const remove = registerModule({ key: "antenna", permissions: ["antenna.view"] });
    expect(isPermission("antenna.view")).toBe(true);
    remove();
    expect(isPermission("antenna.view")).toBe(false);
  });
});

describe("switches", () => {
  it("has every module on by default", async () => {
    const states = await inA(moduleStates);
    expect(states.every(({ on }) => on)).toBe(true);
    expect(states.map(({ module }) => module.key)).toContain("inventory");
  });

  it("stores a change in club.modules with an audit entry carrying before and after", async () => {
    await inA((tx) => setModuleEnabled(tx, admin, "finance", false));
    await inA((tx) => setModuleEnabled(tx, admin, "finance", true));
    const entries = await inA((tx) =>
      tx
        .select()
        .from(auditEntry)
        .where(and(eq(auditEntry.action, "setting.update"), eq(auditEntry.targetId, "club.modules")))
        .orderBy(auditEntry.seq),
    );
    expect(entries.map((e) => [e.actor, e.before, e.after])).toEqual([
      [admin, null, { value: { finance: false } }],
      [admin, { value: { finance: false } }, { value: { finance: true } }],
    ]);
  });

  it("writes nothing when a module is already in the asked state", async () => {
    const count = () => inA((tx) => tx.select().from(auditEntry).then((rows) => rows.length));
    const before = await count();
    await inA((tx) => setModuleEnabled(tx, admin, "finance", true));
    expect(await count()).toBe(before);
  });

  it("refuses to switch off a core module or an unknown one", async () => {
    await expect(inA((tx) => setModuleEnabled(tx, admin, "admin", false))).rejects.toThrow(ModuleError);
    await expect(inA((tx) => setModuleEnabled(tx, admin, "nonexistent", false))).rejects.toThrow(ModuleError);
    expect(await inA((tx) => isModuleOn(tx, "admin"))).toBe(true);
  });

  it("keeps a core module on even when the setting says off", async () => {
    await inA((tx) => writeSetting(tx, clubA, "club.modules", { admin: false }, actor));
    expect(await inA((tx) => isModuleOn(tx, "admin"))).toBe(true);
    expect(await inA((tx) => can(tx, admin, "admin.access"))).toBe(true);
    await inA((tx) => writeSetting(tx, clubA, "club.modules", { finance: true }, actor));
  });

  it("uses a module's default when the setting doesn't name it", async () => {
    const remove = registerModule({ key: "contest", defaultOn: false, permissions: [] });
    try {
      expect(await inA((tx) => isModuleOn(tx, "contest"))).toBe(false);
      await inA((tx) => setModuleEnabled(tx, actor, "contest", true));
      expect(await inA((tx) => isModuleOn(tx, "contest"))).toBe(true);
    } finally {
      remove();
    }
  });

  it("loses no change when two modules are switched at the same moment", async () => {
    await Promise.all([
      inA((tx) => setModuleEnabled(tx, actor, "membership", false)),
      inA((tx) => setModuleEnabled(tx, actor, "directory", false)),
    ]);
    expect(await inA((tx) => Promise.all([isModuleOn(tx, "membership"), isModuleOn(tx, "directory")]))).toEqual([false, false]);
    await inA((tx) => setModuleEnabled(tx, actor, "membership", true));
    await inA((tx) => setModuleEnabled(tx, actor, "directory", true));
  });

  it("is per club: switching a module off in one club leaves it on in another", async () => {
    await inA((tx) => setModuleEnabled(tx, actor, "directory", false));
    expect(await inA((tx) => isModuleOn(tx, "directory"))).toBe(false);
    expect(await withClub(clubB, (tx) => isModuleOn(tx, "directory"))).toBe(true);
    await inA((tx) => setModuleEnabled(tx, actor, "directory", true));
  });
});

describe("saving the admin page's switches", () => {
  const modulesAudit = () =>
    inA((tx) =>
      tx
        .select()
        .from(auditEntry)
        .where(and(eq(auditEntry.action, "setting.update"), eq(auditEntry.targetId, "club.modules")))
        .orderBy(auditEntry.seq),
    );

  it("refuses someone without admin.settings and changes nothing", async () => {
    const before = (await modulesAudit()).length;
    await expect(inA((tx) => saveModuleSwitches(tx, member, []))).rejects.toThrow(ModuleError);
    expect(await inA((tx) => isModuleOn(tx, "finance"))).toBe(true);
    expect((await modulesAudit()).length).toBe(before);
  });

  it("sets each switchable module from the ticked keys, ignores core and unknown keys, and audits with the person as actor", async () => {
    await inA((tx) => saveModuleSwitches(tx, admin, ["membership", "directory", "inventory", "admin", "nonexistent"]));
    expect(await inA((tx) => Promise.all(["finance", "membership", "admin"].map((key) => isModuleOn(tx, key))))).toEqual([false, true, true]);
    expect((await modulesAudit()).at(-1)?.actor).toBe(admin);
    await inA((tx) => saveModuleSwitches(tx, admin, ["membership", "directory", "inventory", "finance"]));
    expect(await inA((tx) => isModuleOn(tx, "finance"))).toBe(true);
  });
});

describe("menuFor", () => {
  it("puts items without a group first, then each group's items together, each in module order", async () => {
    const menu = await inA((tx) => menuFor(tx, admin));
    const groups = menu.map((item) => item.group ?? "");
    // Once a group starts, its items run unbroken and no ungrouped item follows.
    const firstGrouped = groups.findIndex((group) => group !== "");
    expect(groups.slice(firstGrouped).every((group) => group !== "")).toBe(true);
    expect(new Set(groups.slice(firstGrouped)).size).toBe(groups.slice(firstGrouped).filter((group, index, all) => group !== all[index - 1]).length);
    expect(menu.map((item) => item.href).indexOf("/membership/me")).toBeLessThan(firstGrouped);
    expect(menu.map((item) => item.href).indexOf("/")).toBe(0);
  });
});

describe("a switched-off module vanishes everywhere (P0-05)", () => {
  it("when Inventory is on, each person sees what their role allows", async () => {
    expect(await inventoryFor(admin)).toEqual({ menu: ["/inventory", "/inventory/manage"], canView: true, notifies: true });
    expect(await inventoryFor(member)).toEqual({ menu: ["/inventory"], canView: true, notifies: true });
  });

  it("when Inventory is off, its menu items, permissions and notifications are gone for every role", async () => {
    await inA((tx) => setModuleEnabled(tx, admin, "inventory", false));
    for (const personId of [admin, member]) {
      expect(await inventoryFor(personId)).toEqual({ menu: [], canView: false, notifies: false });
      expect(await inA((tx) => can(tx, personId, "inventory.manage" as Permission))).toBe(false);
    }
    // Other modules are untouched.
    expect(await inA((tx) => can(tx, admin, "finance.post"))).toBe(true);
  });

  it("turning Inventory back on restores it", async () => {
    await inA((tx) => setModuleEnabled(tx, admin, "inventory", true));
    expect(await inventoryFor(admin)).toEqual({ menu: ["/inventory", "/inventory/manage"], canView: true, notifies: true });
    expect(await inventoryFor(member)).toEqual({ menu: ["/inventory"], canView: true, notifies: true });
    expect(await inA((tx) => can(tx, admin, "inventory.manage" as Permission))).toBe(true);
  });

  it("rejects a notification type no module declares", async () => {
    await expect(inA((tx) => notificationEnabled(tx, "inventory.unknown"))).rejects.toThrow(TypeError);
  });
});
