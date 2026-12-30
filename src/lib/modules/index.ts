// Modules (P0-05): feature areas a club switches on or off. A switched-off module's menu
// items, permissions and notification types vanish for every role. Server code only.
import type { ClubTransaction } from "@/db";
import { can, type Permission } from "@/lib/permissions";
import { ModuleError, type ModuleMenuItem } from "./define.ts";
import { moduleOfNotification } from "./registry.ts";
import { isModuleOn, moduleStates, setModuleEnabled } from "./state.ts";

export { defineModule, definePermissions, ModuleError, type ModuleDefinition, type ModuleMenuItem } from "./define.ts";
export { builtinModules, listModules, moduleByKey, registerModule } from "./registry.ts";
export { isModuleOn, moduleStates, setModuleEnabled } from "./state.ts";

/**
 * The menu items the person may see: from modules that are on, and only those whose permission they have. Items without a
 * group come first, then each group's, each in module order, so a group's items stay together under one heading.
 */
export async function menuFor(tx: ClubTransaction, personId: string): Promise<ModuleMenuItem[]> {
  const items: ModuleMenuItem[] = [];
  for (const { module, on } of await moduleStates(tx)) {
    if (!on) continue;
    for (const item of module.menu ?? []) {
      if (!item.permission || (await can(tx, personId, item.permission as Permission))) items.push(item);
    }
  }
  const groups = [...new Set(items.map((item) => item.group).filter((group) => group !== undefined))];
  return [...items.filter((item) => !item.group), ...groups.flatMap((group) => items.filter((item) => item.group === group))];
}

/** False when the notification type's module is off; the notifications feature checks this before sending. */
export async function notificationEnabled(tx: ClubTransaction, type: string): Promise<boolean> {
  const definition = moduleOfNotification(type);
  if (!definition) throw new TypeError(`Unknown notification type: ${type}`);
  return isModuleOn(tx, definition.key);
}

/**
 * Saves the admin page's switches for the person: every switchable module is on exactly when its
 * key is in `on`; other keys are ignored. Needs admin.settings; each change is audited with the person as actor.
 */
export async function saveModuleSwitches(tx: ClubTransaction, personId: string, on: Iterable<string>): Promise<void> {
  if (!(await can(tx, personId, "admin.settings"))) throw new ModuleError("Changing modules needs the admin.settings permission");
  const ticked = new Set(on);
  for (const { module } of await moduleStates(tx)) {
    if (!module.core) await setModuleEnabled(tx, personId, module.key, ticked.has(module.key));
  }
}
