import { ContractorsController } from './contractors.controller';
import { ContractorsService } from './contractors.service';
import { ExternalGatewayController } from './external-gateway.controller';
import { ExternalGatewayService } from './external-gateway.service';

/** Contractors + external gateway wiring as two lists, spread into app.module.ts (area provider list, so app.module imports stay at the ceiling). */
export const CONTRACTORS_CONTROLLERS = [ContractorsController, ExternalGatewayController];
export const CONTRACTORS_PROVIDERS = [ContractorsService, ExternalGatewayService];
