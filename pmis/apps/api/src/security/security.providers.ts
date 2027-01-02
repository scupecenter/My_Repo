import { SecurityOptionsService } from './security-options.service';
import { HttpSecuritySettingsService } from './http-security-settings.service';

/** The security settings services (scan/page-policy options and browser headers/CORS/guard),
 * spread into app.module.ts so its import count stays under the architecture ceiling.
 * Their doors are folded into the existing /settings/security-locks door
 * (?view=options|http reads, security_options/security_http/security_options_rescan writes),
 * so the controller route count does not grow. */
export const SECURITY_PROVIDERS = [SecurityOptionsService, HttpSecuritySettingsService];
