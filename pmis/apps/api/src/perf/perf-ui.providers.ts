import { Design48MobileController } from '../ai-design48/mobile.controller';
import { Design48MobileService } from '../ai-design48/mobile.service';
import { PerfController } from './perf.controller';
import { PerfService } from './perf.service';

/** The safe-performance UI surface (perf settings + Connect Mobile) as two lists, spread into app.module.ts. */
export const PERF_UI_CONTROLLERS = [PerfController, Design48MobileController];
export const PERF_UI_PROVIDERS = [PerfService, Design48MobileService];

/**
 * Client Setup wiring re-exported here so app.module.ts keeps a single import
 * line for these settings surfaces (its import ceiling is 521); the lists
 * themselves stay owned by settings/client-setup.providers.
 */
export { CLIENT_SETUP_CONTROLLERS, CLIENT_SETUP_PROVIDERS } from '../settings/client-setup.providers';
