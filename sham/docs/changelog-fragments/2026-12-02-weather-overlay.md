## 2026-12-02 (N-136): Weather overlay per site
**Added**
- Weather forecasts per site on the sites map and in the daily plan, because weather is a common reason tasks are not done or the plan is postponed. Disabled by default and enabled from Settings > Screens > Weather (migration 2770, contract 0.15.2770).
- Only two free sources with no key and no cost: Open-Meteo (for non-commercial use) and MET Norway. The server alone requests the data and caches it in a new `site_weather` table, and the source name appears beside the forecasts.
- A "Weather" button on the sites map shows the sites whose coming days exceed the heavy-rain, strong-wind or heat threshold, the site card shows the forecast days, and a small chip sits beside the site code in the daily plan.
- From settings: on/off, the source, forecast days (1 to 7), refresh period, and rain, wind and heat thresholds, saved with a reason and an audit log.
- No new permission key, role or grants on existing data.
