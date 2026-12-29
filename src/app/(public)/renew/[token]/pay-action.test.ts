import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The action without Next.js or a processor: redirect throws as Next.js's does, and the checkout is stubbed.
const clubId = randomUUID();
const token = "A".repeat(43);
const mocks = vi.hoisted(() => ({ start: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("redirect"), { to });
  },
}));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string, values: Record<string, string>) => `${key}:${values.typeName}` }));
vi.mock("@/lib/install", () => ({ installedClubId: async () => clubId }));
vi.mock("@/lib/payments", async () => {
  const { CheckoutError } = await import("@/lib/payments/checkout");
  return { CheckoutError, startRenewalCheckout: mocks.start };
});

const { payRenewal } = await import("./actions");
const { CheckoutError } = await import("@/lib/payments/checkout");

function form(provider = "stripe") {
  const data = new FormData();
  data.set("token", token);
  data.set("provider", provider);
  return data;
}

const destination = (promise: Promise<unknown>) => promise.then(() => "no redirect", (error: { to?: string }) => error.to ?? String(error));

beforeEach(() => mocks.start.mockReset());

describe("payRenewal", () => {
  it("sends the member from the page to the processor's checkout in one press, for the link's renewal", async () => {
    mocks.start.mockResolvedValue({ url: "https://checkout.example.org/cs_sample" });
    expect(await destination(payRenewal(form()))).toBe("https://checkout.example.org/cs_sample");
    const [club, link, provider, options] = mocks.start.mock.calls[0]!;
    expect([club, link, provider]).toEqual([clubId, token, "stripe"]);
    expect(options.description("Individual")).toBe("checkoutDescription:Individual");
  });

  it("comes back to the renewal page with the reason a checkout was refused", async () => {
    for (const reason of ["provider", "notDue", "notFound"] as const) {
      mocks.start.mockRejectedValueOnce(new CheckoutError(reason));
      const to = new URL(await destination(payRenewal(form())), "http://localhost");
      expect(to.pathname).toBe(`/renew/${token}`);
      expect(to.searchParams.get("payError")).toBe(reason);
    }
  });

  it("says the payment couldn't be started when the processor fails, logging only the error's name", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.start.mockImplementation(async () => {
      throw new TypeError("sk_test_secret leaked in a message");
    });
    const to = new URL(await destination(payRenewal(form())), "http://localhost");
    expect(to.searchParams.get("payError")).toBe("failed");
    expect(JSON.stringify(warn.mock.calls)).not.toContain("sk_test_secret");
    warn.mockRestore();
    mocks.start.mockReset();
  });
});
