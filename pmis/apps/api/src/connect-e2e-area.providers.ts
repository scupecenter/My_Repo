/**
 * Connect area wiring as lists, spread into app.module.ts so it stays under its import ceiling:
 * messages, Ask, advanced Connect and the 9631 end-to-end encryption controllers/services.
 */
import { ConnectAdvancedController } from './connect-advanced/connect-advanced.controller';
import { ConnectAdvancedService } from './connect-advanced/connect-advanced.service';
import { ConnectAskController } from './connect-ask/connect-ask.controller';
import { ConnectAskService } from './connect-ask/connect-ask.service';
import { E2eEncryptionController } from './messages/e2e-encryption.controller';
import { E2eEncryptionService } from './messages/e2e-encryption.service';
import { MessagesController } from './messages/messages.controller';
import { MessagesService } from './messages/messages.service';
import { DbDoorService } from './platform/db-door';
import { E2eSettingsController } from './settings/e2e-settings.controller';
import { E2eSettingsService } from './settings/e2e-settings.service';

export const CONNECT_AREA_CONTROLLERS = [MessagesController, ConnectAskController, ConnectAdvancedController, E2eEncryptionController, E2eSettingsController];
export const CONNECT_AREA_PROVIDERS = [MessagesService, ConnectAskService, ConnectAdvancedService, E2eEncryptionService, E2eSettingsService, DbDoorService];
