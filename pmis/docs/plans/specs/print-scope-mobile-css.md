# Print and export check of the new screens

Audit (source): the new screens have no print or export layout of their own. The narrow-screen rules (ResponsiveTable cards, the Settings Save bar offset) were written for `max-width: 767px`, which a small paper size can also match in print. They are now `@media screen and (max-width: 767px)`, so a printed table keeps its normal table layout. The touch rule is `pointer: coarse`, which does not match print. Export files (xlsx, csv, pdf from the API) do not use these styles.

Added: printScope.test.ts checks that every max-width 767px rule is screen-only. The register chain (#2395, #2390) has the same rules in its own branch: handled in its own stacked PR.

Not verified: a real print preview.
