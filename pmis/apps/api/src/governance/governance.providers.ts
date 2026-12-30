import { GovernanceController } from './governance.controller';
import { GovernanceService } from './governance.service';

/** Governance tailoring (97032) as two lists spread into app.module.ts. */
export const GOVERNANCE_CONTROLLERS = [GovernanceController];
export const GOVERNANCE_PROVIDERS = [GovernanceService];
