// Sends an applicant to their club's processor to pay (P1-06, docs/specs/application-checkout.md).
// Only the provider interface is used, so every registered processor is offered. The payment
// itself is recorded from the processor's verified webhook, never from the return. Server code only.
import { and, eq } from "drizzle-orm";
import { membershipType, withClub, type ClubTransaction } from "../../db/index.ts";
import { getApplication } from "../membership/applications.ts";
import { applicationPaidCents } from "../membership/approvals.ts";
import { MembershipError } from "../membership/households.ts";
import { applicationStatusUrl } from "../membership/notify.ts";
import { findRenewalLink } from "../membership/renewal-links.ts";
import { renewalDue } from "../membership/renewals.ts";
import { clubDate } from "../membership/rules.ts";
import { recordAudit } from "../audit/index.ts";
import { isModuleOn } from "../modules/state.ts";
import { getSetting, readSetting } from "../settings/index.ts";
import type { PaymentProvider, ProviderCredentials } from "./provider.ts";
import { providers as registered } from "./providers.ts";

export const CHECKOUT_CURRENCY = "USD";

type Options = { providers?: Readonly<Record<string, PaymentProvider>> };

/** The checkout was refused: an unknown or unconnected processor, an application that isn't the club's, or nothing to pay. */
export class CheckoutError extends Error {
  override name = "CheckoutError";
  constructor(readonly reason: "provider" | "notFound" | "notDue") {
    super(`The checkout can't be started: ${reason}`);
  }
}

const connected = (provider: PaymentProvider, saved: ProviderCredentials | undefined) =>
  Boolean(saved) && provider.credentialFields.every(({ key }) => Boolean(Object.hasOwn(saved!, key) && saved![key]));

/** Each processor in list whose keys are all saved, with its keys; none while the finance module is off. */
export async function connectedCredentials(tx: ClubTransaction, clubId: string, list: Readonly<Record<string, PaymentProvider>>) {
  if (!(await isModuleOn(tx, "finance"))) return [];
  const all = await readSetting(tx, clubId, "payments.credentials");
  return Object.values(list).flatMap((provider) => {
    const saved = Object.hasOwn(all, provider.name) ? all[provider.name] : undefined;
    return connected(provider, saved) ? [{ provider, credentials: saved! }] : [];
  });
}

/** The processors an applicant can pay with: every key saved, with the finance module on. */
export async function checkoutProviders(tx: ClubTransaction, clubId: string, { providers = registered }: Options = {}): Promise<string[]> {
  return (await connectedCredentials(tx, clubId, providers)).map(({ provider }) => provider.name);
}

/**
 * Starts a hosted checkout for what is still due on an application waiting for payment and returns
 * the processor's address. The processor is called after the transaction, so no lock waits on it.
 */
export async function startApplicationCheckout(
  clubId: string,
  applicationId: string,
  providerName: string,
  { description, providers = registered }: Options & { description: (typeName: string) => string },
): Promise<{ url: string }> {
  const found = await withClub(clubId, async (tx) => {
    const app = await getApplication(tx, applicationId);
    if (!app) throw new CheckoutError("notFound");
    const choice = (await connectedCredentials(tx, clubId, providers)).find(({ provider }) => provider.name === providerName);
    if (!choice) throw new CheckoutError("provider");
    const dueCents = (app.priceCents ?? 0) - (await applicationPaidCents(tx, applicationId));
    if (app.status !== "waiting_for_payment" || dueCents <= 0) throw new CheckoutError("notDue");
    return { ...choice, dueCents, typeName: await typeNameOf(tx, clubId, app.membershipTypeId) };
  });
  const statusUrl = await applicationStatusUrl(clubId, applicationId);
  const back = (result: string) => {
    const url = new URL(statusUrl);
    url.searchParams.set("checkout", result);
    return url.toString();
  };
  const { url } = await found.provider.createCheckout(found.credentials, {
    amountCents: found.dueCents,
    currency: CHECKOUT_CURRENCY,
    description: description(found.typeName),
    payerPersonId: null,
    purposeType: "application",
    purposeId: applicationId,
    successUrl: back("done"),
    cancelUrl: back("cancelled"),
  });
  return { url };
}

/**
 * Starts a hosted checkout for a member's renewal through their one-click link
 * (docs/specs/renewal-links.md): only the term the link names, for what is still due on its
 * renewal. A link that doesn't work, for any reason, is refused as notFound. Each checkout started
 * is audited on the term, by its person, with nothing that finds the link.
 */
export async function startRenewalCheckout(
  clubId: string,
  token: string,
  providerName: string,
  { description, providers = registered }: Options & { description: (typeName: string) => string },
): Promise<{ url: string }> {
  const found = await withClub(clubId, async (tx) => {
    const link = await findRenewalLink(tx, token, clubDate(new Date(), await readSetting(tx, clubId, "club.timeZone")));
    if (!link) throw new CheckoutError("notFound");
    const choice = (await connectedCredentials(tx, clubId, providers)).find(({ provider }) => provider.name === providerName);
    if (!choice) throw new CheckoutError("provider");
    let dueCents = 0;
    try {
      ({ dueCents } = await renewalDue(tx, link));
    } catch (error) {
      // A retired type renews nothing, so there is nothing to pay for.
      if (!(error instanceof MembershipError)) throw error;
    }
    if (dueCents <= 0) throw new CheckoutError("notDue");
    return { ...choice, link, dueCents, typeName: await typeNameOf(tx, clubId, link.membershipTypeId) };
  });
  const back = new URL(`/renew/${token}`, await getSetting(clubId, "club.address"));
  const to = (result: string) => {
    back.searchParams.set("checkout", result);
    return back.toString();
  };
  const { url } = await found.provider.createCheckout(found.credentials, {
    amountCents: found.dueCents,
    currency: CHECKOUT_CURRENCY,
    description: description(found.typeName),
    payerPersonId: found.link.personId,
    purposeType: "renewal",
    purposeId: found.link.termId,
    successUrl: to("done"),
    cancelUrl: to("cancelled"),
  });
  await withClub(clubId, (tx) =>
    recordAudit(tx, {
      actor: found.link.personId,
      action: "renewalLink.checkout",
      targetType: "membership_term",
      targetId: found.link.termId,
      after: { provider: found.provider.name, amountCents: found.dueCents },
    }),
  );
  return { url };
}

async function typeNameOf(tx: ClubTransaction, clubId: string, typeId: string): Promise<string> {
  const [row] = await tx.select({ name: membershipType.name }).from(membershipType).where(and(eq(membershipType.clubId, clubId), eq(membershipType.id, typeId)));
  return row?.name ?? "";
}
