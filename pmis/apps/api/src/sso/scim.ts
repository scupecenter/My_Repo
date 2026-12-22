/**
 * SCIM 2.0 protocol parsing (architecture item 23): the one SCIM stack.
 * The RFC 7644 filter grammar is parsed by the SCIMMY library in
 * common/scim-filter (platform layer, so the external-integrations SCIM
 * door does not import this module and grow the import cycle); this file
 * is the sso stack's door to it.
 */
export { scimFilterUserName } from '../common/scim-filter';
