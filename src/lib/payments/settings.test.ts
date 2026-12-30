import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { auditEntry, club, person, role, setting, withClub } from "@/db";
import { migrate } from "@/db/migrate";
import { menuFor, setModuleEnabled } from "@/lib/modules";
import { grantRole, seedDefaultRoles } from "@/lib/permissions";
import { generateMasterKey } from "@/lib/secrets";
import { getSetting, setSetting } from "@/lib/settings";
import feeData from "./fee-guidance.json" with { type: "json" };
import { createPosition } from "@/lib/positions";
import { feeGuidance, PaymentSettingsError, readNoticePositions, readPaymentSettings, saveManualInstructions, saveNoticePositions, savePaymentCredentials, testPaymentConnection } from "./settings.ts";
import { paypalProvider } from "./paypal.ts";
import { setStripeEndpointForTests, stripeProvider } from "./stripe.ts";
import { testProvider } from "./test-adapter.ts";

// Sample keys only. Stripe is a local HTTP server standing in for api.stripe.com: no live call.
const clubId = randomUUID();
const treasurer = randomUUID();
const member = randomUUID();
const keyDir = mkdtempSync(join(tmpdir(), "myarc-payment-settings-"));
const providers = { stripe: stripeProvider, test: testProvider };
const options = { providers };
const SECRET_KEY = "sk_test_SAMPLEonlyN0CALL";
const WEBHOOK_SECRET = "whsec_SAMPLEonlyN0CALL";

let server: Server;
let balanceStatus = 200;
let calls = 0;

const save = (personId: string, name: string, input: Record<string, string>) =>
  withClub(clubId, (tx) => savePaymentCredentials(tx, clubId, personId, name, input, options));
const read = () => withClub(clubId, (tx) => readPaymentSettings(tx, clubId, options));
const saveError = (promise: Promise<unknown>) => promise.then(() => null, (error: unknown) => error as PaymentSettingsError);
const audits = () =>
  withClub(clubId, (tx) => tx.select().from(auditEntry).where(and(eq(auditEntry.clubId, clubId), eq(auditEntry.action, "setting.update"))));

