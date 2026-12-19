import { TrialGateService } from '../auth/trial-gate.service';
import { ClientBrandingPublicController, ClientSetupController } from './client-setup.controller';
import { ClientSetupService } from './client-setup.service';

/**
 * Client Setup (10860 branding/trial, 12230 system footer) as two lists
 * spread into app.module.ts, so the module import ceiling holds. The trial
 * gate rides with it: the client trial setting owns its behaviour, and the
 * session guard and ClientSetupService inject the same instance.
 */
export const CLIENT_SETUP_CONTROLLERS = [ClientSetupController, ClientBrandingPublicController];
export const CLIENT_SETUP_PROVIDERS = [ClientSetupService, TrialGateService];
