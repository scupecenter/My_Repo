import { Injectable } from '@nestjs/common';
import { AccessService } from '../access/access.service';
import { Design48SurfaceService } from '../ai-design48/surface.service';
import { DbService } from '../db/db.service';
import { PMO14_OWNER, ownershipErrors } from '../pmo-governance/ownership.rules';
import { PMO14_BENEFITS_OPS, runPmo14Benefits } from './pmo14-benefits.dispatch';

const PMO14_ITEMS = ["APPROVED38-01", "APPROVED38-02", "APPROVED38-09", "APPROVED38-13", "APPROVED38-14", "APPROVED38-17", "APPROVED38-19", "APPROVED38-20", "APPROVED38-22", "APPROVED38-36", "AI-10.01", "AI-10.03", "AI-10.04", "AI-10.05"] as const;
const PMO14_SETTINGS_KEY = 'ai48.pmo14-benefits';
const PMO14_DEFAULTS: Record<string, unknown> = { enabled: true, reconciliationTolerancePercent: 1, exceptionRateThresholdPercent: 10, controlTowerSlaHours: { critical: 4, high: 24, medium: 72, low: 168 }, boardPackSections: ['portfolio', 'finance', 'risks', 'gates', 'benefits', 'decisions'], knownTables: ['benefits_realization', 'projects', 'portfolios'], forecastBandPercent: 10, splitThresholdAmount: 10000, splitWindowDays: 7, ai: { retentionDays: 90, noTrainingOnCustomerData: true, sensitivity: 'internal', killSwitch: false, costLimitPerRun: 0, defaultMode: 'read/draft' }, channels: { web: true, connect: true, mobile: true }, hierarchy: ['global', 'tenant', 'project', 'role', 'user'] };
const PMO14_OUT_OF_SCOPE = ['no duplicate portfolio or benefits store in consumers; site grouping is grouping only','no uncited AI finance or contractor number','AI financial edit only via the AI-03.16 path with strengthened approval; default read/draft','the proposer never approves their own item','anomaly output is a human-review signal only, never an automatic action','board pack is generated from Report Center, never a manual copy','a gate pass without assurance evidence is blocked'] as const;

/**
 * Persisted pmo14 benefits surface (one pmo14 owner, benefits interface) (APPROVED38-01/02/09/13/14/17/19/20/22/36,
 * AI-10.01/03/04/05) on the one shared Design48SurfaceService owner:
 * stored hierarchical settings, scoped records with links/events/audit,
 * notification outbox and a background trigger tick. Permissions are the
 * real grid (module.action); scope is server-derived in the database
 * doors. No body scope is trusted.
 */
@Injectable()
export class Pmo14BenefitsService extends Design48SurfaceService {
  constructor(db: DbService, access: AccessService) {
    super(db, access, {
      group: 'pmo14-benefits', route: 'pmo/benefits/complete', items: PMO14_ITEMS,
      settingsKey: PMO14_SETTINGS_KEY, defaults: PMO14_DEFAULTS,
      operations: PMO14_BENEFITS_OPS, outOfScope: PMO14_OUT_OF_SCOPE, run: runPmo14Benefits,
    });
    // One pmo14 owner (999990): this surface is an interface of PMO14_OWNER,
    // never a second writer; a conflicting claim fails construction.
    const ownership = ownershipErrors([
      { concern: 'pmo14', module: PMO14_OWNER, access: 'write' }]);
    if (ownership.length) throw new Error(ownership.join(', '));
  }
}
