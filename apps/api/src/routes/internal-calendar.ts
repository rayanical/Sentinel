import {
  connectGoogleCalendarInputSchema,
  listCalendarEventsInputSchema,
} from "@sentinel/schemas";
import { Hono } from "hono";
import { createSupabaseServiceClient } from "../lib/supabase";
import { agentAuthMiddleware } from "../middleware/agent-auth";
import {
  classifyCalendarError,
  connectGoogleCalendar,
  listCalendarEvents,
} from "../services/calendar";
import type { ApiEnv } from "../types";

interface CalendarRouteDependencies {
  connect?: typeof connectGoogleCalendar;
  list?: typeof listCalendarEvents;
  createSupabase?: typeof createSupabaseServiceClient;
  timeoutMs?: number;
}

export function createInternalCalendarRoutes(
  dependencies: CalendarRouteDependencies = {},
) {
  const connect = dependencies.connect ?? connectGoogleCalendar;
  const list = dependencies.list ?? listCalendarEvents;
  const createSupabase =
    dependencies.createSupabase ?? createSupabaseServiceClient;
  const timeoutMs = dependencies.timeoutMs ?? 8_000;

  return new Hono<ApiEnv>()
    .use("*", agentAuthMiddleware)
    .post("/connect", async (c) => {
      const userId = c.get("userId");
      const sessionId = c.req.header("X-Eve-Session-Id") ?? "unknown";
      const started = performance.now();
      const supabase = createSupabase();
      try {
        connectGoogleCalendarInputSchema.parse(await c.req.json());
        const result = await withTimeout(() => connect(userId), timeoutMs);
        await audit(supabase, userId, "agent.tool.calendar_connect.completed", {
          operation: "connect",
          status: result.status,
          durationMs: Math.round(performance.now() - started),
          sessionId,
        });
        return c.json(result);
      } catch (error) {
        const failure = classifyCalendarError(error);
        const invalid = error instanceof Error && error.name === "ZodError";
        await audit(supabase, userId, "agent.tool.calendar_connect.failed", {
          operation: "connect",
          status: "failed",
          durationMs: Math.round(performance.now() - started),
          sessionId,
          failure: invalid ? "invalid_query" : failure,
        }).catch(() => undefined);
        return c.json(
          {
            error: "calendar_connect_failed",
            message: invalid
              ? "Calendar connection request is invalid"
              : "Google Calendar connection is temporarily unavailable",
          },
          invalid ? 400 : statusFor(failure),
        );
      }
    })
    .post("/events", async (c) => {
      const userId = c.get("userId");
      const sessionId = c.req.header("X-Eve-Session-Id") ?? "unknown";
      const started = performance.now();
      const supabase = createSupabase();
      try {
        const input = listCalendarEventsInputSchema.parse(await c.req.json());
        const result = await withTimeout(() => list(userId, input), timeoutMs);
        await audit(supabase, userId, "agent.tool.calendar_list.completed", {
          operation: "list",
          status: result.status,
          count: result.events.length,
          durationMs: Math.round(performance.now() - started),
          sessionId,
        });
        return c.json(result);
      } catch (error) {
        const failure = classifyCalendarError(error);
        const invalid = error instanceof Error && error.name === "ZodError";
        await audit(supabase, userId, "agent.tool.calendar_list.failed", {
          operation: "list",
          status: "failed",
          durationMs: Math.round(performance.now() - started),
          sessionId,
          failure: invalid ? "invalid_query" : failure,
        }).catch(() => undefined);
        return c.json(
          {
            error: "calendar_list_failed",
            message: invalid
              ? "Calendar query is invalid"
              : "Google Calendar is temporarily unavailable",
          },
          invalid ? 400 : statusFor(failure),
        );
      }
    });
}

function withTimeout<T>(operation: () => Promise<T>, timeoutMs: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    operation(),
    new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error("Calendar operation timed out")),
        timeoutMs,
      );
    }),
  ]).finally(() => clearTimeout(timer));
}

function statusFor(
  failure: ReturnType<typeof classifyCalendarError>,
): 429 | 503 {
  return failure === "rate_limited" ? 429 : 503;
}

async function audit(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  userId: string,
  action: string,
  metadata: Record<string, unknown>,
) {
  const { error } = await supabase.from("audit_logs").insert({
    action,
    entity_type: "calendar",
    metadata: metadata as never,
    user_id: userId,
  });
  if (error) throw error;
}

export const internalCalendarRoutes = createInternalCalendarRoutes();
