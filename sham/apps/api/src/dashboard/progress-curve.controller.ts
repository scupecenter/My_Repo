import { Controller, Get, Header, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { ProgressCurveService } from './progress-curve.service';

/** The progress curve computed from task data (contract tag `dashboard`, 0.15.1190). */
@Controller('dashboard/progress-curve')
export class ProgressCurveController {
  constructor(private readonly svc: ProgressCurveService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  get(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.svc.get(auth, q);
  }
}
