import { Design48MobileController } from '../ai-design48/mobile.controller';
import { Design48MobileService } from '../ai-design48/mobile.service';
import { PerfController } from './perf.controller';
import { PerfService } from './perf.service';

/** The safe-performance UI surface (perf settings + Connect Mobile) as two lists, spread into app.module.ts. */
export const PERF_UI_CONTROLLERS = [PerfController, Design48MobileController];
export const PERF_UI_PROVIDERS = [PerfService, Design48MobileService];
