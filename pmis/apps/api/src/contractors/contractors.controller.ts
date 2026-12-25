import { Controller, Get } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { ContractorPerformanceService } from './contractor-performance.service';
import { ContractorsService } from './contractors.service';

/** P4b (contract 0.12.9, migration 0061): Contractors and Procurement reports (Q142, Q145) and the contractor rules (Q147, D145b). */
@Controller()
export class ContractorsController {
  constructor(private readonly svc: ContractorsService, private readonly perf: ContractorPerformanceService) {}

  @Get('reports/team-scope-mismatch')
  mismatch(@Auth() auth: AuthContext) {
    return this.svc.mismatch(auth);
  }

  @Get('reports/contractors-completeness')
  completeness(@Auth() auth: AuthContext) {
    return this.svc.completeness(auth);
  }

  @Get('reports/contractor-performance')
  performance(@Auth() auth: AuthContext) {
    return this.perf.report(auth);
  }

  @Get('reports/grid-power-optical-fiber-counts')
  gridPowerOpticalFiberCounts() {
    return this.svc.gridPowerOpticalFiberCounts();
  }

}
