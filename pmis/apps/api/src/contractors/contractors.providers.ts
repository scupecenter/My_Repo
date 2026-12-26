import { ContractorsController } from './contractors.controller';
import { ContractorsService } from './contractors.service';
import { ExternalGatewayController } from './external-gateway.controller';
import { ExternalGatewayService } from './external-gateway.service';
import { PortalController } from './portal.controller';
import { PortalService } from './portal.service';
import { GatewayAutomationService } from './gateway-automation.service';

/** Contractors, external gateway (12708) and portal workspace (12730) and gateway automation (999691) wiring as two lists, spread into app.module.ts (area provider list, so app.module imports stay at the ceiling). */
export const CONTRACTORS_CONTROLLERS = [ContractorsController, ExternalGatewayController, PortalController];
export const CONTRACTORS_PROVIDERS = [ContractorsService, ExternalGatewayService, PortalService, GatewayAutomationService];
