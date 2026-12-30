# License flags: changed and expired licenses

Requirements: P1-15 (the rest after the weekly import: "Expired or changed licenses are flagged to the membership manager." Done when "A license that changed class updates the member record.")
Issue: #125

## The job

After each weekly FCC import, every club's member records take their license class and expiry from the FCC data, and the membership manager gets one email listing the licenses that expired, were cancelled or changed class, so the club can follow up with those members.

## Who uses it

- The worker: runs the check for every club after each import.
- The membership manager and anyone with `membership.manage`: get the email, see the flags on the member page and clear them.
- Officers and anyone with `membership.view`: see the flags on the member page.

## The model

- **`member_record.license_state`**: what the FCC data said about the license at the last check: `active`, `expired` or `cancelled`; null until the first check. It is how a check knows what changed "since the last import".
- **`license_flag`**: one row per thing to follow up: `person_id`, `call_sign` (as checked), `kind` (`expired`, `cancelled` or `classChanged`), `previous_class` and `new_class` (for `classChanged`, else null), `flagged_at`, `notified_at` (when the email listing it was queued), `cleared_at` and `cleared_by`.
- A license is **cancelled** when its FCC status is `C` (cancelled) or `T` (terminated); otherwise **expired** when its status is `E` or its expiry date is before today; otherwise **active**.

## Acceptance criteria

1. A `license_flag` table has `club_id`, the club policy, and the columns above. The database rejects a person from another club, an unknown kind, classes on a flag that isn't `classChanged`, a `classChanged` flag without both classes, and `cleared_by` without `cleared_at`. `member_record` gains `license_state`, limited to the three states.
2. `checkLicenses(tx)` goes through every member record in the club with a call sign found in `fcc_license`. For each it calls `updateMemberRecord` as `system` with the FCC's license class (when the FCC has one) and expiry (when it has one), so a change is audited and an unchanged record writes nothing, then sets `fcc_refreshed_at` to now and `license_state` to the license's state. A record whose call sign isn't in the FCC data is left as it is.
3. In the same check, a record whose license is now `expired` or `cancelled`, and whose `license_state` was anything else (including null), gets a flag of that kind. A record whose stored class differs from the FCC's class (both known) gets a `classChanged` flag with both classes. Running the check again on the same data adds no flag and no audit entry. It returns how many records it refreshed and how many flags it added.
4. When `fcc_license` is empty (no import yet) the check finds no call sign, so it changes nothing.
5. `notifyLicenseFlags(clubId)` queues one email, `licenseFlags`, to each person holding `membership.manage` (as approver emails find holders of `membership.approve`), listing every uncleared flag not yet in an email (a flag cleared first is never sent): call sign, name and what happened. It marks those flags notified in a committed transaction before queueing, and unmarks them if no email was queued. With the membership module off, no email set up, no flag to send or no manager with an address, it sends nothing, and the flags wait for the next import. Each list line links to the member's page.
6. The `fcc.license-check` job runs `checkLicenses` for its club, waiting for the import that queued it to commit, then `notifyLicenseFlags`. The `fcc.import` job queues it for every club after each successful load. The background jobs page shows it as "Check members' FCC licenses".
7. The member page shows the person's uncleared flags, newest first, in the License and ARRL section ("Expired", "Cancelled", "Class changed from General to Amateur Extra", with the date flagged), or nothing when there are none. With `membership.manage`, each flag has a Clear button; `clearLicenseFlag(tx, actor, flagId)` sets `cleared_at` and `cleared_by` and writes a `licenseFlag.clear` audit entry; clearing a flag that is already cleared, or isn't the club's, changes nothing. Without `membership.manage`, the clear action changes nothing.
8. Cross-club isolation: a check, an email and a clear touch only the club's own records and flags.
9. `license_flag` is in the full data export (#32), with a plain-word header for each new column, as is `member_record.license_state`.
10. All interface and email text comes from `messages/en-US.json`; the member page uses only `src/ui` components and passes the axe WCAG 2.2 AA checks on phone and desktop in light and dark themes.

## Screens and states

- **Member page** (docs/specs/member-record.md): under License and ARRL, a "License flags" list when there are uncleared flags; each flag shows what happened and the date; managers see a Clear button per flag. After a clear, a success alert "Flag cleared". No flags: the list isn't shown.

## Settings

None. The job runs after each import; the import's schedule is fixed (docs/specs/fcc-license-data.md).

## Out of scope

- Flagging call signs that aren't in the FCC data (a typo, a non-US call sign or a long-gone license).
- Flagging expiry dates that moved (a renewal); the new date is simply stored.
- A list of all flags across members; flags are on each member page and in the email.

## Open questions

None.

## Assumptions

- Built in three pull requests: the table, the check and the export (criteria 1 to 4, 8 and 9 for the check); the email and the job (5, 6); the member page and clearing (7, 10).
- "Membership manager" is everyone holding `membership.manage`, directly or through a position held today, as with approver emails.
- The check updates the record with `updateMemberRecord`, so its changes are audited as actor `system`; `fcc_refreshed_at` and `license_state` aren't editable fields and are set directly, unaudited, like other bookkeeping columns.
- A first check flags licenses that are already expired or cancelled, since nothing says they were seen before.
- Only a class change is a "changed" license. A record with no class yet just takes the FCC's class without a flag.
- `T` (terminated) counts as cancelled. A license past its expiry date counts as expired even while the FCC still shows it active (the FCC's two-year grace period).
- The check job takes the import's advisory lock before reading, so it waits for the import that queued it to commit; the import queues it after the load, while still holding the lock.
- Flags are kept after clearing (with who and when), not deleted, so the record of what happened stays.
- A flag is cleared from its member's page only: clearing checks the flag belongs to that person, so a stale or edited form can't clear another member's flag. The audit entry names the person, call sign and kind.
- The member page shows the date a flag was raised, in the club's time zone, not the time: the time is only when the job ran. Each flag shows the call sign as checked, since the record's call sign may have changed since.
