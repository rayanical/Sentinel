import { parseServerEnv } from "@sentinel/config";
import { signAgentToken } from "@sentinel/core";
import type {
  AgentRespondRequest,
  AgentRespondResponse,
} from "@sentinel/schemas";
import { Client } from "eve/client";

interface EveTurnResult {
  message: string | undefined;
  sessionId: string;
  status: "completed" | "failed" | "waiting";
}

type EveSessionState = NonNullable<AgentRespondRequest["eveSessionState"]>;
type AgentTurnInput = AgentRespondRequest & {
  onSessionState?: (state: EveSessionState) => Promise<void>;
  userId: string;
};

let eveExecutionTail = Promise.resolve();

export interface EveClient {
  session(state?: EveSessionState): {
    readonly state: EveSessionState;
    send(input: { message: string; signal: AbortSignal }): Promise<{
      result(): Promise<EveTurnResult>;
    }>;
  };
}

async function createEveClient(userId: string): Promise<EveClient> {
  const env = parseServerEnv(process.env);
  if (!env.SENTINEL_AGENT_AUTH_SECRET)
    throw new Error("SENTINEL_AGENT_AUTH_SECRET is required");
  const token = await signAgentToken(
    { audience: "sentinel-eve", issuer: "sentinel-api", userId },
    env.SENTINEL_AGENT_AUTH_SECRET,
  );
  return new Client({
    auth: { bearer: token },
    host: env.EVE_AGENT_URL,
    preserveCompletedSessions: true,
    redirect: "error",
  });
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
    const session = eveClient.session(input.eveSessionState);
    await input.onSessionState?.(session.state);
    const response = await session.send({
      message: input.messageText,
      signal: new AbortController().signal,
    });
    const result = await response.result();
    const reply = result.message?.trim();

    if (result.status !== "waiting") {
      throw new Error(`Eve session ended with status ${result.status}`);
    }

    if (!reply) {
      throw new Error("Eve completed without a final message");
    }

    return {
      eveSessionState: session.state,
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
