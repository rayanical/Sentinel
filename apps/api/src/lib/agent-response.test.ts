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

  test("publishes session state before Eve begins tool work", async () => {
    const order: string[] = [];
    const fake = createClient({
      message: "Done",
      sessionId: "eve-session-progress",
      status: "waiting",
    });
    const originalSend = fake.client.session;
    fake.client.session = (state) => {
      const session = originalSend(state);
      return {
        ...session,
        async send(input) {
          order.push("send");
          return session.send(input);
        },
      };
    };

    await respondToAgentMessage(
      {
        messageText: "Check the latest news",
        onSessionState: async () => {
          order.push("state");
        },
        userId: "00000000-0000-4000-8000-000000000001",
      },
      fake.client,
    );

    expect(order).toEqual(["state", "send"]);
  });

  test("serializes concurrent Eve executions", async () => {
    const events: string[] = [];
    let releaseFirst: () => void = () => undefined;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const client = (label: string, gate?: Promise<void>): EveClient => ({
      session: () => ({
        state: {
          continuationToken: label,
          sessionId: label,
          streamIndex: 1,
        },
        async send() {
          events.push(`${label}:start`);
          await gate;
          events.push(`${label}:end`);
          return {
            async result() {
              return { message: label, sessionId: label, status: "waiting" };
            },
          };
        },
      }),
    });

    const first = respondToAgentMessage(
      { messageText: "first", userId: crypto.randomUUID() },
      client("first", firstGate),
    );
    await Promise.resolve();
    const second = respondToAgentMessage(
      { messageText: "second", userId: crypto.randomUUID() },
      client("second"),
    );
    await Bun.sleep(5);
    expect(events).toEqual(["first:start"]);

    releaseFirst();
    await Promise.all([first, second]);
    expect(events).toEqual([
      "first:start",
      "first:end",
      "second:start",
      "second:end",
    ]);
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
