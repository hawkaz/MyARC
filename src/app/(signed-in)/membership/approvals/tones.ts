import { getTranslations } from "next-intl/server";
import type { ApplicationStatus } from "@/lib/membership";
import type { StatusTone } from "@/ui";

/** How each application status shows: the badge carries an icon and a word as well as the tone. */
export const STATUS_TONES: Record<ApplicationStatus, StatusTone> = {
  draft: "info",
  submitted: "info",
  waiting_for_payment: "warning",
  waiting_for_approval: "info",
  needs_information: "warning",
  approved: "success",
  rejected: "danger",
};

/**
 * Names for application statuses, and the message for each refusal the decision form explains.
 * The keys are literal so the message test can check them.
 */
export async function approvalLabels() {
  const t = await getTranslations("approvals");
  const statuses: Record<ApplicationStatus, string> = {
    draft: t("statuses.submitted"),
    submitted: t("statuses.submitted"),
    waiting_for_payment: t("statuses.waiting_for_payment"),
    waiting_for_approval: t("statuses.waiting_for_approval"),
    needs_information: t("statuses.needs_information"),
    approved: t("statuses.approved"),
    rejected: t("statuses.rejected"),
  };
  const errors: Record<string, string> = {
    "message.required": t("errors.message.required"),
    "message.tooLong": t("errors.message.tooLong"),
    "callSign.taken": t("errors.callSign.taken"),
    "householdMembers.notAllowed": t("errors.householdMembers.notAllowed"),
    "membershipTypeId.retired": t("errors.membershipTypeId.retired"),
    "status.notAllowed": t("errors.status.notAllowed"),
    forbidden: t("errors.forbidden"),
    failed: t("errors.failed"),
  };
  return { statuses, errors };
}
