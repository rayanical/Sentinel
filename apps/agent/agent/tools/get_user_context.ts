import { userContextSchema } from "@sentinel/schemas";
import { defineTool } from "eve/tools";
import { z } from "zod";

export default defineTool({
  description:
    "Return known user context used to reason about financial events.",
  inputSchema: z.object({
    userId: z.string().min(1),
  }),
  async execute({ userId }) {
    return userContextSchema.parse({
      userId,
      homeCity: "Chicago",
      currentCity: "Chicago",
      travelMode: false,
      memory: [],
    });
  },
});
