// Which modules are on in the transaction's club (P0-05). Kept apart from index.ts so
// src/lib/permissions can import it without importing the menus, which call can().
import { sql } from "drizzle-orm";
import type { ClubTransaction } from "../../db/index.ts";
import { readSetting, writeSetting } from "../settings/index.ts";
import { ModuleError, type ModuleDefinition } from "./define.ts";
import { listModules, moduleByKey } from "./registry.ts";

async function currentClub(tx: ClubTransaction): Promise<string> {
  const { rows } = await tx.execute<{ club_id: string | null }>(
    sql`select nullif(current_setting('app.club_id', true), '') as club_id`,
  );
  const clubId = rows[0]?.club_id;
  if (!clubId) throw new Error("Modules must be read inside withClub");
  return clubId;
}

function isOn(definition: ModuleDefinition, switches: Record<string, boolean>): boolean {
  if (definition.core) return true;
  return switches[definition.key] ?? definition.defaultOn ?? true;
}

/** Every module with whether it is on in the transaction's club. */
export async function moduleStates(tx: ClubTransaction): Promise<{ module: ModuleDefinition; on: boolean }[]> {
  const switches = await readSetting(tx, await currentClub(tx), "club.modules");
  return listModules().map((module) => ({ module, on: isOn(module, switches) }));
}

/** True when the module is on in the transaction's club. */
export async function isModuleOn(tx: ClubTransaction, key: string): Promise<boolean> {
  const definition = moduleByKey(key);
  if (!definition) throw new ModuleError(`There is no module named ${key}`);
  if (definition.core) return true;
  return isOn(definition, await readSetting(tx, await currentClub(tx), "club.modules"));
}

/** Switches a module on or off for the transaction's club; the setting change is audited. */
export async function setModuleEnabled(tx: ClubTransaction, actor: string, key: string, on: boolean): Promise<void> {
  const definition = moduleByKey(key);
  if (!definition) throw new ModuleError(`There is no module named ${key}`);
  if (definition.core) throw new ModuleError(`Module ${key} is a core module and can't be switched off`);
  const clubId = await currentClub(tx);
  // The lock writeSetting takes, taken before the read so two changes at once can't undo each other.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('myarc:setting'), hashtext(${clubId + ":club.modules"}))`);
  const switches = await readSetting(tx, clubId, "club.modules");
  if (switches[key] === on) return;
  await writeSetting(tx, clubId, "club.modules", { ...switches, [key]: on }, actor);
}
