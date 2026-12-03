import { z } from "zod";

export const registrationSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(254),
  password: z.string().min(10).max(128).regex(/[a-z]/).regex(/[A-Z]/).regex(/[0-9]/),
  confirmPassword: z.string().min(10).max(128),
  country: z.string().trim().length(2).optional(),
  state: z.string().trim().max(100).optional(),
  district: z.string().trim().max(100).optional(),
  marketingEmailsEnabled: z.boolean().default(true),
  accountType: z.enum(["CUSTOMER", "AFFILIATE"]).default("CUSTOMER"),
  callbackUrl: z.string().max(200).optional()
}).refine((value) => value.password === value.confirmPassword, { path: ["confirmPassword"], message: "Passwords do not match." });
