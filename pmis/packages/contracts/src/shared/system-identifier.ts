/**
 * The one identity registry of the system. `SYSTEM_IDENTIFIER` is the single
 * definition of the internal code identifier; it is never a visible name
 * (the only visible surface that reads it is the standard copyright footer
 * notice). The footer, web and API read it from here (web through the
 * byte-identical shared twin in pmis/packages/contracts); the database does
 * not store it and the API fills it in on read. It is not a customer
 * setting: it cannot be changed through Settings, the API, or the database.
 * The visible UI design (ui_brand, e.g. sapphire) is a separate design
 * profile, neither the identifier nor the display name.
 */
export const SYSTEM_IDENTIFIER = 'Sham' as const;
export type SystemIdentifier = typeof SYSTEM_IDENTIFIER;

/**
 * The default display name (setting ui.product_name): the neutral product
 * name shown on every visible surface. It is only the default — a manager
 * may set any display name in Settings > Identity, and that custom name is
 * never overwritten. It is deliberately not derived from the internal code
 * identifier: no visible surface carries the identifier.
 */
export const DEFAULT_DISPLAY_NAME = 'Workspace' as const;

/** What EPM stands for, spelled out at first mention on visible surfaces. */
export const EPM_EXPANSION = 'Enterprise Project Management (EPM)' as const;

/**
 * The prefix families of the system. Server environment variables keep the
 * internal identifier family (`SHAM_…`, read with the alternate `PMIS_…`
 * name on upgraded installs); every name that leaves the server — request
 * headers (`x-workspace-…`), browser storage keys (`workspace.…`) and
 * cookies (`workspace_…`) — carries the neutral product name, never the
 * internal identifier. Readers also accept the alternate prefix of an
 * upgraded install (`x-pmis-…`, `pmis.…`, `pmis_…`, and the integration
 * headers `x-gsdn-…`) so an existing deployment keeps working; the
 * alternate names are read-only compatibility, never written.
 */
export const SYSTEM_ENV_PREFIX = `${SYSTEM_IDENTIFIER.toUpperCase()}_` as `${Uppercase<SystemIdentifier>}_`;
export const SYSTEM_HEADER_PREFIX = 'x-workspace-' as const;
export const SYSTEM_STORAGE_PREFIX = 'workspace.' as const;
export const SYSTEM_COOKIE_PREFIX = 'workspace_' as const;
