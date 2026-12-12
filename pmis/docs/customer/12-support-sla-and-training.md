# Support, SLA and training (customer guide 12)

> For the customer's system administrator and users. How to get help, what times we answer in,
> and how your team learns the system.

## 1. Support model

Support is per installation. Contact the vendor through the channels of your plan (below) with
the installation version (Settings > Data > Sales readiness shows it) and, when relevant, the
case id. Every support action on your installation is recorded and auditable.

## 2. SLA plans

Two plans. The default plan for new cases is the standard plan unless your admin changes it.

| | Standard | Premium |
|---|---|---|
| Response, critical | 4 hours | 1 hour |
| Response, high | 8 hours | 2 hours |
| Response, medium | 24 hours | 8 hours |
| Response, low | 72 hours | 24 hours |
| Resolution, critical | 24 hours | 8 hours |
| Resolution, high | 72 hours | 24 hours |
| Resolution, medium | 120 hours (5 days) | 72 hours |
| Resolution, low | 240 hours (10 days) | 120 hours (5 days) |
| Business hours | Sun–Thu 08:00–17:00 | Sun–Sat 08:00–20:00 |
| Channels | In-app, email | In-app, email, phone |

Response and resolution times are calendar hours from the targets above; business hours are the
stated working hours of the plan. Your admin can edit any target (1 to 720 hours), the business
hours, the channels and which plan is default, in Settings > Data > Sales readiness — each change
needs a reason and is written to the audit log.

## 3. Support cases

Open a case in Settings > Data > Sales readiness (title, severity, description, reason). The
case opens with its response and resolution due times computed from the default plan. A case
moves only along the allowed path: open → in progress / waiting / closed; in progress → waiting /
resolved / closed; waiting → in progress / resolved / closed; resolved → closed (or back to in
progress when it reopens). Closed is final. Resolving a case stamps when it was resolved and
whether the resolution breached its due time — a breach stays visible on the case.

Severities: **critical** (the system is unusable), **high** (a main flow is blocked),
**medium** (a feature is degraded with a workaround), **low** (a question or a cosmetic issue).

## 4. Training

Training material per role is in `docs/customer/05-training-ar.md` (Arabic). The recommended path
for a new installation:

1. **Administrator** (half a day): guide 10 (installation and setup), guide 11 (backup, restore
   and audit), this guide. Then the admin guide `06-admin-guide-ar.md`.
2. **Project managers and PMO**: the system overview `01-system-overview.md`, then the PMO
   screens in the application (portfolio dashboard, intake, gates, allocation, WBS, finance, risk,
   reports, contracts, benefits).
3. **Site teams**: field mode `05-field-mode.md`, then the field guides (register entry, checklists,
   offline queue).

Training mode shows a banner at the top of every screen; it changes no data, mail, notifications
or permissions. Practice in training mode before the first live project.

## 5. Documentation

The customer guides live in `docs/customer/`: 01 system overview, 02 change log, 03 architecture
and data, 10 installation and setup, 11 backup, restore and audit, 12 this guide — plus the
per-feature guides listed in `docs/customer/README.md`. The operator procedure for install,
upgrade and rollback is `docs/ops/install-upgrade-rollback.md`.
