// Prepares the database for the sign-in tests: the club the install serves, its address and a
// transport that delivers to the local mail capture server. Sample data only.
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq, sql } from "drizzle-orm";
import { club, person, position, role, session, setting, verification, withClub } from "../../src/db/index.ts";
import { migrate } from "../../src/db/migrate.ts";
import { createUserForPerson } from "../../src/lib/auth/index.ts";
import { installedClubId } from "../../src/lib/install/index.ts";
import { createApplicationField, createHouseholdRule, createMembershipType, listApplicationHouseholdMembers, listApplications, listMembershipTypes, retireMembershipType, type MembershipTypeInput } from "../../src/lib/membership/index.ts";
import { setModuleEnabled } from "../../src/lib/modules/index.ts";
import { grantRole, revokeRole, seedDefaultRoles } from "../../src/lib/permissions/index.ts";
import { createPosition, movePosition } from "../../src/lib/positions/index.ts";
import { getSetting, setSetting } from "../../src/lib/settings/index.ts";
import { saveUpload } from "../../src/lib/uploads/index.ts";
import { MAIL_SMTP_PORT } from "./mail-capture.ts";

export async function seedClub(address: string): Promise<string> {
  await migrate();
  let clubId = await installedClubId();
  if (!clubId) {
    clubId = randomUUID();
    await withClub(clubId, (tx) => tx.insert(club).values({ id: clubId!, name: "Sample Radio Club" }));
  }
  await withClub(clubId, (tx) => seedDefaultRoles(tx, "system"));
  await setSetting(clubId, "club.address", address);
  // Only the container can write to the uploads volume; the app and the tests share this folder.
  await setSetting(clubId, "uploads.path", join(tmpdir(), "myarc-e2e-uploads"));
  // Only once: the email settings test changes the SMTP port while other files seed in parallel.
  if ((await getSetting(clubId, "email.transport")) !== "smtp") await sendToMailCapture(clubId, MAIL_SMTP_PORT);
  return clubId;
}

/** Sends the club's email to the local mail capture server on the given SMTP port. */
export async function sendToMailCapture(clubId: string, port: number): Promise<void> {
  await setSetting(clubId, "email.transport", "smtp");
  await setSetting(clubId, "email.smtp", { host: "127.0.0.1", port, secure: false, username: "" });
  await setSetting(clubId, "email.smtpPassword", "");
  await setSetting(clubId, "email.from", { name: "Sample Radio Club", address: "club@example.org" });
}

/** Changes a member's email address, such as to one the mail capture server refuses. */
export async function setMemberEmail(clubId: string, email: string, newEmail: string): Promise<void> {
  await withClub(clubId, (tx) => tx.update(person).set({ email: newEmail }).where(and(eq(person.clubId, clubId), eq(person.email, email))));
}

/** A new person who can sign in, optionally granted one of the default roles; returns their email address. */
export async function addMember(clubId: string, roleKey?: string, name = "Sample Member"): Promise<string> {
  const email = `n0call-${randomUUID()}@example.org`;
  const [row] = await withClub(clubId, (tx) => tx.insert(person).values({ clubId, name, email }).returning());
  await createUserForPerson(clubId, row!.id);
  if (roleKey) {
    await withClub(clubId, async (tx) => {
      const [found] = await tx.select({ id: role.id }).from(role).where(and(eq(role.clubId, clubId), eq(role.key, roleKey)));
      await grantRole(tx, "system", found!.id, { person: row!.id });
    });
  }
  return email;
}

/** The person ID behind a member's email address. */
export async function personIdOf(clubId: string, email: string): Promise<string> {
  const [row] = await withClub(clubId, (tx) => tx.select({ id: person.id }).from(person).where(and(eq(person.clubId, clubId), eq(person.email, email))));
  return row!.id;
}

/** The position with this name, created (and granted the role) if the club doesn't have it yet; returns its ID. */
export async function ensurePosition(clubId: string, name: string, roleKey?: string): Promise<string> {
  // Tests run side by side: if another one created it first, read theirs.
  return createOrFindPosition(clubId, name, roleKey).catch(() => createOrFindPosition(clubId, name, roleKey));
}

function createOrFindPosition(clubId: string, name: string, roleKey?: string): Promise<string> {
  return withClub(clubId, async (tx) => {
    const [found] = await tx.select({ id: position.id }).from(position).where(and(eq(position.clubId, clubId), eq(position.name, name)));
    if (found) return found.id;
    const id = await createPosition(tx, "system", name);
    if (roleKey) {
      const [granted] = await tx.select({ id: role.id }).from(role).where(and(eq(role.clubId, clubId), eq(role.key, roleKey)));
      await grantRole(tx, "system", granted!.id, { position: id });
    }
    return id;
  });
}

