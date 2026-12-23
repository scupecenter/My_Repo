import { ExternalMonitorController } from '../settings/external-monitor.controller';
import { ExternalMonitorService } from './external-monitor.service';

/** External independent monitoring wiring (app.module import ceiling):
 * ARCH46-21 (12621) registers through this list. */
export const EXTERNAL_MONITOR_CONTROLLERS = [ExternalMonitorController];
export const EXTERNAL_MONITOR_PROVIDERS = [ExternalMonitorService];
