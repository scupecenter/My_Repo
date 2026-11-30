import { z } from "zod";

/** Body of PUT /me/screen-layouts/{screen}: the person's own table layout of one screen. The database checks the size and the screen key again. */
export const screenKeySchema = z.string().regex(/^[a-z][a-z0-9_-]{1,80}$/);

const strList = z.array(z.string().min(1).max(80)).max(200);
export const layoutBodySchema = z
  .object({
    layout: z
      .object({
        order: strList.optional(),
        hidden: strList.optional(),
        width: z.record(z.string().min(1).max(80), z.number().int().min(0).max(2000)).optional(),
        density: z.enum(["comfortable", "normal", "compact"]).optional(),
        display: z.record(z.string().max(40), z.union([z.string().max(40), z.boolean(), z.number()])).optional(),
      })
      .passthrough(),
  })
  .strict();
