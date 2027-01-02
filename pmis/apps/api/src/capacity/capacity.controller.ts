import { Controller, Get, Query } from '@nestjs/common';
import { CapacityPlanDto, CapacityService } from './capacity.service';

/** Contract 0.15.595 (migration 0666): GET /capacity/plan (the weekly load per region and skill), GET and PUT /settings/capacity-plan (crews, skills, efforts). */
@Controller()
export class CapacityController {
  constructor(private readonly svc: CapacityService) {}

  @Get('capacity/plan')
  plan(@Query() q: Record<string, unknown>): Promise<CapacityPlanDto> {
    return this.svc.plan(q);
  }

}