/** Today as the database sees it (YYYY-MM-DD), as the positions screen and permissions use it. */
export async function dbToday(clubId: string): Promise<string> {
  const { rows } = await withClub(clubId, (tx) => tx.execute<{ today: string }>(sql`select current_date::text as today`));
  return rows[0]!.today;
}

/** Hands the position to the member from today, as the screen would. */
export async function givePosition(clubId: string, positionId: string, email: string): Promise<void> {
  const personId = await personIdOf(clubId, email);
  const today = await dbToday(clubId);
  await withClub(clubId, (tx) => movePosition(tx, "system", positionId, personId, today));
}

/** Makes the member's current sign-in code run out now. */
export async function expireCode(clubId: string, email: string): Promise<void> {
  await withClub(clubId, (tx) =>
    tx.update(verification).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(verification.identifier, `sign-in-otp-${email}`)),
  );
}

/** The club's name, as the page shows it. */
export async function clubNameOf(clubId: string): Promise<string> {
  const [row] = await withClub(clubId, (tx) => tx.select({ name: club.name }).from(club).where(eq(club.id, clubId)));
  return row!.name;
}

/** Gives the club a logo: a teal circle on a transparent ground, 64 by 24 pixels. */
export async function setClubLogo(clubId: string): Promise<void> {
  const file = await withClub(clubId, (tx) => saveUpload(tx, clubId, "logo", Buffer.from(SAMPLE_LOGO, "base64"), "image/png"));
  await setSetting(clubId, "club.logo", { file, type: "image/png", alt: "Sample Radio Club" });
}

/** Removes the club's logo: no row means no logo, as before the installer stored one. */
export async function clearClubLogo(clubId: string): Promise<void> {
  await withClub(clubId, (tx) => tx.delete(setting).where(and(eq(setting.clubId, clubId), eq(setting.key, "club.logo"))));
}

const SAMPLE_LOGO = "iVBORw0KGgoAAAANSUhEUgAAAEAAAAAYCAYAAABKtPtEAAAAcklEQVR4nO2SQQrAIAwEfUGf6MX/v6GSQyEIpVWThmZ3wKvuDJZCyBRHbWf0hk8R4acTvdGFN+JpQ6zIp4mwI58iAnQAC/kxguWd1tsYgAEYwEdePxQtyx/AAAwQG+B3QMsL8AEEaPkLaHkNrPgdcMLZ6VanUoPL2AaWAAAAAElFTkSuQmCC";

/**
 * Sample positions and terms for the officer history test, made once per club: Sample President
 * held by Alex Sample, then Sam Example from 2025; Sample Treasurer held by Jordan Sample.
 */
export async function seedOfficerHistory(clubId: string): Promise<void> {
  await withClub(clubId, async (tx) => {
    // Phone and desktop workers seed at the same time; the lock makes the second one find the first's rows.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('e2e-officer-history'))`);
    const [done] = await tx.select({ id: position.id }).from(position).where(and(eq(position.clubId, clubId), eq(position.name, "Sample President")));
    if (done) return;
    const people = await tx
      .insert(person)
      .values(["Alex Sample", "Sam Example", "Jordan Sample"].map((name) => ({ clubId, name, email: `n0call-${randomUUID()}@example.org` })))
      .returning({ id: person.id });
    const [alex, sam, jordan] = people.map((row) => row.id);
    const president = await createPosition(tx, "system", "Sample President");
    await movePosition(tx, "system", president, alex!, "2023-01-01");
    await movePosition(tx, "system", president, sam!, "2025-01-01");
    const treasurer = await createPosition(tx, "system", "Sample Treasurer");
    await movePosition(tx, "system", treasurer, jordan!, "2024-03-15");
  });
}

/** Puts the club's branding back as the other tests expect it: the given name, no call sign, colors or logo. */
export async function resetBranding(clubId: string, name: string): Promise<void> {
  await withClub(clubId, async (tx) => {
    await tx.update(club).set({ name }).where(eq(club.id, clubId));
    for (const key of ["club.callSign", "club.colors", "club.logo"]) {
      await tx.delete(setting).where(and(eq(setting.clubId, clubId), eq(setting.key, key)));
    }
  });
}

