import { Controller, Get } from '@nestjs/common';
import { StartChecklistService } from './start-checklist.service';

/** Project start checklist (contract tag `settings`, 0.15.660): read only, computed from live state. */
@Controller('settings')
export class StartChecklistController {
  constructor(private readonly svc: StartChecklistService) {}

  @Get('start-checklist')
  get() {
    return this.svc.get();
  }
}
