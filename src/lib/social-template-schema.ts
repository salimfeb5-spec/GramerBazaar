import { z } from "zod";

export const templateSchema = z.object({
  name: z.string().trim().min(2).max(80),
  kind: z.enum(["POST", "PRODUCT", "SALE"]),
  platform: z.enum(["ANY", "FACEBOOK_PAGE", "INSTAGRAM"]).default("ANY"),
  body: z.string().max(1800),
  hashtags: z.array(z.string().max(60)).max(40).default([]),
  isActive: z.boolean().optional()
}).strict();
