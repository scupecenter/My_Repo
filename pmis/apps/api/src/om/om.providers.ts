import { OmFacController } from './om-fac.controller';
import { OmFacService } from './om-fac.service';

/** O&M wiring as two lists, spread into app.module.ts (area provider list). */
export const OM_CONTROLLERS = [OmFacController];
export const OM_PROVIDERS = [OmFacService];
