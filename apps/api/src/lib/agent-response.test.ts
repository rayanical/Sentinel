import { describe, expect, test } from "bun:test";
import { type EveClient, respondToAgentMessage } from "./agent-response";

function createClient(result: {
  message: string | undefined;
  sessionId: string;
  status: "completed" | "failed" | "waiting";
}) {
  const sentInputs: Array<{ message: string; signal: AbortSignal }> = [];
  const sessionStates: Array<
    | {
        continuationToken?: string;
        sessionId?: string;
        streamIndex: number;
      }
    | undefined
  > = [];
  let sessionCount = 0;
  const nextState = {
    continuationToken: "continuation-1",
    sessionId: result.sessionId,
    streamIndex: 12,
  };

  const client: EveClient = {
    session(state) {
      sessionCount += 1;
      sessionStates.push(state);
      return {
        state: nextState,
        async send(input) {
          sentInputs.push(input);
          return {
            async result() {
              return result;
            },
          };
        },
      };
    },
  };

  return {
    client,
    get sessionCount() {
      return sessionCount;
    },
    sessionStates,
    sentInputs,
  };
}

describe("respondToAgentMessage", () => {
  test("starts a fresh session and returns Eve's final message", async () => {
    const fake = createClient({
      message: "  Hey, how can I help?  ",
      sessionId: "eve-session-1",
      status: "waiting",
    });

    const first = await respondToAgentMessage(
      { messageText: "Hello", userId: "00000000-0000-4000-8000-000000000001" },
      fake.client,
    );
    const second = await respondToAgentMessage(
      {
        eveSessionState: first.eveSessionState,
        messageText: "Hello again",
        userId: "00000000-0000-4000-8000-000000000001",
      },
      fake.client,
    );

    expect(fake.sessionCount).toBe(2);
    expect(fake.sessionStates).toEqual([undefined, first.eveSessionState]);
    expect(fake.sentInputs.map(({ message }) => message)).toEqual([
      "Hello",
      "Hello again",
    ]);
    expect(fake.sentInputs[0]?.signal).toBeInstanceOf(AbortSignal);
    expect(first).toEqual({
      eveSessionState: {
        continuationToken: "continuation-1",
        sessionId: "eve-session-1",
        streamIndex: 12,
      },
      reply: "Hey, how can I help?",
    });
    expect(second.reply).toBe("Hey, how can I help?");
  });

  test("throws a useful error when Eve returns no final message", async () => {
    const fake = createClient({
      message: undefined,
      sessionId: "eve-session-2",
      status: "waiting",
    });

    await expect(
      respondToAgentMessage(
        {
          messageText: "Hello",
          userId: "00000000-0000-4000-8000-000000000001",
        },
        fake.client,
      ),
    ).rejects.toThrow("Eve could not generate a Telegram response");
  });

  test("throws a useful error when Eve fails the session", async () => {
    const fake = createClient({
      message: undefined,
      sessionId: "eve-session-3",
      status: "failed",
    });

    try {
      await respondToAgentMessage(
        {
          messageText: "Hello",
          userId: "00000000-0000-4000-8000-000000000001",
        },
        fake.client,
      );
      throw new Error("Expected responder to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe(
        "Eve could not generate a Telegram response",
      );
      expect((error as Error).cause).toBeInstanceOf(Error);
      expect(((error as Error).cause as Error).message).toContain("failed");
    }
  });
});
