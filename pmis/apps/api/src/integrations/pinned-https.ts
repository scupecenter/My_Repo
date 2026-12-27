/**
 * Compatibility re-export: the one pinned-https owner moved to common/ in
 * #4414 so observability can share it without an import cycle. Carriers that
 * still import integrations/pinned-https keep working whichever order they
 * merge in; new code imports common/pinned-https directly.
 */
export * from "../common/pinned-https";
