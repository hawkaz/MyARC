# Phase 3: Communications and Google Workspace

_From the MyARC planning documents, December 2026._

Phase 3 gives clubs moderated email lists that stay in sync with the roster, and lets clubs on Google Workspace manage officer accounts, position aliases, groups and shared drives from the app. The app owns lists, members, moderation and archives; a transport delivers the mail (see the email decision under Architecture decisions).

## Lists

| ID | Requirement | Done when |
| --- | --- | --- |
| P3-01 | List types: announcement (chosen positions post) and discussion (members post). | A member cannot post to an announcement list. |
| P3-02 | Membership rules keep lists in sync: all members in good standing, the board, a committee, a membership type, or a hand-picked set. Members can opt out of optional lists. | A lapsed member leaves rule-based lists within one sync cycle. |
| P3-03 | Posting rules per list: who may post, which posts are held (new members, non-members, everyone), size limits and allowed attachments. | Each rule is set in the list’s settings page. |
| P3-04 | A moderation queue in the app. Moderators approve, reject with a reason, or approve and trust the sender, on the web or by replying to the notice email. | A held message posts within one minute of approval. |
| P3-05 | Searchable archives with visibility set per list: public, members or list members. | A signed-out visitor sees only public archives. |
| P3-06 | One-click unsubscribe headers and a footer link on every list message; members manage all lists from one page. | Unsubscribing from one list leaves the others. |
| P3-07 | A domain check page tests the club’s SPF, DKIM and DMARC records and explains each fix in plain words. | A domain missing DMARC shows a red item with the record to add. |

## Transports

| ID | Requirement | Done when |
| --- | --- | --- |
| P3-08 | Built-in delivery through any SMTP relay or Brevo, sending each list message to members in batches within the provider’s limits. | A message to 500 members is delivered and its bounces are recorded. |
| P3-09 | Google Groups: the app syncs group membership and settings, and moderation happens in the app through the gateway pattern. | Approved messages reach members from the group; members never see Google’s moderation screen. |
| P3-10 | groups.io: the app syncs subscribers through its API. Clubs on free plans get an invite flow instead of a direct add. | A new member is added or invited automatically. |
| P3-11 | Bounce and complaint handling: repeated hard bounces pause delivery to that address and alert the membership manager. | A bounced address is flagged on the member record. |

## Google Workspace

| ID | Requirement | Done when |
| --- | --- | --- |
| P3-12 | A setup guide walks a club through Google for Nonprofits eligibility and verification, Workspace activation, domain verification and DNS records, with each step checked off in the app. | A club with no Google account reaches a working Workspace by following the guide alone. |
| P3-13 | A connection wizard creates an internal OAuth app in the club’s own Google Cloud project, with screenshots and the exact scopes to grant. | The app shows which Google permissions it holds and which features each one enables. |
| P3-14 | Positions map to Workspace: a named mailbox (for example a call sign account) or an alias such as president@ on the holder’s account. | Changing the President moves the alias to the new holder in one step, with a confirmation that lists every change. |
| P3-15 | Officer handover: when a position changes hands, the app moves aliases, group ownership and shared-drive access, and can suspend or reset a departing officer’s position mailbox. | A handover report lists every change made in Google. |
| P3-16 | Shared drives per committee or event, with access synced from committee and event roles. | A new committee member gets folder access within one sync cycle. |
| P3-17 | Google Groups created and managed from the app for each list that uses the Google transport. | Group settings drift is detected and corrected or reported. |
| P3-18 | All Google changes run as jobs, show in the audit log and can be previewed before running. | A dry run lists changes without making them. |

**Exit criteria:** a moderated discussion list and an announcement list run for a month on two different transports, and one officer handover in Google Workspace is completed from the app.
