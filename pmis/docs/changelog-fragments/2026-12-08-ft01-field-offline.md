## FT-01: Field records and task completion work offline

On the Field screen a new Records tab lets a field user enter register records and complete tasks with no signal. Each entry is stored on the phone, in a database kept per user, and sent through the existing outbox when the connection returns. The service worker never caches API answers, so no data of one user is served to another on a shared phone. Nothing is added to the server: no table, endpoint, permission key, role or grant change. Tests: `fieldOffline.test.ts`.
