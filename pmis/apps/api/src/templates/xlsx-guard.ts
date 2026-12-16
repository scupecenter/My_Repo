/**
 * The one xlsx guard lives in the import engine (`imports/xlsx-guard.ts`, items 4-9): every surface —
 * template imports, Master import, staff registry, client-setup migration — passes the same allowlist,
 * XXE, duplicate-part and limits checks. This path stays as a re-export so existing imports keep working
 * without a second copy of the guard.
 */
export * from '../imports/xlsx-guard';
