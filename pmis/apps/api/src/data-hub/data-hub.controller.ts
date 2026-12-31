import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { DataHubService } from './data-hub.service';

/** The Data hub landing page: batches waiting for the caller, template changes and the caller's last template downloads. Read only. */
@Controller('data-hub')
export class DataHubController {
  constructor(private readonly hub: DataHubService) {}

  @Get('summary')
  summary(@Auth() auth: AuthContext) {
    return this.hub.summary(auth);
  }

  // FEAT-27 high-volume time series store
  @Get('timeseries/dashboard')
  tsDashboard(@Auth() auth: AuthContext) { return this.hub.tsDashboard(auth); }
  @Post('timeseries/series') @HttpCode(200)
  tsSeries(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.hub.tsSeriesSave(auth, body);
  }
  @Post('timeseries/ingest') @HttpCode(200)
  tsIngest(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.hub.tsIngest(auth, body);
  }
  @Post('timeseries/retention') @HttpCode(200)
  tsRetention(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.hub.tsRetention(auth, body);
  }
}
