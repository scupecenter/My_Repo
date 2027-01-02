# PMI report Ask context (topic 9, Ask side)

Exception/checkpoint/highlight reports assembled in the Report Center
(#4015) and communicated via the notifications unit (#3889) are askable
through the one Ask entry as a sourced, proposal-only context: report
dedupe key, lineage (report key, as-of, definition version), and
decision/tolerance/stage references. An exception context without its
decision/tolerance references, a checkpoint without its stage, an
unsourced claim, or a claimed decision that does not match the report's
own is refused. Gated by the one Ask switch and the caller's dashboard
view scope; wide/mobile/connect/field surfaces share the same context.
`POST /ask/pmi-report-context`. Ask never issues, approves or re-sends.
