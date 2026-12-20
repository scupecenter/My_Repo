## 2026-12-01 (addition): new event kinds for webhook and outbound mail (migration 1575)
- A webhook or outbound mail destination (Settings, Integrations, Outbound) can choose SLA kinds (step not started, missing attachment, warning, late, escalation), due dates, and the expiry radar. Nothing is sent until a destination chooses a kind. The content is the same: kind, alert title, link and time.
