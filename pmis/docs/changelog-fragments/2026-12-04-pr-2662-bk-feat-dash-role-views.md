## 2026-12-04 (Added): A loading skeleton for the dashboard (FINAL-D5)
**Added**
- Showing a loading skeleton instead of the empty screen while dashboard data is fetched.
- Skipping chart drawing when there is no 2d context, to avoid the test stumbling in jsdom.
