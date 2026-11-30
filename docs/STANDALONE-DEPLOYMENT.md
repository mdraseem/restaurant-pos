# Standalone deployment

Standalone is the supported deployment. Set `DEPLOYMENT_MODE` to `standalone` or leave it unset; other values are rejected. The installation uses one authoritative local PostgreSQL database, with LAN terminals sharing the local backend. Local WebSocket communication remains supported. This document does not assert that Windows packaging is complete.

Central database synchronization is deferred. Its source code remains in the repository for future development, but its module and endpoints are unavailable in the standalone backend. Do not run a separate sync-capable process against the standalone database. Backup and restore are separate capabilities and do not require database synchronization.

Live application restore is disabled because it cannot ensure trading is quiescent. For an authorized offline restore, stop all backend and trading processes and prevent other clients or sync-capable processes from accessing the database; verify the database identity, the backup and a recovery plan before using an independently reviewed restore procedure. Verify the restored schema, sync state and financial data before separately authorizing a restart. This is an operational requirement, not a database-enforced maintenance lock.

At startup the backend reads the existing sync state with ID 1:

- Disabled: the sync safety check permits startup.
- Enabled: startup fails. Existing enabled installations require a separately authorized reconciliation and transition procedure; the backend does not automatically disable sync or discard pending changes.
- Missing: startup fails; a missing row must be investigated rather than assumed disabled.
- Configuration read failure: startup fails. Investigate database connectivity and schema before starting.

The existing server-sync migration creates the singleton state row with sync disabled on a fresh database when migrations are applied successfully. The seed is not needed for this row. Restored or partially restored databases may contain an enabled state or lack the row or table; verify restore and startup behavior through a separately authorized procedure. Do not treat a successful migration history alone as proof that a restored row exists.
