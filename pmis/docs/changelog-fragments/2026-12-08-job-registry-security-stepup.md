## Stopping a security loop needs a step-up (P-L18)

### Security
- Stopping the security loops (security_alerts, integrity_chain, malware_rescan and log_purge) from the job registry now requires re-confirming identity (step-up) in addition to the admin permission (migration 9131). Running them or editing any other job does not require that.
- The interface asks for confirmation first, and the database verifies a second time.
