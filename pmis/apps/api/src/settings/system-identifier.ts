/**
 * The one internal code identifier of the system. The footer, web and API read it from here
 * (web through the byte-identical shared twin in pmis/packages/contracts); the database does
 * not store it and the API fills it in on read. It is not the display name (ui.product_name),
 * not the visible brand, not the code path, and never a customer setting: it cannot be changed
 * through Settings, the API, or the database.
 */
export const SYSTEM_IDENTIFIER = 'Sham' as const;
export type SystemIdentifier = typeof SYSTEM_IDENTIFIER;
