## 2026-12-08: Password recovery request: lookup and email after the response
**Security fix**
- The account lookup and queueing of the recovery message used to happen inside the request itself, so the response time differed between an existing and a non-existing account and revealed the account's existence. Now the response goes out first in the same shape, and the lookup and message queueing happen outside the request path. No change to the response or the limits, and no new table.
