import { expect, test } from "bun:test";
import { DemoFixtureTimesError } from "../services/demo-fixture-times";
import { makeDemoTransactionRoutes } from "./demo-transactions";

test("fixture endpoint forwards the bearer secret and returns only times", async () => {
  let input: unknown;
  const app = makeDemoTransactionRoutes(undefined, undefined, async (value) => {
    input = value;
    return { harbor: "2026-11-09T12:00:00.000Z", allbirds: null, united: null };
  });
  expect(
    (await app.request("/installation/demo-fixture-times", { method: "POST" }))
      .status,
  ).toBe(401);
  const response = await app.request("/installation/demo-fixture-times", {
    method: "POST",
    headers: { authorization: "Bearer demo" },
  });
  expect(input).toEqual({ installationId: "installation", secret: "demo" });
  expect(await response.json()).toEqual({
    ok: true,
    times: { harbor: "2026-11-09T12:00:00.000Z", allbirds: null, united: null },
  });
});

test("fixture endpoint does not expose auth or provider failures", async () => {
  const app = makeDemoTransactionRoutes(undefined, undefined, async () => {
    throw new DemoFixtureTimesError("unauthorized");
  });
  const response = await app.request("/installation/demo-fixture-times", {
    method: "POST",
    headers: { authorization: "Bearer nope" },
  });
  expect(response.status).toBe(401);
  expect(await response.json()).toEqual({ error: "wallet_unauthorized" });
});
