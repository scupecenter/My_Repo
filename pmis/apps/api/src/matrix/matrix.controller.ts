import { Body, Controller, Delete, Get, Headers, Param, Patch, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { MatrixCoverageDto, MatrixDto, MatrixService } from './matrix.service';

/** Responsibility Matrix (contract tag `matrix`, P1-BE-12). */
@Controller('matrix')
export class MatrixController {
  constructor(private readonly matrix: MatrixService) {}

  @Get()
  async get(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>, @Res({ passthrough: true }) res: Response): Promise<MatrixDto> {
    const m = await this.matrix.get(auth, q);
    res.setHeader('ETag', etagHeader(m.version));
    return m;
  }

  /** GET /matrix/coverage (0.15.94): the cells nobody can act on, per row, region and level. Read only. */
  @Get('coverage')
  coverage(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>): Promise<MatrixCoverageDto> {
    return this.matrix.coverage(auth, q);
  }

  /** GET /matrix/levels (0.15.1172, FR-7 phase 1): how every kind of record is approved, in one shape. Read only, admin only, changes nothing. */
  @Get('levels')
  levels() {
    return this.matrix.levelOverview();
  }

  /** GET /matrix/levels/resolve (0.15.9520, FR-7 phases 2 and 3): the rule and the people who may act at one level of one task, register record or snag. Read only, admin only. */
  @Get('levels/resolve')
  resolveLevel(@Query() q: Record<string, unknown>) {
    return this.matrix.resolveLevel(q);
  }

  /** GET /matrix/simulate (0.15.100): who would hold L1 and L2 for a site and a task or register. Read only, admin only. */
  @Get('simulate')
  simulate(@Query() q: Record<string, unknown>) {
    return this.matrix.simulate(q);
  }

  @Patch()
  async patch(
    @Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response,
  ): Promise<MatrixDto> {
    const m = await this.matrix.patch(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(m.version));
    return m;
  }

  /** DELETE /matrix/cells/{cell_id}: removes a region or task override cell (Q86); the row default applies again. */
  @Delete('cells/:id')
  async removeCell(
    @Auth() auth: AuthContext, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Query() q: Record<string, unknown>,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MatrixDto> {
    const m = await this.matrix.deleteCell(auth, id, ifMatch, q);
    res.setHeader('ETag', etagHeader(m.version));
    return m;
  }
}
