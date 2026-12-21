# On-premises data gateway for the BI feed

When it is needed: the Power BI service refreshes in the cloud. If the feed address is reachable only from the internal network, the refresh needs an on-premises data gateway, a service on a machine inside that network that makes the request for the service. If the feed address is reachable from the internet over HTTPS, a gateway is not needed.

## Set up

1. Pick a machine that is on the internal network, is on all the time, and can open the feed address in a browser (the page may show an error without the token, which is fine: the point is that the connection and the certificate work).
2. Install the standard (not personal) on-premises data gateway from Microsoft, sign in with the account that owns the report, and register the gateway under a name.
3. Make sure the machine trusts the feed's certificate (see TLS in `bi-power-bi.md`). For an internal authority, install its root certificate on the machine.
4. In the Power BI service open Settings > Manage connections and gateways, and add a data source on that gateway: type Web, the feed address, authentication Anonymous (the Authorization header comes from the query).
5. In the dataset settings of the report, map the data source to the gateway, then set the refresh schedule.

## Operating notes

- The gateway machine, not the report author's computer, makes the requests. Its network address is what the firewall sees.
- The token is used by the report's query. Rotate it by creating a new token, updating the `BiToken` parameter in the dataset settings, then revoking the old one.
- The rate limit is per token (120 requests per minute). A refresh of several datasets on one token should be staggered.
- If a refresh fails, check in this order: the machine is on, the address opens from that machine, the certificate is trusted, the token is valid and not revoked, the BI feed switch is on.

## Not covered here

A ready-made `.pbit` template is not part of this change. A `.pbit` file is a binary that only Power BI Desktop can write, so it could not be produced and checked in this build. `bi-feed-template.pq` is the template to paste into Power Query.
