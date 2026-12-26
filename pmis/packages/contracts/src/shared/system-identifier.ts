/**
 * The one identity registry of the system. `SYSTEM_IDENTIFIER` is the single
 * definition of the internal code identifier; every derived name below is
 * computed from it, never typed again. The footer, web and API read it from
 * here (web through the byte-identical shared twin in pmis/packages/contracts);
 * the database does not store it and the API fills it in on read. It is not a
 * customer setting: it cannot be changed through Settings, the API, or the
 * database. The visible UI design (ui_brand, e.g. sapphire) is a separate
 * design profile, neither the identifier nor the display name.
 */
export const SYSTEM_IDENTIFIER = 'Sham' as const;
export type SystemIdentifier = typeof SYSTEM_IDENTIFIER;

/** Lowercase form of the identifier, derived once for prefixes and paths. */
export const SYSTEM_IDENTIFIER_LOWER = SYSTEM_IDENTIFIER.toLowerCase() as Lowercase<SystemIdentifier>;

/**
 * The default display name (setting ui.product_name): the visible product
 * name, never the internal code identifier. It is only the default — a
 * manager may set any display name in Settings > Identity, and that custom
 * name is never overwritten.
 */
export const DEFAULT_DISPLAY_NAME = 'Telecom Asset Lifecycle Management (ALM) Platform' as const;

/** What ALM stands for, spelled out at first mention on visible surfaces. */
export const ALM_EXPANSION = 'Asset Lifecycle Management (ALM)' as const;

/**
 * Deprecated alias kept only so existing imports keep compiling while callers
 * move to ALM_EXPANSION. It carries the ALM wording, never the old product name.
 */
export const EPM_EXPANSION = ALM_EXPANSION;

/**
 * The one prefix family of the system, derived from the identifier above:
 * environment variables read `SHAM_…`, request headers read `x-sham-…`,
 * browser storage keys read `sham.…` and cookies read `sham_…`. New writes
 * always carry these prefixes. Readers also accept the alternate prefix of
 * an upgraded install (`PMIS_…`, `x-pmis-…`, `pmis.…`, `pmis_…`, and the
 * integration headers `x-gsdn-…`) so an existing deployment keeps working;
 * the alternate names are read-only compatibility, never written.
 */
export const SYSTEM_ENV_PREFIX = `${SYSTEM_IDENTIFIER.toUpperCase()}_` as `${Uppercase<SystemIdentifier>}_`;
export const SYSTEM_HEADER_PREFIX = `x-${SYSTEM_IDENTIFIER_LOWER}-` as const;
export const SYSTEM_STORAGE_PREFIX = `${SYSTEM_IDENTIFIER_LOWER}.` as const;
export const SYSTEM_COOKIE_PREFIX = `${SYSTEM_IDENTIFIER_LOWER}_` as const;
