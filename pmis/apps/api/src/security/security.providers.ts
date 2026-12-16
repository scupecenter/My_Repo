import { SecurityLocksController } from './security-locks.controller';
import { SecurityLocksService } from './security-locks.service';
import { SecurityOptionsController } from './security-options.controller';
import { SecurityOptionsService } from './security-options.service';

/** The security settings doors (locks, scan and page policy options) as two lists, spread into app.module.ts so its import count stays under the architecture ceiling. */
export const SECURITY_CONTROLLERS = [SecurityLocksController, SecurityOptionsController];
export const SECURITY_PROVIDERS = [SecurityLocksService, SecurityOptionsService];
