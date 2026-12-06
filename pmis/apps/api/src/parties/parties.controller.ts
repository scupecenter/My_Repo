import { Controller, Get, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import type { Query as QueryParams } from '../common/query';
import { PartiesService } from './parties.service';

/** U-21 step 1: one picker over people and companies (contract 0.15.4033). Read only. */
@Controller('parties')
export class PartiesController {
  constructor(private readonly parties: PartiesService) {}

  @Get('picker')
  picker(@Auth() auth: AuthContext, @Query() query: QueryParams) {
    return this.parties.picker(auth, query);
  }
}
