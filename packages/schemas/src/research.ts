import { z } from "zod";

const searchOptionsSchema = z.object({
  maxResults: z.number().int().min(1).max(5).default(5),
  topic: z.enum(["finance", "general"]).default("finance"),
  timeRange: z.enum(["day", "week", "month", "year"]).optional(),
});

export const investigationResearchObjectiveSchema = z.enum([
  "merchant_legitimacy",
  "merchant_presence",
  "billing_conventions",
  "receipt_behavior",
  "institution_dispute_support",
  "merchant_refund_support",
]);

export const publicResearchInputSchema = z.discriminatedUnion("mode", [
  searchOptionsSchema
    .extend({
      mode: z.literal("general"),
      progressMessage: z.string().trim().min(1).max(160),
      query: z.string().trim().min(3).max(300),
    })
    .strict(),
  searchOptionsSchema
    .extend({
      mode: z.literal("investigation"),
      investigationId: z.uuid(),
      objective: investigationResearchObjectiveSchema,
    })
    .strict(),
]);

const publicUrlSchema = z
  .url()
  .refine((url) => url.startsWith("https://") || url.startsWith("http://"));

export const publicResearchOutputSchema = z.object({
  mode: z.enum(["general", "investigation"]),
  query: z.string().max(300),
  results: z
    .array(
      z.object({
        title: z.string().max(200),
        url: publicUrlSchema,
        snippet: z.string().max(1_200),
        score: z.number().min(0).max(1),
        publishedDate: z.string().optional(),
        sourceStatus: z.enum(["official", "unverified"]).optional(),
      }),
    )
    .max(5),
  supportEmailCandidates: z
    .array(
      z
        .object({
          email: z.email(),
          excerpt: z.string().max(300),
          sourceTitle: z.string().max(200),
          sourceUrl: publicUrlSchema,
          evidenceToken: z.string().min(1).max(4_096),
        })
        .strict(),
    )
    .max(10)
    .optional(),
});

export type PublicResearchInput = z.infer<typeof publicResearchInputSchema>;
export type PublicResearchOutput = z.infer<typeof publicResearchOutputSchema>;
export type InvestigationResearchObjective = z.infer<
  typeof investigationResearchObjectiveSchema
>;
