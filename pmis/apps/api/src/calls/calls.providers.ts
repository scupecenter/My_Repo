import { CallsController } from './calls.controller';
import { CallsService } from './calls.service';
import { CallsDeliveryService } from './calls-delivery.service';

/**
 * Calls in Connect (migration 8064) as two lists spread into app.module.ts
 * through the settings area provider list, so the module import ceiling
 * holds and no calls<->settings import cycle forms (the settings controller
 * lives in settings/ and registers with SETTINGS_CONTROLLERS).
 */
export const CALLS_CONTROLLERS = [CallsController];
export const CALLS_PROVIDERS = [CallsService, CallsDeliveryService];
