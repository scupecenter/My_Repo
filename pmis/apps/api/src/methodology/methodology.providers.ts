import { MethodologyController } from './methodology.controller';
import { MethodologyService } from './methodology.service';
import { MethodologySettingsController } from '../settings/methodology.controller';

/** Multi-methodology (97033) as two lists spread into app.module.ts. */
export const METHODOLOGY_CONTROLLERS = [MethodologyController, MethodologySettingsController];
export const METHODOLOGY_PROVIDERS = [MethodologyService];
