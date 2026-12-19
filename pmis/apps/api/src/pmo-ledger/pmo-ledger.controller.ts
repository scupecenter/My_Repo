import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { PmoLedgerService } from './pmo-ledger.service';

/** PMO central hub ledger: stock, per-project allocation through a request, reports by project. */
@Controller('pmo-ledger')
export class PmoLedgerController {
  constructor(private readonly svc: PmoLedgerService) {}

  @Get('status') status() { return this.svc.status(); }

  @Post('settings') @HttpCode(200)
  saveSettings(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.saveSettings(auth, body); }

  @Post('accounts') @HttpCode(200)
  createAccount(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.createAccount(auth, body); }

  @Post('allocations') @HttpCode(200)
  setAllocation(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.setAllocation(auth, body); }

  @Post('entries') @HttpCode(200)
  addEntry(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.addEntry(auth, body); }
}
