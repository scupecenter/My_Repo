## 2026-12-11: SMTP variables in the environment example

**Documentation**
- The API environment example (`sham/apps/api/.env.example`) now documents all eleven SMTP variables (`SMTP_HOST`, `SMTP_PORT`, `SMTP_TLS`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `SMTP_TLS_REJECT_UNAUTHORIZED`, `SMTP_CA_FILE`, `SMTP_ALLOW_PLAIN_AUTH`, `SMTP_TIMEOUT_MS` and `SMTP_HELO_NAME`), all commented out: mail is off while `SMTP_HOST` is empty, and the values live only in the environment file on the server.
