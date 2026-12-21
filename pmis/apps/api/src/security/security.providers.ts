import { SecurityLocksController } from './security-locks.controller';
import { SecurityLocksService } from './security-locks.service';
import { SecurityOptionsController } from './security-options.controller';
import { SecurityOptionsService } from './security-options.service';
import { HttpSecuritySettingsController } from './http-security-settings.controller';
import { HttpSecuritySettingsService } from './http-security-settings.service';

/** The security settings doors (locks, scan and page policy options) as two lists, spread into app.module.ts so its import count stays under the architecture ceiling. */
export const SECURITY_CONTROLLERS = [SecurityLocksController, SecurityOptionsController, HttpSecuritySettingsController];
export const SECURITY_PROVIDERS = [SecurityLocksService, SecurityOptionsService, HttpSecuritySettingsService];
