"use server";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { installedClubId } from "@/lib/install";
import { CheckoutError, startRenewalCheckout } from "@/lib/payments";

/**
 * Sends the member to the chosen processor's hosted checkout for the renewal their link names
 * (docs/specs/renewal-links.md). The link is checked by startRenewalCheckout; a refusal or a
 * processor that fails comes back to the renewal page with a reason.
 */
export async function payRenewal(form: FormData): Promise<void> {
  const clubId = await installedClubId();
  const token = String(form.get("token") ?? "");
  const provider = String(form.get("provider") ?? "");
  const page = `/renew/${encodeURIComponent(token)}`;
  if (!clubId) redirect(page);
  const t = await getTranslations("renewal");
  let url: string | undefined;
  let payError = "failed";
  try {
    ({ url } = await startRenewalCheckout(clubId, token, provider, { description: (typeName) => t("checkoutDescription", { typeName }) }));
  } catch (caught) {
    if (caught instanceof CheckoutError) payError = caught.reason;
    // Only the error's name: a processor's message can carry request details.
    else console.warn("A renewal checkout could not be started:", caught instanceof Error ? caught.name : "unknown error");
  }
  if (url) redirect(url);
  redirect(`${page}?${new URLSearchParams({ payError, at: String(Date.now()) })}`);
}
