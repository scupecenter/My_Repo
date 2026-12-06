import { Controller, Get } from '@nestjs/common';
import { InstallationService } from './installation.service';

/** The installation values (SET-PROP-6): read-only, System Admin only, contract tag `settings`. */
@Controller('settings')
export class InstallationController {
  constructor(private readonly installation: InstallationService) {}

  @Get('installation')
  get() {
    return this.installation.installation();
  }
}
