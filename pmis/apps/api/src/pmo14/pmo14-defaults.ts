/**
 * pmo14 unified defaults (item 5): one owner for both pmo14 surfaces
 * (benefits + readiness). Both ship OFF by default; an admin enables each
 * surface from Settings (ai48.pmo14-benefits / ai48.pmo14-readiness) after
 * review. No surface activates itself.
 */
export const PMO14_BENEFITS_DEFAULTS: Record<string, unknown> = { enabled: false, reconciliationTolerancePercent: 1, exceptionRateThresholdPercent: 10, controlTowerSlaHours: { critical: 4, high: 24, medium: 72, low: 168 }, boardPackSections: ['portfolio', 'finance', 'risks', 'gates', 'benefits', 'decisions'], knownTables: ['benefits_realization', 'projects', 'portfolios'], forecastBandPercent: 10, splitThresholdAmount: 10000, splitWindowDays: 7, ai: { retentionDays: 90, noTrainingOnCustomerData: true, sensitivity: 'internal', killSwitch: false, costLimitPerRun: 0, defaultMode: 'read/draft' }, channels: { web: true, connect: true, mobile: true }, hierarchy: ['global', 'tenant', 'project', 'role', 'user'] };
export const PMO14_READINESS_DEFAULTS: Record<string, unknown> = { enabled: false, killSwitch: false, minConfidence: 0.7, healthWarnBelow: 60, dependencyMaxDepth: 10, readinessRequired: ['grid_power', 'optical_fiber', 'materials', 'permits'], coverageMinPct: 90, changeMaxDays: 30, changeMaxCost: 100000, changeMaxQualityRisk: 70, approvalRequired: true, noTrainingOnCustomerData: true, piiMasking: true, retentionDays: 365, costLimitPerRun: 0, humanReviewBeforeOfficial: true };
