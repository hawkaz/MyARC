# Phase 4: Governance, meetings and voting

_From the MyARC planning documents, December 2026._

Phase 4 runs the club’s formal business: governing documents, committees, meetings with quorum and minutes, and auditable voting, including proxies where the bylaws allow them. Schedule it so it is finished and tested well before a club’s election season.

## Governing documents and bylaws wizard

| ID | Requirement | Done when |
| --- | --- | --- |
| P4-01 | A library of governing documents (articles, constitution, bylaws, standing rules, policies) with versions, adoption dates and amendment history. | Members see the current version and can compare any two versions. |
| P4-02 | A bylaws wizard asks plain questions one at a time (membership classes, dues, officers and terms, board, elections, quorum, notice, proxies, electronic voting, amendments, dissolution) and builds a draft from clause templates. | The draft opens as an editable document, marked as a starting point and not legal advice. |
| P4-03 | The wizard uses the state rules pack for the club’s state and entity type, and flags clauses that state law may require or limit. | Each flag links to its source. |
| P4-04 | After adoption, the app offers to apply bylaw values to settings: quorum, notice days, proxy rules, voting rights and terms. | Each proposed setting change is shown for approval. |
| P4-05 | Policy templates for conflict of interest, whistleblower and document retention, with annual conflict-of-interest statements from officers and directors. | The app reports who has and hasn’t signed this year. |
| P4-06 | A records retention schedule the club sets per record type; the default keeps governing documents permanently. | Records past retention are listed for review; nothing is deleted automatically. |

## Committees and meetings

| ID | Requirement | Done when |
| --- | --- | --- |
| P4-07 | Committees with a charter, chair, members, list, shared folder and budget line. | A chair manages their committee without board permissions. |
| P4-08 | Meetings of members, board or committees with agenda, attachments and notice sent the required number of days ahead. | Sending notice late shows a warning naming the bylaw rule. |
| P4-09 | Attendance check-in, in person or online, with a live quorum count that counts only members in good standing and, if enabled, proxies. | The screen says whether quorum is met and by how many. |
| P4-10 | Minutes with motions, movers, outcomes and vote counts, then approval at a later meeting. | Approved minutes are locked and published to the chosen audience. |

## Voting

| ID | Requirement | Done when |
| --- | --- | --- |
| P4-11 | Ballot types: yes or no, choose one, choose up to N for multi-seat elections, and write-ins if allowed. | Each type is tested with ties and abstentions. |
| P4-12 | The voter list is frozen at a record date from members in good standing, with household voting applied per membership type. | Later renewals don’t change an open ballot’s voter list unless the bylaws say so. |
| P4-13 | Electronic voting authenticates each voter, encrypts the vote in transit, gives a receipt, and stores ballots so they can be recounted. | A recount from stored ballots matches the published result. |
| P4-14 | Participation (who voted) is stored separately from ballots (how they voted). Nobody, including administrators, can link them. | A database review confirms no key, timestamp or order links the two stores. |
| P4-15 | Ballot notices state the quorum, the share needed to pass and the deadline, and offer the club’s alternative way to vote, such as mail. | A notice missing any of these cannot be sent. |
| P4-16 | Whether a cast vote can be changed before close is a setting, defaulting to the state rules pack. | Changing the setting is logged. |
| P4-17 | Paper and in-person votes are entered by the tabulator and combined with electronic ballots. | The result shows each channel’s counts and the total. |
| P4-18 | Results publish only after close; the audit report lists turnout, counts and the hash-chained log. | A second person can verify the log. |

## Proxies

| ID | Requirement | Done when |
| --- | --- | --- |
| P4-19 | Proxies are off unless the club enables them. Options: directed or general proxies, limits on proxies per holder, who may not hold proxies (for example candidates or relatives), and meeting types where proxies are not allowed. | Each limit is enforced when a proxy is filed. |
| P4-20 | Members appoint a proxy with a signed electronic form or upload a signed paper form. Validity period and revocation follow the state rules pack and the bylaws. | A later appointment or the member voting in person revokes an earlier proxy. |
| P4-21 | Whether proxies count toward quorum is a separate setting. | The quorum count shows members and proxies separately. |

**Exit criteria:** a club holds its annual meeting and election in the app, with proxies set per its bylaws, and an independent member reproduces the result from the audit report.
