# Register: print scope of the narrow-screen rules

The register card layout (#2395) and the bar offset (#2390) were written for `max-width: 767px`, which small paper can match in print. They are now `@media screen and (max-width: 767px)`, so a printed register keeps the table. Register exports (xlsx, csv, pdf) come from the API and do not use these styles. Guard test: registerPrintScope.test.ts. Not verified: a real print preview.
