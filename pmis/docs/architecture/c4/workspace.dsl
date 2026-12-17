workspace "Telecom PMO over PMIS" "C4 model extracted statically from main 275133388a55c54944156fc66691a3a390e511a3 merged into the quality-tools carrier (2026-12-16); approved for continuous checking. Known problems C4-20261215-01..22 are tracked in the Master; this model describes the actual structure, not the target. Inventory re-measured 2026-12-16 on main 4f2216509dd7: 7979 files; merged with this carrier (#4026) unioned with main 42d3f5063e76 (#3030 permits/HSE P1 and attendance field link) the inventory is 8079 files and the container/component counts below include engine-F, ai-design48 automation, ai-design48 mobile, perf ui and attendance field link; unioned 2026-12-16 with main d607851e9413 (#3811 ai semantic index 9735, ai visual inspection 12234, late bindings 9970/9973): inventory is 8104 files and the container/component counts below include both engine-F/ai-design48 automation and the ai semantic/visual surfaces. Main recording merged in: Inventory re-measured 2026-12-16 merged with main fb6947cf8a97 (#4047 automation six-channel proof): 8040 files; all container/component counts below unchanged. Unioned 2026-12-16 with main 4b10d240e740 (#805 saved-view pills and regprocedure forward fixes 9977/9978): inventory is 8114 files, 936 migrations and 935 numbered db/sql mirrors; all container/component counts below unchanged. Main recording merged in: Inventory re-measured 2026-12-16 merged with main fb6947cf8a97 (#4047 automation six-channel proof) and restacked on main d607851e9413 (#3811 merged, after #3030), plus the ISDP-05 FieldFormQcReview component on carrier #3777: 8080 files; unioned 2026-12-16 with main 4b10d240e740 (#805 saved-view pills and regprocedure forward fixes 9977/9978): 8090 files; container/component counts below are the union counts. Unioned 2026-12-16 with main 18e9171eeb2c (#3777 visit checklists + KCP/Smart QC ISDP-05, migrations 1507/1510): inventory is 8132 files, 938 migrations and 937 numbered db/sql mirrors; container/component counts below are the union counts. Unioned 2026-12-16 with main 288dd13a279d (#3122 HSE indicators 4190 and keep/plan carriers): inventory is 8143 files, 939 migrations and 938 numbered db/sql mirrors; container/component counts below are the union counts. Main recording merged in: Inventory re-measured 2026-12-16 on the saved-view pills carrier: 8022 files; merged with main fb6947cf8a97 (#4047 automation six-channel proof): 8040 files; unioned 2026-12-16 with main d607851e9413 (#3811 AI semantic index and visual inspection): 8072 files; restacked 2026-12-16 on main 4b10d240e740 (#805 saved-view pills merged) with the Google Maps settings option and GIS layer: 8099 files; container/component counts below are the union. Restacked 2026-12-16 on main 18e9171eeb2c (#3777 visit checklists + KCP/Smart QC merged, migrations 1507/1510) with the Google Maps settings option and GIS layer: 8121 files; container/component counts below are the union counts. Re-measured 2026-12-16 from the C4 drift check on the merge with main 6d5a2ec9560b (#3674), which measured 8128 files against the recorded 8121, and unioned with main 97edd02e6a93 (#3515), which adds one docs file: 8129 files; container/component counts below are the union counts. Unioned 2026-12-17 with main 4d2c38ca8b61 (#3900 Google Maps settings and GIS network layer merged): inventory is 8181 files, 941 migrations and 941 numbered db/sql mirrors; container/component counts below are the union counts. Unioned 2026-12-17 with main 49dabb8a52d1 (#3892 SMTP env example merged): main adds 1 docs file (SMTP env example changelog fragment), so totalFiles is 8182 and docsFiles is 1872; container/component counts below are the union counts. C4 counter repair 2026-12-17: drift check on head 3df49e334f6c measured totalFiles 8173 and docsFiles 1864 against the recorded 8182 and 1872, so the recorded counters are corrected to the measured tree; container/component counts below are unchanged. Unioned 2026-12-17 with live main 7f1339dace3b (13 added docs files, disjoint from this carrier): totalFiles is 8186 and docsFiles is 1877; container/component counts below are unchanged." {

    model {
        admin = person "System Administrator" "Configures settings, permissions, PMO type; activates features"
        pmoUser = person "PMO / Portfolio User" "Governance, portfolio, benefits, gates, reports"
        pmisUser = person "PMIS Project / Site User" "Project and telecom site delivery execution"
        fieldUser = person "Field User (Connect Mobile)" "Site work, attendance, photos; no PMO on mobile"

        entra = softwareSystem "Microsoft Entra ID / M365" "OIDC sign-in and SCIM provisioning (migration 8109_m365_sso_scim)" "External"
        mailRelay = softwareSystem "SMTP Mail Relay" "Outbound mail (apps/api/src/mail/smtp.ts, outbox-mail.ts)" "External"
        channels = softwareSystem "Notification Channels" "SMS, WhatsApp, Telegram, web push, webhook, chat (notifications/channel-registry.ts)" "External"
        erp = softwareSystem "ERP" "integrations/erp.* " "External"
        github = softwareSystem "GitHub" "integrations/github.* " "External"
        aiProvider = softwareSystem "AI Provider" "ai/ai.client.ts, ask/*" "External"
        maps = softwareSystem "Map Tiles" "infra/templates/nginx-tiles.location.tpl, install-map-tiles.sh" "External"
        weather = softwareSystem "Weather Service" "apps/api/src/weather" "External"

        product = softwareSystem "Telecom PMO over PMIS" "One product: PMO governance over PMIS project/site execution; settings-driven; no mandatory programme layer" {
            web = container "Web App" "861 page files, 195 API client files, EN/AR RTL; Capacitor shell for Android/iOS" "React, TypeScript, Vite, Capacitor" {
                webPages = component "Pages" "src/pages (861 files)" "React"
                webApi = component "API Clients" "src/api (195 files) + generated schema.d.ts from OpenAPI" "TypeScript"
                webMocks = component "Mocks" "src/mocks (85 files) - dev/test only, must not ship as behaviour" "MSW"
            }
            connectMobile = container "Connect Mobile Library" "28 files: offline, sync, push, attendance, marketplace, ai-mobile; no PMO" "TypeScript" {
                cmSync = component "Offline Sync" "src/sync.ts, offline.ts, offline-store.ts" "TypeScript"
                cmPush = component "Push" "src/push.ts" "TypeScript"
                cmMarket = component "Marketplace Client" "src/marketplace.ts - app file from own App Marketplace" "TypeScript"
            }
            api = container "API" "262 controllers, 317 services, 127 module folders, 1 app.module.ts (500 imports)" "NestJS, TypeScript" {
                identity = component "Identity & Access" "auth, users, roles, permissions, matrix, security, delegations (auth 27, security 22 files)" "NestJS"
                pmo = component "PMO Layer" "pmo, pmo-foundation, pmo-baseline, pmo-allocation, pmo-benefits, pmo-demand, pmo-wbs, pmo-wbs21, pmo14, pmo-reports, pmo-exports, pmo-features, pmo-governance, pmo-integration, pmo-path, pmo-risk, pmo-predictive, rollout-plan, sales-readiness, portfolios, portfolio-insight, board-pack" "NestJS"
                pmisExec = component "PMIS Execution" "sites, site-master, workflow (17), registers (32), contractors, warehouse, gis, maps, qc, sla, schedules, templates, master-import (15)" "NestJS"
                engines = component "Engines" "engines (10) + engines-hub (4) + template-engine; intended: 1 unified engine per concern" "NestJS"
                settings = component "Settings Engine" "settings (76 files) + scattered settings controllers in pmo-foundation/connect-mobile/messages/dashboard" "NestJS"
                notifications = component "Central Notifications" "notifications (15): notification-center.service is the 1 writer; channel-registry; escalation; dedupe" "NestJS"
                reports = component "Report Center" "reports (12) + pmo-reports (6) + bi (12) + dashboard (81) + exports (12) + insights" "NestJS"
                aiAsk = component "AI / Ask" "ai (29) + ask (9) + connect-ask (3) + ai-design48 (34) + ai-governance52 + ai-qal22" "NestJS"
                documents = component "Documents & Media" "documents (27), library, media, file-limits" "NestJS"
                integrations = component "Integrations" "integrations (15): ERP, GitHub, inbound/outbound, channels" "NestJS"
                jobs = component "Jobs & Automation" "jobs (10): in-process timers, hourly policy tick; no Redis/BullMQ on main" "NestJS"
                dbAccess = component "DB Access" "db (9): DbService ratchet baseline 332 files (sales-readiness, pmo-risk, pmo-predictive, rollout-plan, pmo-governance, client-setup and the trial gate go through the platform DbDoorService), $queryRaw ratchet baseline 316 files, DbCallService gateway in 5 files" "Prisma, pg"
                connectApi = component "Connect Mobile API" "connect-mobile (6), push, connect-advanced, connect-ask" "NestJS"
            }
            worker = container "Worker" "Same API binary, PROCESS_ROLE=worker, no HTTP port (src/main.ts)" "NestJS"
            db = container "Database" "PostgreSQL 16, RLS, definer functions, audit; 236 Prisma models, 35 enums; 941 migrations + 940 numbered db/sql mirrors" "PostgreSQL 16" "Database"
            objectStore = container "Object Storage" "Documents/photos; MinIO template in infra, @aws-sdk/client-s3 in api deps" "S3 / MinIO" "Database"
            contract = container "OpenAPI Contract" "pmis/contracts/openapi.yaml: 1867 paths, 2346 operations, 5.03 MB" "OpenAPI 3.1"
            contractsPkg = container "Shared Contracts Package" "pmis/packages/contracts: 15 files, src/index.ts 11 KB" "TypeScript"
        }

        admin -> web "Configures"
        pmoUser -> web "Governance and reporting"
        pmisUser -> web "Project/site execution"
        fieldUser -> connectMobile "Field work, offline-first"
        web -> api "HTTPS /api/v1"
        connectMobile -> api "HTTPS, bearer, sync"
        web -> contract "Types generated (gen:api -> schema.d.ts)"
        api -> contract "Must implement; parity not proven by this static pass"
        api -> db "Prisma/pg, RLS context per transaction"
        worker -> db "Jobs, digests, escalations"
        api -> objectStore "Files"
        worker -> objectStore "Thumbnails, exports"
        api -> entra "OIDC / SCIM"
        notifications -> mailRelay "Mail channel"
        notifications -> channels "SMS/chat/push/webhook channels"
        integrations -> erp "Sync"
        integrations -> github "Sync"
        aiAsk -> aiProvider "Completion/reading"
        api -> maps "Tiles via proxy"
        api -> weather "Forecast"
        pmo -> pmisExec "Governs projects only; portfolio may contain projects; no programme layer"
        pmo -> engines "Through unified engines (intended)"
        pmisExec -> engines "Through unified engines (intended)"
        reports -> dbAccess "Reads (direct SQL today)"
        notifications -> dbAccess "1 writer (intended and largely actual)"
        settings -> identity "PMO type changes governance only, never feature set"
    }

    views {
        systemContext product "Context" {
            include *
            autoLayout lr
        }
        container product "Containers" {
            include *
            autoLayout lr
        }
        component api "ApiComponents" {
            include *
            autoLayout lr
        }
        component web "WebComponents" {
            include *
            autoLayout lr
        }
        component connectMobile "ConnectMobileComponents" {
            include *
            autoLayout lr
        }
        styles {
            element "External" {
                background #999999
                color #ffffff
            }
            element "Database" {
                shape Cylinder
            }
            element "Person" {
                shape Person
            }
        }
    }
}
