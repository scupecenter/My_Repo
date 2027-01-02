# Connect Mobile: GPS clock-in and clock-out

GPS clock-in and clock-out are now part of Connect Mobile:
a full `attendance` settings section in the Connect Mobile settings contract (off by default,
and clocking in from off-site off by default), edited from the single settings screen
in Arabic and English, plus an `attendance.ts` unit in the mobile core. Clocking in at
the site inside its geofence (default 50 metres, with a per-site radius) and within a GPS
accuracy limit (default 100 metres; clocking out is never blocked), or from
elsewhere with a reason and administrative approval. The server settings `attendance.config` are the reference
for radius, accuracy and approval, and the server re-checks every clock-in; clock-ins are stored offline
and synced in order, notifications go through the central notifications unit, and every clock-in,
decision and settlement is recorded in the audit log, with the `attendance.read` permission for reports
and `admin.settings` for administration and approval. Location stamps only on tap, with no continuous tracking.
