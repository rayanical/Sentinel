import { describe, expect, test } from "bun:test";
import { DemoResetError } from "../services/demo-reset";
import { makeDemoTransactionRoutes } from "./demo-transactions";

describe("simulator reset endpoint", () => {
  test("passes the installation credential to the reset service", async () => {
    let received: unknown;
    const app = makeDemoTransactionRoutes(undefined, async (input) => {
      received = input;
      return {
        deleted: {
          transactions: 2,
          walletObservations: 1,
          investigations: 1,
          proactiveBatches: 1,
        },
      };
    });
    const response = await app.request("/installation/demo-reset", {
      method: "POST",
      headers: { authorization: "Bearer simulator-secret" },
    });
    expect(response.status).toBe(200);
    expect(received).toEqual({
      installationId: "installation",
      secret: "simulator-secret",
    });
    expect(await response.json()).toEqual({
      ok: true,
      deleted: {
        transactions: 2,
        walletObservations: 1,
        investigations: 1,
        proactiveBatches: 1,
      },
    });
  });

  test("requires credentials and refuses resets while work is active", async () => {
    const app = makeDemoTransactionRoutes(undefined, async () => {
      throw new DemoResetError("busy");
    });
    expect(
      (await app.request("/installation/demo-reset", { method: "POST" }))
        .status,
    ).toBe(401);
    const response = await app.request("/installation/demo-reset", {
      method: "POST",
      headers: { authorization: "Bearer simulator-secret" },
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "demo_reset_busy" });
  });
});
