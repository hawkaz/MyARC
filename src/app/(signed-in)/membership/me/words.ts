import { getFormatter, getTranslations } from "next-intl/server";
import type { SelfServiceField } from "@/lib/settings/club-values";

/** Names, help and refusal messages for the details a member changes. The keys are literal so the message test can check them. */
export async function changeWords() {
  const t = await getTranslations("myMembership");
  const format = await getFormatter();
  const field: Record<SelfServiceField, string> = { name: t("details.name"), phone: t("details.phone"), address: t("details.address"), callSign: t("details.callSign") };
  const help: Record<SelfServiceField, string> = { name: t("help.name"), phone: t("help.phone"), address: t("help.address"), callSign: t("help.callSign") };
  // On a household member's form.
  const helpOther: Record<SelfServiceField, string> = { name: t("helpOther.name"), phone: t("helpOther.phone"), address: t("help.address"), callSign: t("help.callSign") };
  const errors: Record<string, string> = {
    "name.required": t("errors.name.required"),
    "name.tooLong": t("errors.name.tooLong"),
    "phone.tooLong": t("errors.phone.tooLong"),
    "address.tooLong": t("errors.address.tooLong"),
    "callSign.invalid": t("errors.callSign.invalid"),
    "callSign.taken": t("errors.callSign.taken"),
  };
  const list = (fields: SelfServiceField[]) => format.list(fields.map((one) => field[one].toLowerCase()), { type: "conjunction" });
  return { field, help, helpOther, errors, list };
}