/** The sample logo's bytes, for uploading through a form. */
export const sampleLogo = (): Buffer => Buffer.from(SAMPLE_LOGO, "base64");

/** Marks the member's sessions strong, as a passkey sign-in would (docs/specs/strong-sign-in.md). */
export async function markSignInStrong(email: string): Promise<void> {
  const clubId = (await installedClubId())!;
  await withClub(clubId, async (tx) => {
    const [row] = await tx.select({ userId: person.userId }).from(person).where(and(eq(person.clubId, clubId), eq(person.email, email)));
    await tx.update(session).set({ strong: true }).where(and(eq(session.clubId, clubId), eq(session.userId, row!.userId!)));
  });
}

/** A membership type made through the audited functions, as the screen would; retired if asked. Returns its ID. */
export async function addMembershipType(
  clubId: string,
  input: Partial<MembershipTypeInput> & { name: string; retired?: boolean },
): Promise<string> {
  const { retired, ...given } = input;
  return withClub(clubId, async (tx) => {
    const id = await createMembershipType(tx, "system", {
      priceCents: 0,
      termMonths: 12,
      renewalModel: "calendar_year",
      proration: "none",
      votes: true,
      eligibilityNotes: "",
      householdAllowed: false,
      ...given,
    });
    if (retired) await retireMembershipType(tx, "system", id);
    return id;
  });
}

/** The club's membership type with this name, retired or not, or undefined. */
export async function membershipTypeNamed(clubId: string, name: string) {
  return (await withClub(clubId, (tx) => listMembershipTypes(tx, { includeRetired: true }))).find((type) => type.name === name);
}

/** Takes one of the default roles away from a member again. */
export async function revokeMemberRole(clubId: string, email: string, roleKey: string): Promise<void> {
  const personId = await personIdOf(clubId, email);
  await withClub(clubId, async (tx) => {
    const [found] = await tx.select({ id: role.id }).from(role).where(and(eq(role.clubId, clubId), eq(role.key, roleKey)));
    await revokeRole(tx, "system", found!.id, { person: personId });
  });
}

/** Adds a question to a membership type's application form. */
export async function addApplicationQuestion(
  clubId: string,
  typeId: string,
  label: string,
  options: { required?: boolean; kind?: "text" | "choice" | "yes_no" | "date"; choices?: string[] } = {},
): Promise<string> {
  const { required = true, kind = "text", choices = [] } = options;
  return withClub(clubId, (tx) => createApplicationField(tx, "system", typeId, { label, helpText: "", kind, choices, required }));
}

/** Puts a made-up license in the FCC table, as the weekly import would. */
export async function addFccLicense(callSign: string, name: string, licenseClass: string, expiresOn: string): Promise<void> {
  const clubId = await installedClubId();
  await withClub(clubId!, async (tx) => {
    await tx.execute(sql`select set_config('app.fcc_import', 'on', true)`);
    await tx.execute(sql`insert into fcc_license (call_sign, name, license_class, status, expires_on)
      values (${callSign}, ${name}, ${licenseClass}, 'A', ${expiresOn}) on conflict (call_sign) do nothing`);
  });
}

/** The club's applications from this email address, newest first. */
export async function applicationsFrom(clubId: string, email: string) {
  return (await withClub(clubId, (tx) => listApplications(tx))).filter((application) => application.email === email);
}

/** Switches the membership module on or off for the club. */
export async function setMembershipModule(clubId: string, on: boolean): Promise<void> {
  await withClub(clubId, (tx) => setModuleEnabled(tx, "system", "membership", on));
}

/** Retires one of the club's membership types. */
export async function retireType(clubId: string, typeId: string): Promise<void> {
  await withClub(clubId, (tx) => retireMembershipType(tx, "system", typeId));
}

/** The club's instructions for paying by hand, the same in every test that writes them, since they share the club. */
export const SAMPLE_PAYMENT_INSTRUCTIONS = "Zelle to treasurer@example.org, or bring cash or a check to any club meeting.";

/** Adds a kind of household member to a type that allows households. */
export async function addHouseholdKind(clubId: string, typeId: string, input: { name: string; maxMembers: number; priceCents: number; votes: boolean }): Promise<string> {
  return withClub(clubId, (tx) => createHouseholdRule(tx, "system", typeId, input));
}

/** An application's household members, in form order. */
export async function householdMembersOf(clubId: string, applicationId: string) {
  return withClub(clubId, (tx) => listApplicationHouseholdMembers(tx, applicationId));
}
