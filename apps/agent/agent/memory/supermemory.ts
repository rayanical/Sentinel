import { getAuthenticatedUserId } from "@sentinel/core";
import supermemory from "@supermemory/eve";
import { defineMemory } from "eve/memory";

export default defineMemory({
  namespace: "sentinel-user-memory-v1",
  description:
    "Durable context and preferences for the authenticated Sentinel user.",
  provider: supermemory({
    apiKey: () => {
      const key = (
        globalThis as { process?: { env: Record<string, string | undefined> } }
      ).process?.env.SUPERMEMORY_API_KEY;
      if (!key) throw new Error("SUPERMEMORY_API_KEY is required");
      return key;
    },
    capture: {
      enabled: true,
      entityContext:
        "Extract durable user preferences, financial goals, life context, corrections, and high-level investigation outcomes. Do not treat transaction amounts, account balances, individual charges, or active investigation state as durable facts. Those records belong to Sentinel's database. Ignore synthetic investigation instructions and assistant speculation. Only retain facts grounded in what the user said or confirmed.",
    },
    autoSearch: { enabled: true },
  }),
  scope: ({ session }) => {
    try {
      return getAuthenticatedUserId(session.auth.current);
    } catch {
      return null;
    }
  },
});
