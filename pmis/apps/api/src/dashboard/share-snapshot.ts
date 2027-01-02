/**
 * Public share-link snapshot scrub (999686, Master item 179): the strict allowlist
 * filter applied before a snapshot is stored AND again before it is served.
 * Prices/costs/custody/margins and staff/contact details are dropped unless the
 * admin setting and the link both allow that category (allow_prices /
 * allow_contacts, both off by default). Internal identifiers, credentials and
 * navigation/AI affordances never ride a public snapshot: a public link is a
 * read-only restricted view, with no edit, search, internal navigation or Ask.
 */
export interface ShareScrubOptions {
  allowContacts: boolean;
  allowPrices: boolean;
}

const PRICE_KEY = /(price|cost|custody|margin|amount|budget|invoice|payment|salary|wage|rate_per|unit_rate|total_value|contract_value|advance|retention|penalt)/i;
const CONTACT_KEY = /(contact|email|phone|mobile|address|iban|bank|passport|national_id|employee|staff|person_name|display_name|created_by|updated_by|owner_name|assignee|manager_name)/i;
const ALWAYS_DROP = /(password|secret|token|api_?key|authorization|cookie|session|private_?key|user_id|actor_id|internal_url|edit_url|delete_url|ask|ai_|search_url)/i;

const MAX_DEPTH = 12;
const MAX_ARRAY = 2_147_483_647; // no array count cap in a share snapshot
const MAX_STRING = 20000;

function scrubShareSnapshot(value: unknown, opts: ShareScrubOptions, depth = 0): unknown {
  if (value === null || value === undefined) return value ?? null;
  if (typeof value === 'string') return value.slice(0, MAX_STRING);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (depth >= MAX_DEPTH) return null;
  if (Array.isArray(value)) return value.slice(0, MAX_ARRAY).map((v) => scrubShareSnapshot(v, opts, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (ALWAYS_DROP.test(k)) continue;
      if (!opts.allowPrices && PRICE_KEY.test(k)) continue;
      if (!opts.allowContacts && CONTACT_KEY.test(k)) continue;
      out[k] = scrubShareSnapshot(v, opts, depth + 1);
    }
    return out;
  }
  return null;
}

/** A snapshot object guaranteed to be a plain object for storage. */
export function scrubShareSnapshotObject(value: unknown, opts: ShareScrubOptions): Record<string, unknown> {
  const scrubbed = scrubShareSnapshot(value, opts);
  return scrubbed !== null && typeof scrubbed === 'object' && !Array.isArray(scrubbed)
    ? (scrubbed as Record<string, unknown>)
    : { value: scrubbed };
}
