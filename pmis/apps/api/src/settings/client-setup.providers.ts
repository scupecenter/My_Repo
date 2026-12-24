import { TrialGateService } from '../auth/trial-gate.service';
import { ClientBrandingPublicController, ClientSetupController } from './client-setup.controller';
import { ClientSetupService } from './client-setup.service';
import { ClientSetupOnboardingController } from './client-setup-onboarding.controller';
import { ClientSetupOnboardingService } from './client-setup-onboarding.service';
import { ClientSetupImportProfileRegistration } from './client-setup-import.profile';
import { Day0WizardController, SectorBlueprintsController } from './day0-blueprints.controller';
import { Day0BlueprintsService } from './day0-blueprints.service';

/**
 * Client Setup (10860 branding/trial, 12230 system footer, 10870 migration/import + checklist) as two lists
 * spread into app.module.ts, so the module import ceiling holds. The trial
 * gate rides with it: the client trial setting owns its behaviour, and the
 * session guard and ClientSetupService inject the same instance.
 */
export const CLIENT_SETUP_CONTROLLERS = [ClientSetupController, ClientBrandingPublicController, ClientSetupOnboardingController, Day0WizardController, SectorBlueprintsController];
export const CLIENT_SETUP_PROVIDERS = [ClientSetupService, TrialGateService, ClientSetupOnboardingService, ClientSetupImportProfileRegistration, Day0BlueprintsService];
