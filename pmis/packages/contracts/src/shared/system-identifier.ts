/**
 * The one internal code identifier of the system. The footer, web and API read it from here
 * (web through the byte-identical shared twin in pmis/packages/contracts); the database does
 * not store it and the API fills it in on read. It is not the display name (ui.product_name),
 * not the visible brand, not the code path, and never a customer setting: it cannot be changed
 * through Settings, the API, or the database.
 */
export const SYSTEM_IDENTIFIER = 'Sham' as const;
export type SystemIdentifier = typeof SYSTEM_IDENTIFIER;

/**
 * The one prefix family of the system, derived from the identifier above:
 * environment variables read `SHAM_…`, request headers read `x-sham-…`,
 * browser storage keys read `sham.…` and cookies read `sham_…`. New writes
 * always carry these prefixes. Readers also accept the alternate prefix of
 * an upgraded install (`PMIS_…`, `x-pmis-…`, `pmis.…`, `pmis_…`, and the
 * integration headers `x-gsdn-…`) so an existing deployment keeps working;
 * the alternate names are read-only compatibility, never written.
 */
export const SYSTEM_ENV_PREFIX = 'SHAM_' as const;
export const SYSTEM_HEADER_PREFIX = 'x-sham-' as const;
export const SYSTEM_STORAGE_PREFIX = 'sham.' as const;
export const SYSTEM_COOKIE_PREFIX = 'sham_' as const;
