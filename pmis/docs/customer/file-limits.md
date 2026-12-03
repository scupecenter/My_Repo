# Files and exports limits

Settings > Data > Files and exports limits (administrators).

- **Company file, largest size:** default 25 MB, up to 200 MB.
- **Media export, most items:** default 1000, up to 5000.
- **Online presence:** default 5 minutes.
- **Finance controls, most rows listed:** default 200, up to 5000.

Every change asks for a reason and is recorded in the audit log. A saved value applies within 30 seconds. Import limits set by the installer are shown for reading only. Security limits are in Settings > Security > Limits.

## Export download link lifetime
Settings > Data > Files and exports limits has a field "Export download link lifetime (days)", from 1 to 30 (default 7). It sets how long a finished zip export can be downloaded. A new value applies to exports that finish after you save; exports already finished keep their date. When the time is over the link answers "expired" and the file is deleted by the nightly storage cleanup.
