import { CallsController } from './calls.controller';
import { CallsSettingsController } from '../settings/calls-settings.controller';
import { CallsService } from './calls.service';

/**
 * Calls in Connect (migration 8064) as two lists spread into app.module.ts,
 * so the module import ceiling holds.
 */
export const CALLS_CONTROLLERS = [CallsController, CallsSettingsController];
export const CALLS_PROVIDERS = [CallsService];
