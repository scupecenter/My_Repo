# AI answers cite their source records (requirement for every AI feature)

Status: **requirement spec**, binding on every AI feature PR of the foundation stack (migration 1661). No code here; the feature PRs implement it.

## The rule
Every AI answer that uses workspace data carries the records it used. A person reading the answer can open each source in one click and check the claim against it. An answer without sources says so plainly ("general wording, no records used").

## Why
An answer that cannot show where it came from cannot be checked, and an unchecked draft erodes trust in the whole link. This is the foundation's "drafts a person reads first" rule made verifiable.

## Shape (the feature PRs fill in the rendering)
- The feature endpoint builds the prompt from rows the caller can already see (unchanged: row security is the gate) and keeps the list it used: `{entity, id, display}` per record (e.g. `{site, ST-101, "Site North 101"}`).
- The answer comes back as `{text, sources: [...]}`; the per-use audit (`ai_calls`) counts stay as they are, the source list is part of the response, not of the stored audit (the audit keeps byte counts; with `keep_text` on the stored text includes the rendered source list).
- The UI renders the sources under the answer as links to the records. A source the user may not open (right revoked between the answer and the click) fails like any direct open: the usual 403.
- The model never invents a source: the list is assembled by the server from the rows it actually read, never parsed from model text.
- The evaluation set (docs/spec/ai-evaluation.md) gains one case per feature: the answer carries the records the prompt was built from.

## Applies to
draft_text, summarize, nl_search (the filter shown already names its fields; the matching records are the sources), data_quality (the rows in question), doc_reading (the document read), doc_pdf (the file and the page: `file, p.N`, one source per page read; the model is told to put `[file, p.N]` after every fact). Each feature PR is incomplete without its sources.
