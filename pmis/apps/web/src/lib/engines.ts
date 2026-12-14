/**
 * Engine package H: the web consumer of the shared contract package
 * (pmis/packages/contracts). Search normalisation, scoring bands, contract validation, label
 * resolution and attachment profile checks come from the one shared definition; mobile and
 * Connect import the same package, so no layer keeps its own copy of these rules.
 */
export {
  ATTACHMENT_STATUSES,
  DEFAULT_SCORE_BANDS,
  RAG_VALUES,
  SEARCH_SCOPE_KINDS,
  bandFor,
  checkAttachment,
  contractArtifacts,
  entityName,
  evaluateScore,
  likePattern,
  normalizeSearchText,
  resolveLabel,
  validateContract,
} from '../../../../packages/contracts/src/index';
export type {
  AttachmentProfileDef,
  AttachmentStatus,
  ContractField,
  ContractSchemaDef,
  FieldError,
  LabelEntry,
  Locale,
  Rag,
  ScoreBand,
  ScoreFactorDef,
  ScoreInput,
  SearchScopeKind,
} from '../../../../packages/contracts/src/index';
