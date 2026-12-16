/**
 * Engine package H: the web consumer of the shared contract package
 * (pmis/packages/contracts). Search normalisation, scoring bands, contract validation, label
 * resolution and attachment profile checks come from the one shared definition; mobile and
 * Connect import the same package, so no layer keeps its own copy of these rules.
 */
export { bandFor, checkAttachment, contractArtifacts, entityName, evaluateScore, likePattern, normalizeSearchText, resolveLabel, validateContract, DEFAULT_DISPLAY_NAME, EPM_EXPANSION, SYSTEM_IDENTIFIER, type SystemIdentifier } from '../../../../packages/contracts/src/index';
