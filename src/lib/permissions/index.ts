// Roles and permissions (P0-08): who may do what. Every function runs inside the caller's
// withClub transaction, so a grant and its audit entry commit or roll back together.
// Each query also filters on the club; row-level security is the second guard (ADR 0002).
import { and, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import { person, position, role, roleGrant, rolePermission, type ClubTransaction } from "../../db/index.ts";
import { recordAudit } from "../audit/index.ts";
import { heldPositions } from "../positions/held.ts";
import { moduleOfPermission } from "../modules/registry.ts";
import { isModuleOn } from "../modules/state.ts";
import { isPermission, type Permission } from "./catalog.ts";
import defaultRoles from "./default-roles.json" with { type: "json" };

export { definePermissions, isPermission, permissionCatalog, type Permission } from "./catalog.ts";

/** A role or person is not in the transaction's club, or the subject is malformed. */
export class RoleGrantError extends Error {
  override name = "RoleGrantError";
}

/** Who a role is granted to: exactly one person, position or committee. */
export type Subject = { person: string } | { position: string } | { committee: string };

/** The positions and committees a person holds today, from one source. */
export type Holdings = { positions?: string[]; committees?: string[] };
export type SubjectSource = (tx: ClubTransaction, personId: string) => Promise<Holdings>;

const sources = new Set<SubjectSource>();

/**
 * Adds a source of positions or committees a person holds; `can` asks every source.
 * The positions and committees modules register theirs. Returns a function that removes it.
 */
export function registerSubjectSource(source: SubjectSource): () => void {
  sources.add(source);
  return () => sources.delete(source);
}

// Positions a person holds count everywhere `can` runs (#15).
registerSubjectSource(heldPositions);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The club withClub set. Queries filter on it too; row-level security is the second guard.
async function currentClub(tx: ClubTransaction): Promise<string> {
  const { rows } = await tx.execute<{ club_id: string | null }>(
    sql`select nullif(current_setting('app.club_id', true), '') as club_id`,
  );
  const clubId = rows[0]?.club_id;
  if (!clubId) throw new Error("Roles and permissions must run inside withClub");
  return clubId;
}

type SubjectColumns = { personId: string | null; positionId: string | null; committeeId: string | null };

function subject(value: Subject): { type: "person" | "position" | "committee"; id: string; columns: SubjectColumns } {
  const entries = Object.entries(value);
  const [type, id] = entries[0] ?? [];
  if (entries.length !== 1 || typeof id !== "string" || !UUID.test(id)) {
    throw new RoleGrantError("A grant needs exactly one subject, identified by a UUID");
  }
  const columns: SubjectColumns = { personId: null, positionId: null, committeeId: null };
  if (type === "person") return { type, id, columns: { ...columns, personId: id } };
  if (type === "position") return { type, id, columns: { ...columns, positionId: id } };
  if (type === "committee") return { type, id, columns: { ...columns, committeeId: id } };
  throw new RoleGrantError("A grant's subject is a person, a position or a committee");
}

function matchSubject({ type, id }: ReturnType<typeof subject>): SQL {
  if (type === "person") return eq(roleGrant.personId, id);
  if (type === "position") return eq(roleGrant.positionId, id);
  return eq(roleGrant.committeeId, id);
}

/** Grants a role to a person, position or committee; a repeat grant changes nothing. */
export async function grantRole(tx: ClubTransaction, actor: string, roleId: string, to: Subject): Promise<void> {
  const target = subject(to);
  if (!UUID.test(roleId)) throw new RoleGrantError("The role is not in this club");
  const clubId = await currentClub(tx);
  const [found] = await tx.select({ id: role.id }).from(role).where(and(eq(role.clubId, clubId), eq(role.id, roleId)));
  if (!found) throw new RoleGrantError("The role is not in this club");
  if (target.type === "person") {
    const [who] = await tx
      .select({ id: person.id })
      .from(person)
      .where(and(eq(person.clubId, clubId), eq(person.id, target.id)));
    if (!who) throw new RoleGrantError("The person is not in this club");
  }
  if (target.type === "position") {
    const [found] = await tx
      .select({ id: position.id })
      .from(position)
      .where(and(eq(position.clubId, clubId), eq(position.id, target.id)));
    if (!found) throw new RoleGrantError("The position is not in this club");
  }
  const inserted = await tx
    .insert(roleGrant)
    .values({ clubId, roleId, ...target.columns })
    .onConflictDoNothing()
    .returning({ id: roleGrant.id });
  if (inserted.length === 0) return;
  await recordAudit(tx, { actor, action: "role.grant", targetType: "role", targetId: roleId, after: target.columns });
}

/** Removes a role from a person, position or committee; revoking a missing grant changes nothing. */
export async function revokeRole(tx: ClubTransaction, actor: string, roleId: string, from: Subject): Promise<void> {
  const target = subject(from);
  if (!UUID.test(roleId)) return;
  const clubId = await currentClub(tx);
  const removed = await tx
    .delete(roleGrant)
    .where(and(eq(roleGrant.clubId, clubId), eq(roleGrant.roleId, roleId), matchSubject(target)))
    .returning({ id: roleGrant.id });
  if (removed.length === 0) return;
  await recordAudit(tx, { actor, action: "role.revoke", targetType: "role", targetId: roleId, before: target.columns });
}

// Grants that reach the person: to them, to a position they hold or a committee they belong to.
async function subjectsOf(tx: ClubTransaction, personId: string): Promise<SQL[]> {
  const positions: string[] = [];
  const committees: string[] = [];
  for (const source of sources) {
    const held = await source(tx, personId);
    positions.push(...(held.positions ?? []));
    committees.push(...(held.committees ?? []));
  }
  const subjects = [eq(roleGrant.personId, personId)];
  if (positions.length > 0) subjects.push(inArray(roleGrant.positionId, positions));
  if (committees.length > 0) subjects.push(inArray(roleGrant.committeeId, committees));
  return subjects;
}

/** The keys of every role that reaches the person today, as `can` counts them, whether or not their modules are on. */
export async function rolesOf(tx: ClubTransaction, personId: string): Promise<string[]> {
  if (!UUID.test(personId)) return [];
  const clubId = await currentClub(tx);
  const rows = await tx
    .selectDistinct({ key: role.key })
    .from(roleGrant)
    .innerJoin(role, and(eq(role.clubId, roleGrant.clubId), eq(role.id, roleGrant.roleId)))
    .where(and(eq(roleGrant.clubId, clubId), or(...(await subjectsOf(tx, personId)))));
  return rows.map((row) => row.key);
}

/**
 * True when any role with this permission is granted to the person, a position they hold or a
 * committee they belong to, and the module that declares the permission is on (P0-05).
 */
export async function can(tx: ClubTransaction, personId: string, permission: Permission): Promise<boolean> {
  if (!isPermission(permission)) throw new TypeError(`Unknown permission: ${String(permission)}`);
  if (!UUID.test(personId)) return false;
  if (!(await isModuleOn(tx, moduleOfPermission(permission)!.key))) return false;
  const clubId = await currentClub(tx);
  const subjects = await subjectsOf(tx, personId);
  const [match] = await tx
    .select({ roleId: roleGrant.roleId })
    .from(roleGrant)
    .innerJoin(rolePermission, and(eq(rolePermission.clubId, roleGrant.clubId), eq(rolePermission.roleId, roleGrant.roleId)))
    .where(and(eq(roleGrant.clubId, clubId), eq(rolePermission.permission, permission), or(...subjects)))
    .limit(1);
  return match !== undefined;
}

/** The default roles and their permissions, as data. */
export const defaultRolePermissions: Readonly<Record<string, readonly string[]>> = defaultRoles;

/** Creates the default roles for the transaction's club; roles that already exist are left as they are. */
export async function seedDefaultRoles(tx: ClubTransaction, actor: string): Promise<void> {
  const clubId = await currentClub(tx);
  for (const [key, permissions] of Object.entries(defaultRolePermissions)) {
    const unknown = permissions.filter((p) => !isPermission(p));
    if (unknown.length > 0) throw new TypeError(`Default role ${key} has unknown permissions: ${unknown.join(", ")}`);
    const [created] = await tx.insert(role).values({ clubId, key }).onConflictDoNothing().returning({ id: role.id });
    if (!created) continue;
    await tx.insert(rolePermission).values(permissions.map((permission) => ({ clubId, roleId: created.id, permission })));
    await recordAudit(tx, { actor, action: "role.create", targetType: "role", targetId: created.id, after: { key, permissions } });
  }
}
