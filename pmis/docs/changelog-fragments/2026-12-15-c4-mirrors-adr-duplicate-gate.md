# C4 low items: mirror generation, ADR index, duplicate gate

Structurizr/C4 items C4-20261215-20/21/22, approved for execution 2026-12-15.
`pmis/tools/checks/sync-mirrors.sh` generates the `pmis/db/sql` mirrors from
the Prisma migrations (1291 and up, byte for byte, never deletes); the
existing `check-mirrors.sh` CI gate verifies them (main measured 863
migrations / 863 mirrors, 405 strict mirrors identical, 0 drift).
`pmis/docs/adr/README.md` indexes ADR 0001-0018 and the P0 gate report and
names the C4 model plus `ARCHITECTURE.md` as the architecture reference.
`pmis/tools/quality/check-architecture-docs.mjs` gates CI at zero baseline:
every ADR indexed, every `pmis/apps/api/src` folder described in
`api-folders.json` (114 folders), and 0 byte-identical `.ts`/`.tsx` files
under the API and web sources. The union-only literal copies were verified
before any deletion: `common/exif.ts`/`common/geo.ts` are renames in flight
in their owning carrier and `pages/dashboardTabs.ts` is a stale-base copy
(main keeps the lib original plus a re-export shim), so nothing is deleted;
the zero-baseline gate stops any of them landing as a duplicate.
