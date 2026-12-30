import { MethodologyController } from './methodology.controller';
import { MethodologyService } from './methodology.service';
import { MethodologySettingsController } from '../settings/methodology.controller';
import { MethodologyLinkageController } from '../methodology-linkage/methodology-linkage.controller';
import { MethodologyLinkageService } from '../methodology-linkage/methodology-linkage.service';

/** Multi-methodology (97033) as two lists spread into app.module.ts. */
export const METHODOLOGY_CONTROLLERS = [MethodologyController, MethodologySettingsController, MethodologyLinkageController];
export const METHODOLOGY_PROVIDERS = [MethodologyService, MethodologyLinkageService];
