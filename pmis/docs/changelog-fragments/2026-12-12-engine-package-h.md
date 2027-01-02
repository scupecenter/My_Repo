# Engine package H — search, scoring, validation, labels, and attachments

- One search engine over registered collections (global, lists, chat, settings, and mobile): Arabic and English normalization, pattern-character escaping, full-text and fuzzy search, one ranking, and filtering by right and region at the query door itself.
- One scoring and ranking engine: factor definitions with weight, minimum sample, and good/bad conversion, one weighted average, one band-and-colour rule, and an explainable score log.
- A validation and contracts engine: the schema is declared once and generates the contract part, the database check expression, and the value lists, with one validator for all layers and a shared package for web, mobile, and Connect.
- One label catalog with unified keys for web, mobile, Connect, the API, and the database, one fallback rule, and a missing-Arabic-text report.
- One attachment model over the existing byte store: profiles defining types, size, scanning, retention, and download audit, and quarantine, ready, rejected, expired, and legal-hold states.
- Each engine's settings live in the system values, and configuration writes are for the system admin with a reason and audit.
