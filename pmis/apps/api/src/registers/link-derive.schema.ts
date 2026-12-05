import { z } from 'zod';

const code = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
/** PUT /settings/register-link-derive body (contract 0.15.8020). The database checks every rule again against the declared links and the fields. */
export const linkDerivePutSchema = z.object({
  reason: z.string().trim().min(3).max(1000),
  rules: z.array(z.object({ register_key: code, field: code, from_field: code, to_field: code, enabled: z.boolean().optional() }).strict()).max(100),
}).strict();
