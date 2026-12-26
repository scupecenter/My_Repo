/** Connect E2E wiring (9631) as lists, spread into app.module.ts so it stays under its import ceiling. */
import { E2eEncryptionController } from './messages/e2e-encryption.controller';
import { E2eSettingsController } from './settings/e2e-settings.controller';
import { E2eEncryptionService } from './messages/e2e-encryption.service';
import { E2eSettingsService } from './settings/e2e-settings.service';
import { DbDoorService } from './platform/db-door';

export const CONNECT_E2E_CONTROLLERS = [E2eEncryptionController, E2eSettingsController];
export const CONNECT_E2E_PROVIDERS = [E2eEncryptionService, E2eSettingsService, DbDoorService];
