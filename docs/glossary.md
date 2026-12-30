# Glossary

_From the MyARC planning documents, December 2026._

The code, database and interface all use these terms and nothing else. Claude Code reads this list before naming anything.

| Term | Meaning |
| --- | --- |
| Club | One organization using the app. Every record belongs to exactly one club. |
| Legal form | How the club is organized under state law: unincorporated association or nonprofit corporation (`entityType` in code). Tax status is separate. |
| Person | Anyone the club knows about: member, applicant, former member, guest or vendor contact. |
| Member | A person with a current or past membership term. |
| Household | People at one address who share a membership. |
| Primary member | The household member who pays and receives billing notices. |
| Household member | Someone covered by another member’s household membership. The club sets whether they vote and what they pay. |
| Membership type | A kind of membership the club defines, such as individual, household, student, life or honorary, with its price, length, voting rights and eligibility. |
| Term | The period a membership covers, from start date to expiry date. |
| Good standing | A member whose term is current and who meets any other condition the club’s bylaws set. Only members in good standing count toward quorum and may vote. |
| Roster | The list of current members. Each viewer sees only the fields the club shares with them and that each member hasn’t hidden. |
| Member record | A person’s call sign, license class and expiry, ARRL membership and when FCC data was last refreshed for them. |
| License flag | A note on a member's record that their license expired, was cancelled or changed class in the FCC data, kept until a manager clears it. |
| Call sign | The identifier the FCC issues with an amateur license, such as N0CALL. |
| License class | The FCC operator class of an amateur license: Technician, General, Amateur Extra, or the older Advanced, Novice and Technician Plus. |
| ARRL member | A person who belongs to the ARRL, the national association for amateur radio. |
| Grace period | Days after expiry during which a member keeps good standing. |
| Application | A request to join, holding the form answers, payment status and approval status. |
| Parental consent | A parent or guardian’s agreement, given from an emailed link, before the club collects personal data from an applicant under 13 (COPPA). |
| Guardian | The parent or legal guardian who gives parental consent for an applicant under 13. |
| Application field | An extra question a club asks on applications for one membership type: text, choice, yes or no, or date. The interface calls it an application question. |
| Position | An office or role such as President, Treasurer or Membership Manager. It has a mailbox or alias and permissions. |
| Position term | One person’s time in a position, from start date up to its end date; past position terms stay on record. |
| Officer | A person holding a position the bylaws name as an officer. |
| Board | The governing body defined in the bylaws. |
| Committee | A group with a chair, members, an optional budget line, a mailing list and a shared folder. |
| Chair | The person who leads a committee. |
| Permission | A specific action a role may take, such as approving applications or posting journal entries. |
| Role | A set of permissions given to a position, committee or person. |
| Meeting | A scheduled session of the members, the board or a committee. It has notice, quorum, attendance and minutes. |
| Quorum | The number or share of voting members who must take part for business to count. |
| Motion | A proposal put to a vote. |
| Ballot | One question or slate put to voters, at a meeting or electronically. |
| Election | A ballot that fills one or more positions. |
| Proxy | Written authority for one member to vote for another, used only if the bylaws allow it. |
| Proxy holder | The member who casts votes under a proxy. |
| Participation record | Proof that a voter took part in a ballot, stored apart from how they voted. |
| Receipt | The confirmation a voter receives that their vote was recorded. |
| Tabulator | The person or process that counts votes and accepts proxies. |
| Audit log | An append-only, hash-chained record of changes and actions. |
| List | An email discussion or announcement group with members, posting rules and moderators. |
| Moderator | A person who approves or rejects held list messages. |
| Passkey | A way to sign in with a device’s screen lock, fingerprint or face instead of an emailed code. |
| Authenticator app | An app or password manager that shows a new six-digit code every 30 seconds; with a passkey, one of the two ways to strong sign-in. |
| Backup code | A one-use code, shown once when the authenticator app is turned on, for when the app is lost. |
| Strong sign-in | Signing in with a passkey or an authenticator app, not only an emailed code. Administrators and the treasurer need it. |
| Transport | The service that actually delivers email: built-in SMTP relay, Google Groups, groups.io or Brevo. |
| Account | A line in the chart of accounts. |
| Fund | Money tracked separately, such as a repeater fund or a scholarship fund. |
| Net asset class | Without donor restrictions or with donor restrictions, the two classes nonprofit financial statements use. |
| Board-designated fund | Unrestricted money the board has set aside for a purpose. |
| Journal entry | A balanced set of debits and credits on one date. |
| Clearing account | An asset account holding a processor’s money until it pays out to the bank. |
| Payout | A transfer from a payment processor to the club’s bank account. |
| Reconciliation | Matching ledger entries to a bank statement or import. |
| Budget | Planned income and spending by account for a fiscal year. |
| Expense request | A request to spend money that needs approval above a club-set threshold. |
| Fiscal year | The club’s accounting year. It defaults to the calendar year and can be changed. |
| Item | A piece of club equipment or property in the inventory. |
| Checkout | Lending an item to a person, with due date and condition. |
| Location | Where an item is kept, such as a storage unit, repeater site or member’s home. |
| Event | A calendar entry with optional RSVP, check-in, volunteers and fees. |
| Trustee | The license holder the FCC holds responsible for a club call sign. |
| State rules pack | Versioned data about each state’s filing and fundraising rules, with sources. |
| Module | A feature area a club can switch on or off. |
