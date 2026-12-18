# ZAP offensive scan of the local demo (HOLD-ZAP, m102)

Runs at end of work, after the HOLD-END-OF-WORK-ITEMS review with the owner. Against the local demo build only, never production.

## Run it

1. Start the local demo the usual way (API plus web on this machine).
2. Point the plan at it and run ZAP with the automation plan:

```
export ZAP_TARGET=http://localhost:3000      # the demo's web port
export ZAP_REPORT_DIR=/tmp
zap.sh -cmd -autorun pmis/tools/security/zap/zap-local-demo.yaml
```

(ZAP Docker image works too; mount the repo and pass the same variables.)

3. The HTML report lands in `ZAP_REPORT_DIR`. Every High and Medium gets a row in the review notes with either a fix PR or a written owner acceptance; Lows are listed.

## Scope notes

The plan crawls and actively scans the demo in scope only (`includePaths` pins it to the target). Sign-in is manual (`authentication: manual`): seed a session for the authenticated half, then re-run the spider so the screens behind sign-in are covered. The db half of the offensive checks is the db-security suite, not ZAP.
