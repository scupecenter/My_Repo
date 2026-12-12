# MSG-1 benchmark: Huawei WeLink against the Connect modules

Sources (read 2026-12-02, public pages only; nothing here comes from inside WeLink):
- https://www.huaweicloud.com/intl/en-us/product/welink.html
- https://www.huaweicloud.com/product/welink/brand.html
- https://www.huawei.com/en/huaweitech/cases/digital-workplace

## What the pages say WeLink offers
- Four areas: Connect Teams (online communication and collaboration), Connect Knowledge (private knowledge and learning), Connect Businesses (services inside the app), Connect IoT (software and hardware management).
- Security: a sandbox that isolates WeLink data from other apps, a security tunnel, a security fence, confidential communication, watermarks, copy-paste and download/share blocking.
- Intelligence: a digital assistant, smart meeting minutes, document translation.
- Open platform: 300+ APIs and a low-code builder.
- Huawei's own case describes the reason for one app: staff had used separate apps for messaging, approvals and email.

## Where Connect stands

| WeLink area | Connect module | State |
|---|---|---|
| Messaging, groups | M1, M2 | built (drafts) |
| Meetings | M3 (join link to Zoom, Meet or Teams; minutes; decisions to tasks) | built (draft) |
| Email inside the app | M5 | built (draft) |
| Calls | M6 (click-to-call, call log, PBX import) | built (draft) |
| Approvals inside the same app | existing workflow and approval screens; M9 for off-site punches | exists |
| Attendance | M4, M8, M9, M10 | built (drafts) |
| Open platform / APIs | existing outbound webhook engine and the OpenAPI contract; GAP-6 adds message, meeting and call events | partly (GAP-6) |
| Voice messages | GAP-1 | to build |
| Quick replies | GAP-2 (saved replies) | to build, new table |
| Task from a message | GAP-3 | to build, new table |
| Security sandbox, watermark, copy blocking | not proposed: needs a managed client; the web app keeps its sign-in, step-up and audit | not planned |
| Smart minutes, translation, assistant | not proposed: AI features are out of scope for this company | not planned |
| Knowledge platform | the Library module covers documents; no separate knowledge product | out of scope |
| Low-code builder | the Workflow Studio and register definitions cover configuration | out of scope |

This is a feature-level comparison from public pages. It is not a claim about how WeLink works inside.
