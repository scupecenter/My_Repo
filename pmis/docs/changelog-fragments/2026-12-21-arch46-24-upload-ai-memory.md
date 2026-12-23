# ARCH46-24: upload/AI memory budget

Upload and AI payload memory is now bounded from Settings > Security > Limits
(migration 99999, `ops.limits`): the parser ceilings that were literals in
`app.factory` (general JSON 100 KB, AI doc-reading 15 MB, AI visual-inspection
56 MB, inbound file 8 MB) are `upload.*` settings read per request, and an
in-flight heavy-payload budget (`upload.heavy_threshold_kb`,
`upload.heavy_max_concurrent`, `upload.heavy_memory_budget_mb`) reserves the
declared size before any body is read, so parallel uploads/AI image JSON
cannot exhaust process memory. Over budget answers 429
`memory_budget_exceeded` with `Retry-After`, before allocation and with no
writes. 0 removes any ceiling or cap. #4060 untouched.
