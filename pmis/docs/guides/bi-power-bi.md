# Power BI: connecting to the BI feed

Audience: the person who builds the Power BI report. You need a named owner account and a personal API token that carries only the scope `reports:bi_read` (Settings > Security > API tokens). The BI feed switch (Settings > Data > BI feed) must be on. The feed is read only.

## 1. What the connector can and cannot do

The Power BI connectors for Web and for OData have no setting for a static Bearer token. The token has to be sent as an `Authorization` header from Power Query (M). Both recipes below do that. When Power BI asks for credentials for the data source, choose Anonymous: the header in the query is the credential.

Keep the token in a Power Query parameter (Home > Manage parameters, text, named `BiToken`). Do not paste it into a query or a shared file. A token is one account's access: revoke it in Settings > Security > API tokens when the report is retired.

## 2. Recipe A: the JSON feed (paged)

`GET {base}/bi/datasets` lists the datasets. `GET {base}/bi/datasets/{key}` returns one dataset as `columns`, `rows`, `page`, `page_size`, `has_more` and `as_of`. The query in `bi-feed-template.pq` (same folder) reads every page until `has_more` is false and returns one table. Paste it into Home > Advanced Editor, then set the three values at the top: `BaseUrl`, `Dataset` and `PageSize`.

## 3. Recipe B: the OData endpoint (when it is switched on)

Use this when the OData endpoint of the feed is available. Power Query:

    OData.Feed("{odata-url}", [Authorization = "Bearer " & BiToken], [Implementation = "2.0"])

The second argument of `OData.Feed` is the header record, so the Bearer token goes there. Choose Anonymous when asked for credentials. Dates arrive typed as dates (Edm.Date).

## 4. Date columns and incremental refresh

Every dataset has at least one date column. A report of a register has the built-in Created column. A computed report that has no date of its own (the company ranking) has `as_of_date`, the day of the read. Use that column for the `RangeStart` and `RangeEnd` filter of incremental refresh.

With recipe A the filter does not fold to the source: Power BI cannot push the filter into a Web request on its own. Pass the range yourself with the `from` and `to` query values (the template shows the two values to add). With recipe B the OData filter is pushed to the source.

## 5. HTTPS, reachability and the gateway

- Use an `https://` address only. The token is a secret and must not cross the network in clear text.
- The address must be reachable from where the refresh runs. Power BI Desktop runs on your machine: your network is what matters. A refresh in the Power BI service runs in the cloud: the address must be reachable from the internet, or the refresh must go through an on-premises data gateway.
- A feed that is only on the internal network needs the gateway. See `bi-gateway-setup.md`.

## 6. Rate limit and page size

Each token may make 120 requests per minute. Each page is one request, and every request runs the report again as the owner account, so a small `PageSize` costs more than a large one. Rows in one request are at most the row cap set in Settings > Data > BI feed (and at most 5000). Rows per minute for one token are at most 120 times the page size. A dataset of 50,000 rows with a page size of 1000 is 50 requests, well inside the limit. Several datasets refreshed at the same moment with the same token share the limit: stagger them, or use one token per report.

When the limit is hit the feed answers with an error and Power BI shows the refresh as failed. Try again later or lower the number of requests.

## 7. TLS

- The server certificate must be issued by an authority that the refreshing machine trusts, and its name must match the address used. A self-signed certificate fails in the Power BI service.
- A certificate from an internal authority works only if the gateway machine trusts that authority (install the root certificate on it).
- Do not turn off certificate checking to get around an error: fix the certificate.

## 8. Checks before you share the report

1. The dataset opens and the row count is below the cap. If `truncated` is true in the response, the report row limit cut the data: raise it or narrow the range.
2. The date column is typed as Date in Power Query.
3. The token is a parameter, not text inside a query.
