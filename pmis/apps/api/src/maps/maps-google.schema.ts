import { z } from "zod";

const num = (lo: number, hi: number) => z.string().regex(/^-?\d{1,3}(\.\d{1,10})?$/).transform(Number).pipe(z.number().min(lo).max(hi));
const text = z.string().trim().min(1).max(200);
const session = z.string().uuid().optional();

/** GET /maps/google/geocode?q= (MAPS-GOOGLE-PROVIDER, migration 8900). */
export const geocodeQuerySchema = z.object({ q: text }).strict();
/** GET /maps/google/reverse?lat=&lon= */
export const reverseQuerySchema = z.object({ lat: num(-90, 90), lon: num(-180, 180) }).strict();
/** GET /maps/google/places/autocomplete?q=&session=&lat=&lon= (a session token groups the keystrokes and the one details call into one billed session). */
export const autocompleteQuerySchema = z.object({ q: text, session, lat: num(-90, 90).optional(), lon: num(-180, 180).optional() }).strict();
/** GET /maps/google/places/:placeId?session= */
export const placeParamSchema = z.object({ placeId: z.string().regex(/^[A-Za-z0-9_-]{10,300}$/) }).strict();
export const placeQuerySchema = z.object({ session }).strict();
/** GET /maps/google/route?points=lat,lon;lat,lon;... (2 to 27 points, the first is the start and the last the end). */
export const routeQuerySchema = z
  .object({
    points: z
      .string()
      .regex(/^-?\d{1,3}(\.\d{1,10})?,-?\d{1,3}(\.\d{1,10})?(;-?\d{1,3}(\.\d{1,10})?,-?\d{1,3}(\.\d{1,10})?){1,26}$/)
      .transform((v) => v.split(";").map((p) => { const [lat, lon] = p.split(",").map(Number); return { lat: lat as number, lon: lon as number }; }))
      .pipe(z.array(z.object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180) })).min(2).max(27)),
  })
  .strict();
/** GET /maps/google/tiles/:layer/:z/:x/:y */
export const tileParamSchema = z
  .object({
    layer: z.enum(["roadmap", "satellite"]),
    z: z.string().regex(/^\d{1,2}$/).transform(Number).pipe(z.number().int().min(0).max(22)),
    x: z.string().regex(/^\d{1,8}$/).transform(Number),
    y: z.string().regex(/^\d{1,8}$/).transform(Number),
  })
  .strict()
  .refine((v) => v.x < 2 ** v.z && v.y < 2 ** v.z, { message: "Tile outside the map." });
