/**
 * Compatibility re-export: the one secret vault moved to common/ in #4414.
 * Carriers that still import integrations/framework/secret-vault keep
 * working whichever order they merge in; new code imports
 * common/secret-vault directly.
 */
export * from "../../common/secret-vault";
