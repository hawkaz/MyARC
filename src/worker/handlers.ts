// Every job handler the worker runs. Features add theirs here.
import { createEmailSendHandler, EMAIL_SEND_JOB, EMAIL_SEND_RETRY } from "../lib/email/job.ts";
import type { JobHandler, RetryPolicy } from "../lib/jobs/index.ts";
import { BACKUP_UPLOAD_JOB, BACKUP_UPLOAD_RETRY } from "../lib/backup-storage/index.ts";
import { BACKUP_JOB, backupJob } from "./jobs/backup.ts";
import { createBackupUploadHandler } from "./jobs/backup-upload.ts";
import { EXPORT_JOB, EXPORT_RETRY, exportJob } from "./jobs/export.ts";
import { NOTIFY_APPROVERS_JOB, NOTIFY_APPROVERS_RETRY, notifyApproversJob } from "../lib/membership/notify.ts";
import { MEMBER_IMPORT_JOB, MEMBER_IMPORT_RETRY, memberImportJob } from "../lib/membership/import-run.ts";
import { FCC_IMPORT_JOB, FCC_IMPORT_RETRY, fccImportJob } from "./jobs/fcc-import.ts";
import { FCC_LICENSE_CHECK_JOB, FCC_LICENSE_CHECK_RETRY, fccLicenseCheckJob } from "./jobs/fcc-license-check.ts";
import { RENEWALS_JOB, RENEWALS_RETRY, renewalsJob } from "./jobs/renewals.ts";
import { YOUTH_CONSENT_JOB, YOUTH_CONSENT_RETRY, youthConsentJob } from "./jobs/youth-consent.ts";
import { ROSTER_PDF_JOB, ROSTER_PDF_RETRY } from "../lib/membership/roster-export.ts";
import { rosterPdfJob } from "../lib/membership/roster-pdf.ts";
import { CARD_PDF_JOB, CARD_PDF_RETRY } from "../lib/membership/card.ts";
import { cardPdfJob } from "../lib/membership/card-pdf.ts";
import { PAYMENT_NOTICES_JOB, PAYMENT_NOTICES_RETRY, PAYMENT_SUMMARY_JOB, PAYMENT_SUMMARY_RETRY, paymentNoticesJob, paymentSummaryJob } from "../lib/payments/notify.ts";
import { PAYPAL_PAYOUTS_JOB, PAYPAL_PAYOUTS_RETRY, paypalPayoutsJob } from "./jobs/paypal-payouts.ts";

export interface HandlerEntry {
  name: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- each entry has its own payload type
  handler: JobHandler<any>;
  retry?: RetryPolicy;
}

export const handlers: HandlerEntry[] = [
  { name: EMAIL_SEND_JOB, handler: createEmailSendHandler(), retry: EMAIL_SEND_RETRY },
  { name: BACKUP_JOB, handler: backupJob, retry: { limit: 2, delaySeconds: 300 } },
  { name: BACKUP_UPLOAD_JOB, handler: createBackupUploadHandler(), retry: BACKUP_UPLOAD_RETRY },
  { name: EXPORT_JOB, handler: exportJob, retry: EXPORT_RETRY },
  { name: FCC_IMPORT_JOB, handler: fccImportJob, retry: FCC_IMPORT_RETRY },
  { name: FCC_LICENSE_CHECK_JOB, handler: fccLicenseCheckJob, retry: FCC_LICENSE_CHECK_RETRY },
  { name: PAYMENT_NOTICES_JOB, handler: paymentNoticesJob, retry: PAYMENT_NOTICES_RETRY },
  { name: PAYMENT_SUMMARY_JOB, handler: paymentSummaryJob, retry: PAYMENT_SUMMARY_RETRY },
  { name: PAYPAL_PAYOUTS_JOB, handler: paypalPayoutsJob, retry: PAYPAL_PAYOUTS_RETRY },
  { name: MEMBER_IMPORT_JOB, handler: memberImportJob, retry: MEMBER_IMPORT_RETRY },
  { name: NOTIFY_APPROVERS_JOB, handler: notifyApproversJob, retry: NOTIFY_APPROVERS_RETRY },
  { name: RENEWALS_JOB, handler: renewalsJob, retry: RENEWALS_RETRY },
  { name: YOUTH_CONSENT_JOB, handler: youthConsentJob, retry: YOUTH_CONSENT_RETRY },
  { name: ROSTER_PDF_JOB, handler: rosterPdfJob, retry: ROSTER_PDF_RETRY },
  { name: CARD_PDF_JOB, handler: cardPdfJob, retry: CARD_PDF_RETRY },
];
