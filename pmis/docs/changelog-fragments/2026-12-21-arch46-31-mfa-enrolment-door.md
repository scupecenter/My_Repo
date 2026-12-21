# ARCH46-31 — MFA enforcement with an enrolment door

- With the global MFA switch on (Settings > Security), a local user who never enrolled is sent to
  the enrolment step at sign-in (admin-issued enrolment code) and an enrolled user owes a TOTP
  code, instead of the old hard refusal that locked unenrolled users out. The password alone
  still gives no session; per-user exemptions stay in force.
- Step-up under the global switch asks an enrolled user for a code even when two-factor was never
  switched on for them personally.
