import { Body, Controller, Get, Param, Patch } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { CommitteePolicyService } from './committee-policy.service';

/** The committee policy link report (m209): GET /reports/committee-policy, PATCH /reports/committee-policy/{key}. */
@Controller('reports/committee-policy')
export class CommitteePolicyController {
  constructor(private readonly policies: CommitteePolicyService) {}

  @Get()
  report(@Auth() auth: AuthContext) {
    return this.policies.report(auth);
  }

  @Patch(':key')
  setLink(@Auth() auth: AuthContext, @Param('key') key: string, @Body() body: unknown) {
    return this.policies.setLink(auth, key, body);
  }
}
