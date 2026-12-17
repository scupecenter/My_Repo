# BI feed: customer and activation guide

For the administrator who switches the BI feed on for a customer and for the customer's report builders. The technical detail is in `bi-power-bi.md`, `bi-feed-template.pq` and `bi-gateway-setup.md` (same folder).

## What the customer gets

A BI tool (Power BI first; Excel, Tableau, Metabase, Superset, Grafana and Looker Studio through the notes in Settings > Data > BI feed) reads the ready reports of the Report Center as data. It reads under a named owner account, so it sees exactly what that account sees: the same rights, regions and row limits. The feed only reads. Every read is written to the audit log.

## Activation checklist (administrator)

1. In Settings > Data > BI feed, name the owner account. Use a dedicated account with only the regions and modules the reports need, not a personal account of a manager.
2. Set the row cap. It limits the rows of one request.
3. Switch the feed on. It is off by default.
4. The owner creates a personal API token in Settings > Security > API tokens with only the scope `reports:bi_read`. Give each report its own token, so one can be revoked without stopping the others.
5. Check the dataset list: open `GET {base}/bi/datasets` with the token, or look at the list on the BI feed page.
6. Hand the builder `bi-power-bi.md`, `bi-feed-template.pq` and, if the address is internal, `bi-gateway-setup.md`.

## What the builder needs to know

- Power BI has no setting for a static Bearer token. The token is sent as a header from Power Query. The template does this; the token goes in a parameter named `BiToken`, and the credentials type is Anonymous.
- Recipe for the OData endpoint, when it is switched on: `OData.Feed("{odata-url}", [Authorization = "Bearer " & BiToken], [Implementation = "2.0"])`.
- Use an https address. A feed reachable only on the internal network needs an on-premises data gateway for refresh in the Power BI service.
- One token may make 120 requests per minute. Every request runs the report again, so use the largest page size the row cap allows and stagger refreshes that share a token.
- Every dataset has a date column (Created for register reports, `as_of_date` for computed reports), so incremental refresh with RangeStart and RangeEnd can be set up.
- The certificate must be trusted by the machine that refreshes, and its name must match the address.

## Support and offboarding

- A refresh that fails: check, in order, the feed switch, that the token is valid and not revoked, that the address opens from the refreshing machine, and the certificate.
- To stop a report: revoke its token. To stop all BI access: switch the feed off. Each request checks the token (not revoked, not expired, account active, API tokens switched on) and the feed (switched on, the account is a named owner), so both take effect on the next request. Taking the account off the owner list stops its tokens the same way.
- The audit log has one row per read: the dataset, the number of rows, the page, the id of the token that made the read and the time, recorded under the owner account that the token belongs to. With one token per report, the log shows which report made a read. The token list in Settings > Security > API tokens gives the name behind a token id.

## Not verified

The Power Query text and the Power BI service steps in these documents were written from the documented behaviour of Power Query and were not run in Power BI Desktop or the service in this build. A report builder should run the template once against a test token before it is handed to a customer. No `.pbit` template is included, because only Power BI Desktop can write one.
