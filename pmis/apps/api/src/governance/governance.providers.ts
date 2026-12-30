import { GovernanceController } from './governance.controller';
import { GovernanceService } from './governance.service';
import { GovernanceTailoringSettingsController } from '../settings/governance-tailoring.controller';

/** Governance tailoring (97032) as two lists spread into app.module.ts. */
export const GOVERNANCE_CONTROLLERS = [GovernanceController, GovernanceTailoringSettingsController];
export const GOVERNANCE_PROVIDERS = [GovernanceService];
