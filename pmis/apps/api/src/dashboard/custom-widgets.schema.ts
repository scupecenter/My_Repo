import { z } from "zod";

const code = z.string().regex(/^custom_[0-9]{1,6}$/);

export const customWidgetSchema = z
  .object({
    code,
    name_en: z.string().trim().min(1).max(80),
    name_ar: z.string().trim().max(80).default(""),
    register_key: z.string().regex(/^[a-z][a-z0-9_]{0,60}$/),
    filter: z.unknown().optional(),
    measure: z.enum(["count", "share", "avg_days"]),
    date_from: z.string().max(80).nullish(),
    date_to: z.string().max(80).nullish(),
    chart: z.enum(["none", "bar", "donut", "list"]).default("none"),
  })
  .strict();

export const customWidgetsPutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    items: z.array(customWidgetSchema).max(30),
  })
  .strict();

export type CustomWidget = z.infer<typeof customWidgetSchema>;
