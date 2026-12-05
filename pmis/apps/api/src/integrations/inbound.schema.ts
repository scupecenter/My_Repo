import { z } from "zod";

const reason = z.string().trim().min(3).max(1000);

/** PUT /settings/integrations/inbound/enabled (FT-06). */
export const inboundEnabledPutSchema = z.object({ reason, enabled: z.boolean() }).strict();

/** POST and PUT of a source. The secret is made by the server and shown once (on create, and on an update with rotate_secret). */
export const inboundSourceSchema = z
  .object({
    reason,
    label: z.string().trim().min(1).max(120),
    recipients: z.array(z.string().uuid()).min(1).max(20),
    link_path: z.string().trim().max(200).regex(/^\/[A-Za-z0-9/_.-]*$/, "A path inside the app, starting with /.").nullish(),
    active: z.boolean().default(true),
    rotate_secret: z.boolean().default(false),
  })
  .strict();

export const inboundArchiveSchema = z.object({ reason, archived: z.boolean().default(true) }).strict();

/** The body of an inbound call: a title and an optional message. Nothing else is read. */
export const inboundCallSchema = z.object({ title: z.string().trim().min(1).max(200), message: z.string().trim().max(1000).optional() }).passthrough();

export const INBOUND_WINDOW_S = 300;
export const INBOUND_PER_MINUTE = 60;
