import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The action without Next.js: the club is fixed and confirming consent is stubbed.
const clubId = randomUUID();
const token = "A".repeat(43);
const mocks = vi.hoisted(() => ({ confirm: vi.fn() }));
vi.mock("@/lib/install", () => ({ installedClubId: async () => clubId }));
vi.mock("@/lib/membership/youth-request", () => ({ confirmConsent: mocks.confirm }));

const { giveConsentFromLink } = await import("./actions");

beforeEach(() => mocks.confirm.mockReset());

describe("giveConsentFromLink", () => {
  it("records nothing without the guardian's confirmation, whatever the browser sends", async () => {
    for (const confirmed of [false, "true", 1, undefined] as unknown[]) {
      expect(await giveConsentFromLink(token, confirmed as boolean)).toEqual({ ok: false, code: "notFound" });
    }
    expect(mocks.confirm).not.toHaveBeenCalled();
  });

  it("records consent with the confirmation, and says when the link or email doesn't work", async () => {
    mocks.confirm.mockResolvedValueOnce({ id: randomUUID(), consentedAt: new Date() });
    expect(await giveConsentFromLink(token, true)).toEqual({ ok: true });
    expect(mocks.confirm).toHaveBeenCalledWith(clubId, token);
    mocks.confirm.mockResolvedValueOnce(null);
    expect(await giveConsentFromLink(token, true)).toEqual({ ok: false, code: "notFound" });
    mocks.confirm.mockResolvedValueOnce("noEmail");
    expect(await giveConsentFromLink(token, true)).toEqual({ ok: false, code: "noEmail" });
  });
});
