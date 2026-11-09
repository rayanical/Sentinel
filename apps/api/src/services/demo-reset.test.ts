import { describe, expect, test } from "bun:test";
import { SessionNotActiveError } from "eve/sessions";
import {
  endRecordedTelegramSession,
  planDemoBatchDeletion,
} from "./demo-reset";

describe("simulator reset batch scope", () => {
  test("deletes only batches whose every transaction is simulator-owned", () => {
    const plan = planDemoBatchDeletion(
      [
        { batch_id: "demo-batch", transaction_id: "demo-tx" },
        { batch_id: "demo-batch", transaction_id: "demo-tx-2" },
      ],
      new Set(["demo-tx", "demo-tx-2"]),
    );
    expect(plan).toEqual({
      batchIds: ["demo-batch"],
      mixedBatchIds: [],
    });
  });

  test("protects batches that contain unrelated or unknown transactions", () => {
    const plan = planDemoBatchDeletion(
      [
        { batch_id: "mixed", transaction_id: "demo-tx" },
        { batch_id: "mixed", transaction_id: "other-tx" },
        { batch_id: "mixed", transaction_id: null },
      ],
      new Set(["demo-tx"]),
    );
    expect(plan).toEqual({
      batchIds: ["mixed"],
      mixedBatchIds: ["mixed"],
    });
  });
});

describe("simulator reset Telegram session", () => {
  test("ends the recorded session and leaves other metadata alone", async () => {
    const metadata = {
      nativeTelegramSession: { version: 1, sessionId: "session-1" },
      other: "retained",
    };
    const ended: string[] = [];
    expect(
      await endRecordedTelegramSession(metadata, async (id) => {
        ended.push(id);
        return true;
      }),
    ).toBe(true);
    expect(ended).toEqual(["session-1"]);
    expect(metadata.other).toBe("retained");
  });

  test("allows a linked chat with no recorded session", async () => {
    expect(
      await endRecordedTelegramSession({}, async () => {
        throw new Error("unexpected");
      }),
    ).toBe(false);
  });

  test("accepts an already ended session but rejects a session not ready", async () => {
    const metadata = {
      nativeTelegramSession: { version: 1, sessionId: "session" },
    };
    expect(
      await endRecordedTelegramSession(metadata, async () => {
        throw new SessionNotActiveError();
      }),
    ).toBe(true);
    await expect(
      endRecordedTelegramSession(metadata, async () => {
        throw new SessionNotActiveError({ retryable: true });
      }),
    ).rejects.toThrow();
  });

  test("fails closed for malformed or unsuccessfully ended sessions", async () => {
    await expect(
      endRecordedTelegramSession(
        { nativeTelegramSession: { version: 2, sessionId: "session" } },
        async () => true,
      ),
    ).rejects.toThrow();
    await expect(
      endRecordedTelegramSession(
        { nativeTelegramSession: { version: 1, sessionId: "session" } },
        async () => false,
      ),
    ).rejects.toThrow();
  });
});
