## Mailbox SSRF guard: every written form of a private address (P-L1)

### Security
- The mailbox mail-server address guard now uses the same address parser used in the webhook guard (`isBlockedAddress`). It now refuses `::ffff:7f00:1`, NAT64 and 6to4 addresses, any form carrying a private or loopback IPv4, and any invalid text.
