import { Prisma } from '../generated/prisma/client';
import type { DbService } from '../db/db.service';

/** The display name of the workspace (setting ui.product_name, Settings > Identity). Its code default. */
export const DEFAULT_PRODUCT_NAME = 'Telecom Site Delivery Workspace';

/** A display name safe to show in an authenticator app or a passkey prompt: trimmed, no control characters, bounded. */
export function cleanProductName(raw: unknown): string {
  const name = typeof raw === 'string' ? raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).trim() : '';
  return name.length >= 2 ? name : DEFAULT_PRODUCT_NAME;
}

/**
 * The current display name, read through the same public door the sign-in page and the manifest use
 * (ui_product_name_public). Every surface that names the workspace to a person reads it from here, so the
 * name an admin sets in Settings > Identity is the name everywhere. A failed read falls back to the default.
 */
export async function productName(db: DbService): Promise<string> {
  try {
    const rows = await db.tx.$queryRaw<{ r: { name?: unknown } }[]>(Prisma.sql`SELECT ui_product_name_public() AS r`);
    return cleanProductName(rows[0]?.r?.name);
  } catch {
    return DEFAULT_PRODUCT_NAME;
  }
}
