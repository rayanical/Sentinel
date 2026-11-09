import { Hono } from "hono";
import { cors } from "hono/cors";
import { auditMiddleware } from "./middleware/audit";
import { authMiddleware } from "./middleware/auth";
import { rateLimitMiddleware } from "./middleware/rate-limit";
import { activityRoutes } from "./routes/activity";
import { agentRoutes } from "./routes/agent";
import { demoTransactionRoutes } from "./routes/demo-transactions";
import { healthRoutes } from "./routes/health";
import { integrationRoutes } from "./routes/integrations";
import { internalCalendarRoutes } from "./routes/internal-calendar";
import { internalGmailRoutes } from "./routes/internal-gmail";
import { internalInvestigationRoutes } from "./routes/internal-investigations";
import { internalResearchRoutes } from "./routes/internal-research";
import { internalTransactionRoutes } from "./routes/internal-transactions";
import { plaidRoutes } from "./routes/plaid";
import {
  plaidWebhookProcessorRoutes,
  plaidWebhookRoutes,
} from "./routes/plaid-webhooks";
import { profileRoutes } from "./routes/profile";
import { telegramApiRoutes } from "./routes/telegram";
import { transactionRoutes } from "./routes/transactions";
import { userContextRoutes } from "./routes/user-context";
import {
  walletTelemetryApiRoutes,
  walletTelemetryWebhookRoutes,
} from "./routes/wallet-telemetry";
import { drainInvestigationReminders } from "./services/investigation-reminders";
import {
  drainPlaidBaselineSyncs,
  getPlaidErrorCode,
  getPlaidErrorMessage,
} from "./services/plaid-transaction-sync";
import { drainPlaidWebhookEvents } from "./services/plaid-webhooks";
import { drainProactiveInvestigations } from "./services/proactive-investigations";
import type { ApiEnv } from "./types";

export const app = new Hono<ApiEnv>();

app.use("*", auditMiddleware);
app.use(
  "/v1/*",
  cors({
    allowHeaders: ["Authorization", "Content-Type"],
    allowMethods: ["DELETE", "GET", "PATCH", "POST", "OPTIONS"],
    maxAge: 600,
    origin: ["http://localhost:3000", "http://127.0.0.1:3000"],
  }),
);
app.use("/v1/*", rateLimitMiddleware);
app.use("/v1/*", authMiddleware);

app.route("/", healthRoutes);
app.route("/v1/plaid", plaidRoutes);
app.route("/v1/profile", profileRoutes);
app.route("/v1/activity", activityRoutes);
app.route("/v1/integrations", integrationRoutes);
app.route("/v1/transactions", transactionRoutes);
app.route("/v1/user-context", userContextRoutes);
app.route("/v1/wallet", walletTelemetryApiRoutes);
app.route("/v1/agent", agentRoutes);
app.route("/v1/telegram", telegramApiRoutes);
app.route("/webhooks/plaid", plaidWebhookRoutes);
app.route("/webhooks/wallet", demoTransactionRoutes);
app.route("/webhooks/wallet", walletTelemetryWebhookRoutes);
app.route("/internal/plaid/webhooks/process", plaidWebhookProcessorRoutes);
app.route("/internal/calendar", internalCalendarRoutes);
app.route("/internal/gmail", internalGmailRoutes);
app.route("/internal/investigations", internalInvestigationRoutes);
app.route("/internal/research", internalResearchRoutes);
app.route("/internal/transactions", internalTransactionRoutes);

app.onError((error, c) => {
  const plaidErrorCode = getPlaidErrorCode(error);

  console.error("API request failed", { error, path: c.req.path });

  if (plaidErrorCode) {
    return c.json(
      {
        error: "plaid_request_failed",
        message:
          getPlaidErrorMessage(error) ??
          "Plaid could not complete the request.",
        plaidErrorCode,
      },
      502,
    );
  }

  return c.json({ error: "internal_server_error" }, 500);
});

if (import.meta.main) {
  const port = Number(process.env.PORT ?? 8787);
  Bun.serve({
    port,
    fetch: app.fetch,
  });
  const drainTimer = setInterval(() => {
    void drainPlaidWebhookEvents()
      .then(() => drainPlaidBaselineSyncs())
      .then(() => drainProactiveInvestigations())
      .then(() => drainInvestigationReminders())
      .catch((error) => {
        console.error("Scheduled durable work drain failed", { error });
      });
  }, 60_000);
  drainTimer.unref();
  console.log(`sentinel-api listening on http://localhost:${port}`);
}
