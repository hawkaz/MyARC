// The email listing new license flags (P1-15, docs/specs/license-flags.md): one per import, to
// everyone holding membership.manage. Relative imports only: the worker sends it.
import { sql } from "drizzle-orm";
import { createTranslator } from "next-intl";
import messages from "../../../messages/en-US.json" with { type: "json" };
import { withClub } from "../../db/index.ts";
import { defaultLocale } from "../../i18n/config.ts";
import { EmailNotConfiguredError, sendEmail } from "../email/index.ts";
import { permissionEmails } from "../membership/notify.ts";
import { readSetting } from "../settings/index.ts";

type Marked = { id: string; person_id: string; call_sign: string; name: string; kind: "expired" | "cancelled" | "classChanged"; previous_class: string | null; new_class: string | null };

/**
 * Emails each membership manager one list of the flags not yet in an email. The flags are marked
 * in a committed transaction first, because the job queue commits on its own connection, and
 * unmarked when no email was queued, so they wait for the next import. Returns how many flags
 * the email listed (0 when none was sent).
 */
export async function notifyLicenseFlags(clubId: string): Promise<number> {
  const found = await withClub(clubId, async (tx) => {
    if ((await readSetting(tx, clubId, "club.modules")).membership === false) return null;
    const to = await permissionEmails(tx, "membership.manage");
    if (!to.length) return null;
    const { rows } = await tx.execute<Marked>(sql`
      with marked as (
        update license_flag set notified_at = now()
        where club_id = ${clubId} and notified_at is null and cleared_at is null
        returning id, person_id, call_sign, kind, previous_class, new_class
      )
      select m.id, m.person_id, m.call_sign, p.name, m.kind, m.previous_class, m.new_class
      from marked m join person p on p.club_id = ${clubId} and p.id = m.person_id
      order by m.call_sign, m.kind`);
    if (!rows.length) return null;
    const club = await tx.execute<{ name: string }>(sql`select name from club where id = ${clubId}`);
    return { to, rows, clubName: club.rows[0]?.name ?? "", address: await readSetting(tx, clubId, "club.address") };
  });
  if (!found) return 0;
  const translate = createTranslator({ locale: defaultLocale, messages, namespace: "licenseFlags" });
  const translateClass = createTranslator({ locale: defaultLocale, messages, namespace: "members.classes" });
  const className = (code: string | null) => (code && code in messages.members.classes ? translateClass(code as keyof typeof messages.members.classes) : (code ?? ""));
  const list = found.rows
    .map((row) =>
      translate(row.kind, {
        callSign: row.call_sign,
        name: row.name,
        previousClass: className(row.previous_class),
        newClass: className(row.new_class),
        memberUrl: new URL(`/membership/members/${row.person_id}`, found.address).toString(),
      }),
    )
    .join("\n\n");
  const values = {
    clubName: found.clubName,
    count: String(found.rows.length),
    list,
  };
  // One email per manager, so no one sees the others' addresses.
  let queued = false;
  try {
    for (const to of found.to) {
      try {
        await sendEmail(clubId, { to, template: "licenseFlags", values });
        queued = true;
      } catch (error) {
        if (!(error instanceof EmailNotConfiguredError)) throw error;
      }
    }
  } finally {
    if (!queued) {
      const ids = found.rows.map((row) => row.id);
      await withClub(clubId, (tx) =>
        tx.execute(sql`update license_flag set notified_at = null where club_id = ${clubId} and id = any(${`{${ids.join(",")}}`}::uuid[])`),
      );
    }
  }
  return queued ? found.rows.length : 0;
}
