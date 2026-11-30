# New-device code: what happens when the mail cannot be sent

The new-device email code (Settings > Security, off by default) asks a password-only sign-in from an unknown browser for a 6-digit code sent by email.

If the code mail cannot be queued (the mail server is down, the account has no valid address, a queue error), the sign-in still succeeds. Nobody is locked out. This is deliberate, and it is the only case where the code is skipped.

Since migration 1360 the skip is no longer silent:

1. The System Log keeps its warning (`local_sign_in_device_code_skipped`).
2. One audit row is written: action `new_device_mail_failed`, entity type `user`, entity id = the account that signed in.
3. Every active System Admin gets an in-app notice "New-device code not sent" that links to the account. An admin with an unread notice for the same account from the last hour is not notified again. The audit row is written every time.

What to do: check the mail server (Settings > Mail), then look at the audit log for `new_device_mail_failed` rows. A System Admin can also turn the setting off, or use the one-time bypass for one account.

Nothing else changes: the setting stays off by default, and no role, permission or default value is touched.
