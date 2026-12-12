import { z } from "zod";

const item = z
  .object({
    enabled: z.boolean(),
    green: z.number().finite(),
    amber: z.number().finite(),
  })
  .strict();

/** PUT /settings/rag-thresholds body (contract 0.15.4918, ENG-19). One entry per catalogue context; the database checks the ranges and the order again. */
export const ragThresholdsPutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    items: z.record(z.string().max(61), item),
  })
  .strict();
