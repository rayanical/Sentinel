import { expect, test } from "bun:test";
import { getDemoFixtureTimes } from "./demo-fixture-times";
import { projectGmailMessage } from "./gmail";
import { hashWalletSecret } from "./wallet-telemetry";

test("returns only matching fixture header dates for the installation owner", async () => {
  const before = { ...process.env };
  process.env.DEMO_TRANSACTIONS_ENABLED = "true";
  process.env.PLAID_ENV = "sandbox";
  try {
    const calls: string[] = [];
    const supabase = {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: {
                enabled: true,
                user_id: "owner",
                demo_secret_hash: hashWalletSecret("demo"),
              },
              error: null,
            }),
          }),
        }),
      }),
    } as never;
    const search: typeof import("./gmail").searchGmail = async (
      userId,
      input,
    ) => {
      calls.push(`${userId}:${input.query}`);
      const headerDate = input.query.includes("HM-804316")
        ? "2026-11-09T12:00:00.000Z"
        : "2026-11-09T12:15:00.000Z";
      const subject = input.query.includes("HM-804316")
        ? "Your Harbor Market receipt"
        : "Your Allbirds store receipt";
      const body = input.query.includes("HM-804316")
        ? "HM-804316"
        : "AB-582-019-463";
      return {
        provider: "gmail",
        status: "ok",
        messages: [
          {
            messageId: "1",
            subject,
            body,
            headerDate,
            to: [],
            cc: [],
            labels: [],
            attachments: [],
          },
        ],
      };
    };
    const times = await getDemoFixtureTimes({
      installationId: "installation",
      secret: "demo",
      supabase,
      search,
    });
    expect(times).toEqual({
      harbor: "2026-11-09T12:00:00.000Z",
      allbirds: "2026-11-09T12:15:00.000Z",
      united: "2026-11-09T12:15:00.000Z",
    });
    expect(calls).toHaveLength(3);
    expect(calls.every((call) => call.startsWith("owner:"))).toBe(true);
    await expect(
      getDemoFixtureTimes({
        installationId: "installation",
        secret: "shortcut",
        supabase,
        search,
      }),
    ).rejects.toMatchObject({ kind: "unauthorized" });
    expect(calls).toHaveLength(3);
    process.env.PLAID_ENV = "production";
    await expect(
      getDemoFixtureTimes({
        installationId: "installation",
        secret: "demo",
        supabase,
        search,
      }),
    ).rejects.toMatchObject({ kind: "unavailable" });
  } finally {
    for (const key of ["DEMO_TRANSACTIONS_ENABLED", "PLAID_ENV"]) {
      if (before[key] === undefined) delete process.env[key];
      else process.env[key] = before[key];
    }
  }
});

test("uses Gmail's message timestamp when a provider omits the Date header", async () => {
  const before = { ...process.env };
  process.env.DEMO_TRANSACTIONS_ENABLED = "true";
  process.env.PLAID_ENV = "sandbox";
  try {
    const supabase = {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: {
                enabled: true,
                user_id: "owner",
                demo_secret_hash: hashWalletSecret("demo"),
              },
              error: null,
            }),
          }),
        }),
      }),
    } as never;
    const search: typeof import("./gmail").searchGmail = async () => ({
      provider: "gmail",
      status: "ok",
      messages: [
        {
          messageId: "receipt",
          subject: "Your Harbor Market receipt",
          body: "Order number HM-804316",
          date: "2026-11-09T15:34:43.000Z",
          to: [],
          cc: [],
          labels: [],
          attachments: [],
        },
      ],
    });
    const times = await getDemoFixtureTimes({
      installationId: "installation",
      secret: "demo",
      supabase,
      search,
    });
    expect(times.harbor).toBe("2026-11-09T15:34:43.000Z");
  } finally {
    for (const key of ["DEMO_TRANSACTIONS_ENABLED", "PLAID_ENV"]) {
      if (before[key] === undefined) delete process.env[key];
      else process.env[key] = before[key];
    }
  }
});

test("Gmail projection preserves Date header separately from internal date", () => {
  const message = projectGmailMessage({
    id: "1",
    internalDate: "1700000000000",
    payload: {
      headers: [{ name: "Date", value: "Mon, 09 Nov 2026 12:00:00 +0000" }],
    },
  });
  expect(message?.headerDate).toBe("2026-11-09T12:00:00.000Z");
  expect(message?.date).toBe("2023-11-14T22:13:20.000Z");
});
