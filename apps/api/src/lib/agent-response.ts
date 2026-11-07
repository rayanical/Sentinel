import { parseServerEnv } from "@sentinel/config";
import { signAgentToken } from "@sentinel/core";
import type {
  AgentRespondRequest,
  AgentRespondResponse,
} from "@sentinel/schemas";
import { Client } from "eve/client";

interface EveTurnResult {
  message: string | undefined;
  sessionEnded?: boolean;
  sessionId: string;
  status: "awaiting-input" | "cancelled" | "completed" | "failed";
}

type EveSessionState = NonNullable<AgentRespondRequest["eveSessionState"]>;
type AgentTurnInput = AgentRespondRequest & {
  onSessionState?: (state: EveSessionState) => Promise<void>;
  userId: string;
};

let eveExecutionTail = Promise.resolve();

export interface EveClient {
  session(state?: EveSessionState): Promise<{
    readonly state: EveSessionState;
    send(input: { message: string; signal: AbortSignal }): Promise<{
      result(): Promise<EveTurnResult>;
    }>;
  }>;
}

async function createEveClient(userId: string): Promise<EveClient> {
  const env = parseServerEnv(process.env);
  if (!env.SENTINEL_AGENT_AUTH_SECRET)
    throw new Error("SENTINEL_AGENT_AUTH_SECRET is required");
  const secret = env.SENTINEL_AGENT_AUTH_SECRET;
  const client = new Client({
    auth: {
      bearer: () =>
        signAgentToken(
          { audience: "sentinel-eve", issuer: "sentinel-api", userId },
          secret,
        ),
    },
    baseUrl: env.EVE_AGENT_URL,
    redirect: "error",
  });
  return {
    async session(state) {
      const session =
        state?.sessionId && state.version === 1
          ? client.sessions.attach(state.sessionId, state)
          : (await client.sessions.create()).session;
      return {
        get state() {
          return session.state;
        },
        async send(input) {
          const delivery = await session.send(input.message, {
            signal: input.signal,
          });
          return {
            async result() {
              const result = await delivery.result();
              return {
                message: result.reply,
                sessionEnded: result.sessionEnded,
                sessionId: result.sessionId,
                status: result.status,
              };
            },
          };
        },
      };
    },
  };
}

export async function respondToFreshAgentSession(input: {
  messageText: string;
  userId: string;
}) {
  return respondToAgentMessage(input);
}

export async function respondToAgentMessage(
  input: AgentTurnInput,
  client?: EveClient,
): Promise<AgentRespondResponse> {
  const previousExecution = eveExecutionTail;
  let releaseExecution: () => void = () => undefined;
  eveExecutionTail = new Promise<void>((resolve) => {
    releaseExecution = resolve;
  });

  await previousExecution;
  try {
    const eveClient = client ?? (await createEveClient(input.userId));
    const session = await eveClient.session(input.eveSessionState);
    await input.onSessionState?.({ ...session.state, version: 1 });
    const response = await session.send({
      message: input.messageText,
      signal: new AbortController().signal,
    });
    const result = await response.result();
    const reply = result.message?.trim();

    if (result.status !== "completed") {
      throw new Error(`Eve delivery ended with status ${result.status}`);
    }

    if (!reply) {
      throw new Error("Eve completed without a final message");
    }

    return {
      eveSessionState: result.sessionEnded
        ? { streamIndex: 0, version: 1 }
        : { ...session.state, version: 1 },
      reply,
    };
  } catch (error) {
    throw new Error("Eve could not generate a Telegram response", {
      cause: error,
    });
  } finally {
    releaseExecution();
  }
}
