import { Hono } from "hono";
import { auditMiddleware } from "./middleware/audit";
import { authMiddleware } from "./middleware/auth";
import { rateLimitMiddleware } from "./middleware/rate-limit";
import { agentRoutes } from "./routes/agent";
import { healthRoutes } from "./routes/health";
import { plaidRoutes } from "./routes/plaid";
import { telegramApiRoutes, telegramWebhookRoutes } from "./routes/telegram";
import { transactionRoutes } from "./routes/transactions";
import { userContextRoutes } from "./routes/user-context";
import type { ApiEnv } from "./types";

export const app = new Hono<ApiEnv>();

app.use("*", auditMiddleware);
app.use("/v1/*", rateLimitMiddleware);
app.use("/v1/*", authMiddleware);

app.route("/", healthRoutes);
app.route("/v1/plaid", plaidRoutes);
app.route("/v1/transactions", transactionRoutes);
app.route("/v1/user-context", userContextRoutes);
app.route("/v1/agent", agentRoutes);
app.route("/v1/telegram", telegramApiRoutes);
app.route("/webhooks/telegram", telegramWebhookRoutes);

if (import.meta.main) {
  const port = Number(process.env.PORT ?? 8787);
  Bun.serve({
    port,
    fetch: app.fetch,
  });
  console.log(`sentinel-api listening on http://localhost:${port}`);
}
