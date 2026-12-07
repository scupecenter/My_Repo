# Email-in (N-064, contract 0.15.3054)

Inbound mail that becomes a register record. Settings > Security > Email-in (System Admin only). The server side is the
per-register address work of FT-15 (`apps/api/src/mail`); this page is its settings screen.

## Flow

1. A System Admin adds an address for one register: a name (the part before the @), the title column, the body column, the
   allowed senders and an on/off switch. The server makes a token and returns it once.
2. A mail gateway accepts mail for that address and posts each message to `POST /mail/inbound/{localPart}` with the token in the
   header `X-Inbound-Token`. The door is public: the token is the credential. A wrong token, an unknown address or a switched-off
   address answers 401.
3. A mail from a sender that is not on the list is recorded as rejected. An empty list accepts only the address of an active user of the system. Entries are full
   addresses only. A repeat message id answers the first result (duplicate).
4. An accepted mail creates the record of the register (subject into the title column, text into the body column) and its files
   go to the record. The page lists the last 50 mails of an address with their status: record created, failed, sender not allowed,
   duplicate.

## Token

Only the SHA-256 digest of the token is stored (`token_hash`), never the clear token. The door hashes the presented token and
compares the two digests in constant time. Create and "New token" show the token once in a dialog; the old token stops working at
once. The list and the messages never carry the token or its hash.

## What the page keeps from the earlier review-draft design (PR 838) and what it changes

| Earlier design | This page |
| --- | --- |
| One address for the workspace | One address per register (add, edit, delete) |
| Mail waits as a review draft, a reviewer discards or converts it | Mail creates the record directly; a table of recent mails shows each result |
| Sender allowlist with full addresses and `@domain` | Full addresses only |
| Require SPF and DKIM pass | Not offered (the server has no such option) |
| Shared token typed by the admin, write-only | Token made by the server, shown once, rotated on request |
| On/off switch | Kept, per address |
| Reason dialog on every change | Kept; every change has a reason and an audit row |

## Audit trail

Create, change, rotate and delete are audited with the reason. The mails table is the receive trail.
