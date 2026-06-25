import {
  agentEventSchema,
  agentRespondRequestSchema,
  agentRespondResponseSchema,
} from "@sentinel/schemas";
import { Hono } from "hono";
import { respondToAgentMessage } from "../lib/agent-response";
import type { ApiEnv } from "../types";

const agentRouteRespondBodySchema = agentRespondRequestSchema.omit({
  userId: true,
});

export const agentRoutes = new Hono<ApiEnv>()
  .post("/events", async (c) => {
    const event = agentEventSchema.parse(await c.req.json());
    return c.json({ ok: true, event }, 202);
  })
  .post("/respond", async (c) => {
    const body = agentRouteRespondBodySchema.parse(await c.req.json());
    const response = await respondToAgentMessage({
      ...body,
      userId: c.get("userId"),
    });

    return c.json(agentRespondResponseSchema.parse(response));
  });
