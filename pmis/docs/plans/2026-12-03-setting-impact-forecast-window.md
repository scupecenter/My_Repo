# Affected-preview of the forecast window (SL-7, stacked on the setting impact preview)

No migration, no table, no RLS, no role, no permission key, no endpoint. Read-only and worked out in the browser.

- **Setting**: `dashboard.forecast_window_weeks` (2 to 12, default 4). The forecast is not stored; it is drawn when the progress curve card opens.
- **Preview**: the confirm step of Settings > Dashboard > Forecast window shows the date the curve reaches 100% with the saved weeks and with the proposed weeks, and the difference in days. It uses `forecastFull` and `weeklyVelocity` on the same points as the card (`lib/useCurvePoints.ts`, shared with the card) and the saved forecast method.
- **Why no endpoint**: the figure is already computed in the browser from `GET /project-status/snapshots` and `GET /dashboard/progress-curve`; a second server computation could drift from the card.
- **Rights**: unchanged. The save keeps its right (admin.settings edit, reason, If-Match, audit). If the points cannot be read the step says so and the save works as before.
- **Tests**: web `forecastWindow.test.tsx` (confirm step shows both dates), the card test `dashboardScurve.test.tsx` is unchanged and passes.
- **Rollout**: one of the quick-save settings in SL-7 (carrier PR #903 keeps the list).
