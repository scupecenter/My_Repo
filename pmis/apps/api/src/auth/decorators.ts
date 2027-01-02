/** Request decorators are owned in common (they only read the auth context type) so other folders never import from auth; re-exported here so existing imports are unchanged. */
export * from '../common/decorators';
