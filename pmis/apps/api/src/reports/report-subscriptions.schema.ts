import { z } from 'zod';
import { parse } from '../common/zod';

/** C1-12 (migration 10303): self-subscribe to a scheduled report; unsubscribe from the mail. */

export const subscribeBodySchema = z.object({
  schedule_id: z.string().uuid(),
  channel: z.enum(['mail', 'in_app']).optional().default('mail'),
});

export const subscriptionActionSchema = z.object({
  action: z.enum(['pause', 'resume']),
});

export const unsubscribeBodySchema = z.object({
  action: z.enum(['unsubscribe', 'pause']),
});

export const mailFooterQuerySchema = z.object({
  schedule_id: z.string().uuid(),
  user_id: z.string().uuid(),
});

export function parseSubscribeBody(raw: unknown) { return parse(subscribeBodySchema, raw); }
export function parseSubscriptionAction(raw: unknown) { return parse(subscriptionActionSchema, raw); }
export function parseUnsubscribeBody(raw: unknown) { return parse(unsubscribeBodySchema, raw); }
export function parseMailFooterQuery(raw: unknown) { return parse(mailFooterQuerySchema, raw); }
