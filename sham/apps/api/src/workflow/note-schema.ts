import { z } from 'zod';
import { viaSchema } from '../db/via';

/**
 * The one transition note body (jscpd wave 3): an optional note, the
 * via, and (Q131) the document slots a rejection names, exactly as
 * the register-record and task transitions each declared it.
 */
export const transitionNoteSchema = z
  .object({
    note: z.string().max(2000).optional(),
    via: viaSchema.optional(),
    rejected_slots: z.array(z.object({ slot_id: z.guid(), reason: z.string().trim().min(1).max(500) }).strict()).max(100).optional(),
  })
  .strict();