beforeAll(async () => {
  server = createServer((request, response) => {
    calls++;
    const ok = request.url === "/v1/balance" && balanceStatus === 200;
    response.writeHead(ok ? 200 : balanceStatus, { "content-type": "application/json" });
    response.end(JSON.stringify(ok ? { object: "balance", available: [], pending: [] } : { error: { type: "invalid_request_error", message: "Invalid API Key provided" } }));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  setStripeEndpointForTests({ host: "127.0.0.1", port: (server.address() as AddressInfo).port, protocol: "http" });
  const keyPath = join(keyDir, "master");
  writeFileSync(keyPath, generateMasterKey());
  process.env.MYARC_KEY_PATH = keyPath;
  await migrate();
  await withClub(clubId, async (tx) => {
    await tx.insert(club).values({ id: clubId, name: "Sample Club" });
    await seedDefaultRoles(tx, "system");
    await setModuleEnabled(tx, "system", "finance", true);
    await tx.insert(person).values([
      { id: treasurer, clubId, name: "Alice N0CALL", email: "alice-n0call@example.org" },
      { id: member, clubId, name: "Bob N0CALL", email: "bob-n0call@example.org" },
    ]);
    const [found] = await tx.select({ id: role.id }).from(role).where(eq(role.key, "treasurer"));
    await grantRole(tx, "system", found!.id, { person: treasurer });
  });
});

beforeEach(async () => {
  balanceStatus = 200;
  calls = 0;
  await setSetting(clubId, "payments.credentials", {});
  await setSetting(clubId, "club.address", "https://members.example.org");
});

afterAll(async () => {
  setStripeEndpointForTests(undefined);
  await new Promise((done) => server.close(done));
  await withClub(clubId, (tx) => tx.delete(setting).where(eq(setting.clubId, clubId)));
  delete process.env.MYARC_KEY_PATH;
  rmSync(keyDir, { recursive: true, force: true });
});

describe("reading payment settings", () => {
  it("lists each processor's keys as not saved, not connected, with its webhook address", async () => {
    expect(await read()).toEqual({
      addressIsLocal: false,
      manualInstructions: "",
      providers: [
        { name: "stripe", fields: [{ key: "secretKey", saved: false, secret: true }, { key: "webhookSecret", saved: false, secret: true }], connected: false, webhookUrl: "https://members.example.org/api/payments/stripe/webhook" },
        { name: "test", fields: [{ key: "webhookSecret", saved: false, secret: true }], connected: false, webhookUrl: "https://members.example.org/api/payments/test/webhook" },
      ],
    });
  });

  it("says when the club's address is local, so a processor can't reach it", async () => {
    await setSetting(clubId, "club.address", "http://localhost:3000");
    const view = await read();
    expect(view.addressIsLocal).toBe(true);
    expect(view.providers[0]!.webhookUrl).toBe("http://localhost:3000/api/payments/stripe/webhook");
  });

  it("lists the registered processors by default, without the unit-test adapter", async () => {
    const view = await withClub(clubId, (tx) => readPaymentSettings(tx, clubId));
    expect(view.providers.map((provider) => provider.name)).toEqual(["stripe", "paypal", "square"]);
  });
});

describe("saving keys", () => {
  it("stores the keys encrypted, shows only that they are saved, and audits without values", async () => {
    await save(treasurer, "stripe", { secretKey: ` ${SECRET_KEY} `, webhookSecret: WEBHOOK_SECRET });
    expect(await getSetting(clubId, "payments.credentials")).toEqual({ stripe: { secretKey: SECRET_KEY, webhookSecret: WEBHOOK_SECRET } });
    const view = await read();
    expect(view.providers[0]).toMatchObject({ connected: true, fields: [{ key: "secretKey", saved: true }, { key: "webhookSecret", saved: true }] });
    expect(JSON.stringify(view)).not.toContain("SAMPLEonly");
    const [row] = await withClub(clubId, (tx) => tx.select().from(setting).where(and(eq(setting.clubId, clubId), eq(setting.key, "payments.credentials"))));
    expect(row!.isSecret).toBe(true);
    expect(JSON.stringify(row!.value)).not.toContain("SAMPLEonly");
    const entries = (await audits()).filter((entry) => entry.actor === treasurer);
    expect(entries).toHaveLength(1);
    expect(JSON.stringify(entries)).not.toContain("SAMPLEonly");
  });

  it("keeps a saved key when its field is blank and writes nothing when nothing changed", async () => {
    await save(treasurer, "stripe", { secretKey: SECRET_KEY, webhookSecret: WEBHOOK_SECRET });
    const before = (await audits()).length;
    await save(treasurer, "stripe", { secretKey: "", webhookSecret: "  " });
    expect((await audits()).length).toBe(before);
    await save(treasurer, "stripe", { secretKey: "rk_live_SAMPLEonlyN0CALL", webhookSecret: "" });
    expect(await getSetting(clubId, "payments.credentials")).toEqual({ stripe: { secretKey: "rk_live_SAMPLEonlyN0CALL", webhookSecret: WEBHOOK_SECRET } });
  });

  it("saves two processors' keys at the same time without losing either", async () => {
    // The first save stays uncommitted while the second starts, which must wait for it rather than read the old value.
    let commit = () => {};
    const committed = new Promise<void>((done) => (commit = done));
    let written = () => {};
    const firstWritten = new Promise<void>((done) => (written = done));
    const first = withClub(clubId, async (tx) => {
      await savePaymentCredentials(tx, clubId, treasurer, "test", { webhookSecret: "sample-test-secret" }, options);
      written();
      await committed;
    });
    await firstWritten;
    const second = save(treasurer, "stripe", { secretKey: SECRET_KEY, webhookSecret: WEBHOOK_SECRET });
    await new Promise((done) => setTimeout(done, 100));
    commit();
    await Promise.all([first, second]);
    expect(Object.keys(await getSetting(clubId, "payments.credentials")).sort()).toEqual(["stripe", "test"]);
  });

  it("leaves the other processors' keys as they were", async () => {
    await save(treasurer, "test", { webhookSecret: "sample-test-secret" });
    await save(treasurer, "stripe", { secretKey: SECRET_KEY, webhookSecret: WEBHOOK_SECRET });
    expect(await getSetting(clubId, "payments.credentials")).toEqual({
      test: { webhookSecret: "sample-test-secret" },
      stripe: { secretKey: SECRET_KEY, webhookSecret: WEBHOOK_SECRET },
    });
  });

  it("names each key that is missing or in the wrong format and saves nothing", async () => {
    const missing = await saveError(save(treasurer, "stripe", { secretKey: SECRET_KEY, webhookSecret: "" }));
    expect(missing).toMatchObject({ reason: "invalid", fields: ["webhookSecret"] });
    const wrong = await saveError(save(treasurer, "stripe", { secretKey: "pk_test_SAMPLEonlyN0CALL", webhookSecret: "sample" }));
    expect(wrong).toMatchObject({ reason: "invalid", fields: ["secretKey", "webhookSecret"] });
    const tooLong = await saveError(save(treasurer, "stripe", { secretKey: `sk_${"a".repeat(4100)}`, webhookSecret: WEBHOOK_SECRET }));
    expect(tooLong).toMatchObject({ reason: "invalid", fields: ["secretKey"] });
    expect(await getSetting(clubId, "payments.credentials")).toEqual({});
  });

  it("refuses someone without finance.post, and an unknown processor", async () => {
    expect(await saveError(save(member, "stripe", { secretKey: SECRET_KEY, webhookSecret: WEBHOOK_SECRET }))).toMatchObject({ reason: "forbidden" });
    expect(await saveError(save(treasurer, "square", { accessToken: "sample" }))).toMatchObject({ reason: "unknown" });
    expect(await saveError(save(treasurer, "constructor", {}))).toMatchObject({ reason: "unknown" });
    expect(await getSetting(clubId, "payments.credentials")).toEqual({});
  });

  it("puts Payments in the treasurer's menu and not in a member's", async () => {
    expect((await withClub(clubId, (tx) => menuFor(tx, treasurer))).map((item) => item.href)).toContain("/admin/payments");
    expect((await withClub(clubId, (tx) => menuFor(tx, member))).map((item) => item.href)).not.toContain("/admin/payments");
  });

  it("refuses the treasurer while the finance module is off", async () => {
    await withClub(clubId, (tx) => setModuleEnabled(tx, "system", "finance", false));
    try {
      expect(await saveError(save(treasurer, "stripe", { secretKey: SECRET_KEY, webhookSecret: WEBHOOK_SECRET }))).toMatchObject({ reason: "forbidden" });
      expect(await testPaymentConnection(clubId, treasurer, "stripe", options)).toEqual({ ok: false, reason: "forbidden" });
      // The menu loses Payments too; the page answers 404 through the same permission check.
      expect((await withClub(clubId, (tx) => menuFor(tx, treasurer))).map((item) => item.href)).not.toContain("/admin/payments");
    } finally {
      await withClub(clubId, (tx) => setModuleEnabled(tx, "system", "finance", true));
    }
  });
});

describe("testing the connection", () => {
  const saveStripe = () => save(treasurer, "stripe", { secretKey: SECRET_KEY, webhookSecret: WEBHOOK_SECRET });

  it("says Stripe accepted the saved keys", async () => {
    await saveStripe();
    expect(await testPaymentConnection(clubId, treasurer, "stripe", options)).toEqual({ ok: true });
    expect(calls).toBe(1);
  });

  it("says Stripe refused a key it doesn't accept or that lacks permission", async () => {
    await saveStripe();
    balanceStatus = 401;
    expect(await testPaymentConnection(clubId, treasurer, "stripe", options)).toEqual({ ok: false, reason: "rejected" });
    balanceStatus = 403;
    expect(await testPaymentConnection(clubId, treasurer, "stripe", options)).toEqual({ ok: false, reason: "rejected" });
  });

  it("says Stripe couldn't be reached", async () => {
    await saveStripe();
    balanceStatus = 503;
    expect(await testPaymentConnection(clubId, treasurer, "stripe", options)).toEqual({ ok: false, reason: "unreachable" });
    setStripeEndpointForTests({ host: "127.0.0.1", port: 9, protocol: "http" });
    try {
      expect(await testPaymentConnection(clubId, treasurer, "stripe", options)).toEqual({ ok: false, reason: "unreachable" });
    } finally {
      setStripeEndpointForTests({ host: "127.0.0.1", port: (server.address() as AddressInfo).port, protocol: "http" });
    }
  });

  it("tells another error from Stripe apart from one it couldn't be reached for", async () => {
    await saveStripe();
    balanceStatus = 400;
    expect(await testPaymentConnection(clubId, treasurer, "stripe", options)).toEqual({ ok: false, reason: "failed" });
    balanceStatus = 429;
    expect(await testPaymentConnection(clubId, treasurer, "stripe", options)).toEqual({ ok: false, reason: "failed" });
  });

  it("asks for the keys first, calling nothing, when a key isn't saved", async () => {
    expect(await testPaymentConnection(clubId, treasurer, "stripe", options)).toEqual({ ok: false, reason: "notSaved" });
    expect(calls).toBe(0);
  });

  it("refuses someone without finance.post and an unknown processor", async () => {
    await saveStripe();
    expect(await testPaymentConnection(clubId, member, "stripe", options)).toEqual({ ok: false, reason: "forbidden" });
    expect(await testPaymentConnection(clubId, treasurer, "square", options)).toEqual({ ok: false, reason: "unknown" });
    expect(calls).toBe(0);
  });
});

describe("fee guidance", () => {
  it("has an entry for Stripe, Square and PayPal with an https source and a date, and no figure", () => {
    expect(feeGuidance.map((entry) => entry.provider)).toEqual(["stripe", "square", "paypal"]);
    for (const entry of feeGuidance) {
      expect(entry.source).toMatch(/^https:\/\//);
      expect(entry.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    expect(JSON.stringify(feeData)).not.toMatch(/%|\$|\d+\.\d+/);
  });
});

describe("a key with choices", () => {
  it("returns the saved choice, and never a secret key", async () => {
    const paypal = { clientId: "SAMPLE-client-id-N0CALL", clientSecret: "SAMPLE-client-secret-N0CALL", webhookId: "1SAMPLE0WEBHOOK0ID", environment: "sandbox" };
    await withClub(clubId, (tx) => savePaymentCredentials(tx, clubId, treasurer, "paypal", paypal, { providers: { paypal: paypalProvider } }));
    const view = await withClub(clubId, (tx) => readPaymentSettings(tx, clubId, { providers: { paypal: paypalProvider } }));
    expect(view.providers[0]?.fields).toEqual([
      { key: "clientId", saved: true, secret: true },
      { key: "clientSecret", saved: true, secret: true },
      { key: "webhookId", saved: true, secret: true },
      { key: "environment", saved: true, secret: false, choices: ["live", "sandbox"], value: "sandbox" },
    ]);
    expect(JSON.stringify(view)).not.toContain("SAMPLE-client");
    await setSetting(clubId, "payments.credentials", {});
  });
});

describe("the instructions for paying by hand", () => {
  const saveText = (personId: string, text: string) => withClub(clubId, (tx) => saveManualInstructions(tx, clubId, personId, text));
  const textAudits = async () => (await audits()).filter((entry) => entry.targetId === "payments.manualInstructions");

  it("saves the text trimmed, audited with the person and its value, and an unchanged save writes nothing", async () => {
    await saveText(treasurer, "  Zelle to treasurer@example.org.  ");
    expect((await read()).manualInstructions).toBe("Zelle to treasurer@example.org.");
    const [entry] = await textAudits();
    expect(entry).toMatchObject({ actor: treasurer, after: { value: "Zelle to treasurer@example.org." } });
    await saveText(treasurer, "Zelle to treasurer@example.org.");
    expect(await textAudits()).toHaveLength(1);
  });

  it("refuses text over 2,000 characters and anyone without finance.post, saving nothing", async () => {
    expect(await saveError(saveText(treasurer, "x".repeat(2001)))).toMatchObject({ reason: "invalid", fields: ["manualInstructions"] });
    expect(await saveError(saveText(member, "Pay me instead."))).toMatchObject({ reason: "forbidden" });
    expect((await read()).manualInstructions).toBe("Zelle to treasurer@example.org.");
  });
});

describe("the positions told about payments", () => {
  const list = () => withClub(clubId, (tx) => readNoticePositions(tx, clubId));
  const save = (personId: string, ids: string[]) => withClub(clubId, (tx) => saveNoticePositions(tx, clubId, personId, ids));
  const positionAudits = async () => (await audits()).filter((entry) => entry.targetId === "payments.noticePositions");

  it("lists the club's positions, the Treasurer chosen by default, and saves the ticked ones by name", async () => {
    const [treasurerId, secretaryId] = await withClub(clubId, async (tx) => [await createPosition(tx, "system", "Treasurer"), await createPosition(tx, "system", "Secretary")]);
    expect(await list()).toEqual([
      { id: secretaryId, name: "Secretary", chosen: false },
      { id: treasurerId, name: "Treasurer", chosen: true },
    ]);
    await save(treasurer, [secretaryId!, treasurerId!]);
    expect(await getSetting(clubId, "payments.noticePositions")).toEqual(["Secretary", "Treasurer"]);
    expect(await positionAudits()).toHaveLength(1);
    expect((await positionAudits())[0]).toMatchObject({ actor: treasurer, after: { value: ["Secretary", "Treasurer"] } });
    await save(treasurer, [treasurerId!, secretaryId!]);
    expect(await positionAudits()).toHaveLength(1);
    // Clearing every box turns payment emails off.
    await save(treasurer, []);
    expect(await getSetting(clubId, "payments.noticePositions")).toEqual([]);
  });

  it("refuses a position that isn't the club's and anyone without finance.post, saving nothing", async () => {
    expect(await saveError(save(treasurer, [randomUUID()]))).toMatchObject({ reason: "invalid", fields: ["noticePositions"] });
    expect(await saveError(save(member, []))).toMatchObject({ reason: "forbidden" });
    expect(await getSetting(clubId, "payments.noticePositions")).toEqual([]);
  });
});
