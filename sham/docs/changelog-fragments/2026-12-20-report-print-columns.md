# Saved print layout reaches the file (R1-4 print_columns consumer)

The per-user report layout stored a separate print/A4 column list
(`print_columns`, null means print like the screen), but no output path read
it: the setting was saved, loaded and edited, and changed nothing that was
printed or exported.

Now one pure resolver (`resolvePrintColumns`, beside the layout service)
shapes every section of the PMO site package and bulk export before the file
is built, so the requester's saved selection, order and widths (40..600)
apply in pdf and png through the PDF engine, in docx, and in xlsx — the
printed columns and the exported columns differ only by file format. A
register section reads its `src_<register>` layout; the fixed site and task
sections read `pmo_sites` and `pmo_tasks`. There is no separate browser
print surface to wire: the report builder runs exports, it does not print.

The layout stays the owner's view state only. It is read at build time in
the requester's context (`report_layout_get` reads the `app_actor()` row),
after the parts, regions and field rules were re-authorized for that caller
and that site, and the resolver only picks among the columns already
offered — it can never add a column, widen a site or project scope, or pull
another project's data into a file. Null, absent or corrupt values print
like the screen; unknown or duplicated codes drop, widths clamp to 40..600,
and a bad old layout never breaks an export. A switched-off PDF engine
stays 503 fail-closed; the consumer does not bypass the central activation.
No contract, table, migration or setting changes.
