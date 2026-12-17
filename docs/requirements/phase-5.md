# Phase 5: Events, calendar and operations

_From the MyARC planning documents, December 2026._

Phase 5 covers what clubs do between meetings: events with RSVP and check-in, a calendar the club’s website can show, equipment, exam sessions, Field Day, volunteer hours and nets.

## Events and calendar

| ID | Requirement | Done when |
| --- | --- | --- |
| P5-01 | Events with date, place or online link, description, audience (public, members, a committee), and recurrence such as a monthly meeting or weekly net. | A recurring event can be changed once or for all future dates. |
| P5-02 | RSVP with capacity, guests, waitlist and optional fee paid through the club’s payment provider. | A full event moves the next RSVP to the waitlist. |
| P5-03 | Check-in by searching a name, scanning a QR code from the RSVP email, or a kiosk mode on a tablet. Walk-ins can be added. | Attendance appears on the event and member records. |
| P5-04 | Volunteer slots with sign-up and reminders. | A volunteer gets a reminder the day before. |
| P5-05 | A public calendar feed in iCalendar format, an embeddable calendar for any website, and a read-only JSON API, each limited to public events. | A static website shows upcoming events with one snippet of code. |
| P5-06 | Each event can have a shared folder and a list created automatically. | The event chair gets both without asking an administrator. |

## Inventory

| ID | Requirement | Done when |
| --- | --- | --- |
| P5-07 | Items with category, make, model, serial number, value, photos, location and custodian. | An insurance report lists items with value and location. |
| P5-08 | Checkout and return with due date, condition notes and reminders. | An overdue item alerts the borrower and the property manager. |
| P5-09 | Printable QR labels that open the item’s page. | Scanning a label on a phone shows the item and a checkout button. |
| P5-10 | Maintenance log per item, including repeater and site equipment. | Each entry records date, work done and who did it. |

## Amateur radio operations

| ID | Requirement | Done when |
| --- | --- | --- |
| P5-11 | Volunteer examiner sessions: schedule, candidate registration and links to the club’s online exam tools, with a check that at least three VEs are assigned. | A session with two VEs shows a warning. |
| P5-12 | Reminders to register a session with the club’s VEC ahead of the date, with the lead time stored as a setting. | The reminder date follows the setting. |
| P5-13 | Field Day: operator and participant sign-up, shifts and a participant list for the summary sheet. | The list exports with call signs and names. |
| P5-14 | Volunteer hours by person, activity and date, with reports by period for groups such as ARES. | A monthly report totals hours by activity. |
| P5-15 | Nets: schedule, net control rotation and check-in logs entered by net control. | Net control sees the rotation and enters check-ins by call sign. |
| P5-16 | Special event stations: plan the event, track the special event call sign reservation and its deadlines. | The calendar shows the reservation window. |
| P5-17 | Repeater and site records: frequencies, tones, coordination dates, site leases and contacts. | Upcoming renewal dates appear on the compliance calendar. |

**Exit criteria:** a club runs a public event with RSVP and check-in, shows its calendar on its own website, and lends equipment through the app.
