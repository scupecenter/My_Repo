import { z } from "zod";

const reason = z.string().trim().min(3).max(1000);

/** PUT /settings/calendar-sync (contract 0.15.1620). */
export const calendarSyncPutSchema = z
  .object({
    reason,
    enabled: z.boolean(),
    poll_minutes: z.number().int().min(5).max(1440),
    push: z.boolean(),
    pull: z.boolean(),
    pull_days: z.number().int().min(1).max(365),
    meetings: z.boolean(), // copy Connect meetings (timed, with invitees on the organizer copy)
    invitees: z.boolean(), // send the provider invite to the meeting participants
    reminder_minutes: z.number().int().min(-1).max(10080), // -1 = no reminder
  })
  .strict();

/** PUT /settings/calendar-sync/apps/:provider. The secret is encrypted before it is stored and never returned. */
export const calendarSyncAppSchema = z
  .object({ reason, client_id: z.string().trim().min(3).max(300), client_secret: z.string().min(3).max(500) })
  .strict();

export const calendarSyncClearSchema = z.object({ reason }).strict();

export const calendarProviderSchema = z.enum(["google", "microsoft"]);

export const calendarEventsQuerySchema = z
  .object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() })
  .strict();
