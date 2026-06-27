import { parseServerEnv } from "@sentinel/config";
import type {
  AgentRespondRequest,
  AgentRespondResponse,
} from "@sentinel/schemas";
import { Client } from "eve/client";

const EVE_RESPONSE_TIMEOUT_MS = 15_000;

interface EveTurnResult {
  message: string | undefined;
  sessionId: string;
  status: "completed" | "failed" | "waiting";
}

type EveSessionState = NonNullable<AgentRespondRequest["eveSessionState"]>;

export interface EveClient {
  session(state?: EveSessionState): {
    readonly state: EveSessionState;
    send(input: { message: string; signal: AbortSignal }): Promise<{
      result(): Promise<EveTurnResult>;
    }>;
  };
}

function createEveClient(): EveClient {
  const env = parseServerEnv(process.env);
  return new Client({ host: env.EVE_AGENT_URL });
}

export async function respondToAgentMessage(
  input: AgentRespondRequest,
  client: EveClient = createEveClient(),
): Promise<AgentRespondResponse> {
  try {
    const session = client.session(input.eveSessionState);
    const response = await session.send({
      message: input.messageText,
      signal: AbortSignal.timeout(EVE_RESPONSE_TIMEOUT_MS),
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
  }
}
