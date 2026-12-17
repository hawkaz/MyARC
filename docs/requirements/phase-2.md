# Phase 2: Treasurer and accounting

_From the MyARC planning documents, December 2026._

Phase 2 replaces the treasurer’s spreadsheets with a double-entry ledger, budgets, approvals, bank file import and export, and monthly and annual reports. It never connects to a bank.

## Ledger

| ID | Requirement | Done when |
| --- | --- | --- |
| P2-01 | A starter chart of accounts based on the Unified Chart of Accounts for nonprofits, with each account mapped to a Form 990 line. Clubs can rename, add and hide accounts. | Every account in the starter chart has a 990 line, and a new account cannot be saved without one. |
| P2-02 | Funds and net asset classes: without donor restrictions, with donor restrictions, and board-designated funds such as a repeater fund. | The balance sheet shows net assets by class and by fund. |
| P2-03 | Double-entry journal entries in integer cents. A posted entry is never edited; a correction is a reversing entry. | Debits always equal credits, and the audit log shows every reversal. |
| P2-04 | Accounting basis is a setting: cash (the default) or accrual. | Reports state which basis they use. |
| P2-05 | Month and year close lock the period. Only the treasurer can reopen it, with a reason. | Entries dated in a closed month are refused. |
| P2-06 | Opening balances and historical transactions import from a spreadsheet. | A year of past transactions imports and the trial balance matches the old spreadsheet. |

## Payments to the ledger

| ID | Requirement | Done when |
| --- | --- | --- |
| P2-07 | Every stored processor payment, including those from Phase 1, posts automatically: gross to the income account for what was bought, the fee to a processing-fees expense account, and the net to that processor’s clearing account. | A $50 dues payment with a $1.75 fee posts three lines that balance. |
| P2-08 | Each payout moves money from the clearing account to the bank account. | After a payout the clearing account is zero for the payments it covered. |
| P2-09 | Each membership type, event fee and donation form is linked to an income account and fund. | Changing the link affects only new payments. |

## Bank files and reconciliation

| ID | Requirement | Done when |
| --- | --- | --- |
| P2-10 | Import bank transactions from CSV, OFX, QFX and QBO files. A saved mapping profile per bank remembers the columns. | A second import from the same bank needs no mapping. |
| P2-11 | Duplicate detection and matching rules: deposits match payouts by amount and date, and recurring payees match saved rules. | A payout deposit is matched automatically. |
| P2-12 | Reconciliation against a statement’s ending balance, with a saved reconciliation report. | The report lists cleared and uncleared items and the difference is zero. |
| P2-13 | Export transactions as CSV in QuickBooks Online’s 3-column or 4-column bank format, and as CSV for Quicken. | The file imports into QuickBooks Online without editing. |

## Budgets and spending

| ID | Requirement | Done when |
| --- | --- | --- |
| P2-14 | An annual budget by account, with optional lines per committee. The board approves it in the app. | Budget versus actual shows on the dashboard and in reports. |
| P2-15 | Expense requests with receipt upload. Requests above a club-set amount need approval by chosen positions; below it, the treasurer records them directly. | A request above the threshold cannot be paid until approved. |
| P2-16 | Reimbursements and payments to vendors are recorded with method (check, Zelle, cash, card) and reference. | Each payment links to its request and receipt. |
| P2-17 | Payees keep tax details: whether a W-9 is on file and calendar-year totals. The app flags payees who reach the 1099-NEC reporting threshold. | The threshold is a setting stored per tax year, not a constant in code. |

## Donations

| ID | Requirement | Done when |
| --- | --- | --- |
| P2-18 | Donations record donor, fund, restriction and any goods or services given in return. | A restricted gift posts to the right net asset class. |
| P2-19 | Written acknowledgments for gifts of $250 or more, and disclosure statements for payments over $75 that are partly a gift. | The letter shows the amount, date and value of anything given in return. |

## Reports

| ID | Requirement | Done when |
| --- | --- | --- |
| P2-20 | Monthly treasurer’s report: income and expenses, budget versus actual, balance sheet, fund balances, cash by account and processor clearing balances. | One click produces a PDF ready to attach to the board agenda. |
| P2-21 | Annual reports: statement of activities, statement of financial position, functional expenses and a Form 990 line summary. | Totals match the ledger for the fiscal year. |
| P2-22 | Every report exports to PDF, CSV and spreadsheet formats. | Exports open in Excel with numbers as numbers. |
| P2-23 | A members’ finance tile shows totals only, if the board turns it on. | No payee names or member payments appear on it. |

**Exit criteria:** the treasurer closes a month, reconciles the bank account and produces the monthly report without a spreadsheet.
