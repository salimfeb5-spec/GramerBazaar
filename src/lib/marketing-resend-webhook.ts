import { Webhook } from "svix";
import { z } from "zod";

const eventTypes = ["email.delivered", "email.opened", "email.clicked", "email.bounced", "email.complained"] as const;
const eventSchema = z.object({
  type: z.enum(eventTypes),
  created_at: z.iso.datetime({ offset: true }),
  data: z.object({
    email_id: z.string().min(1).max(256),
    tags: z.object({ marketing_email_id: z.string().regex(/^[a-zA-Z0-9_-]{1,256}$/) }).optional()
  })
});

export function verifyResendWebhook(payload: string, headers: Headers, secret: string): unknown {
  const id = headers.get("svix-id");
  const timestamp = headers.get("svix-timestamp");
  const signature = headers.get("svix-signature");
  if (!id || !timestamp || !signature) throw new Error("Missing webhook signature headers.");
  return new Webhook(secret).verify(payload, {
    "svix-id": id, "svix-timestamp": timestamp, "svix-signature": signature
  });
}

export function parseResendMarketingEvent(payload: unknown) {
  return eventSchema.safeParse(payload);
}

export function isResendMarketingEventType(payload: unknown) {
  const parsed = z.object({ type: z.string() }).safeParse(payload);
  return parsed.success && eventTypes.some((type) => type === parsed.data.type);
}
