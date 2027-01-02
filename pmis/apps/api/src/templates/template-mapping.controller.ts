import { Body, Controller, Get, HttpCode, Post, Put, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { MappingService } from './mapping.service';

/** Q207: the template mapping screen; Q8 / Q10: the import aliases (tag templates). Signed system templates are the only import path. */
@Controller()
export class TemplateMappingController {
  constructor(private readonly mapping: MappingService) {}

  @Get('template-mapping')
  get(@Auth() auth: AuthContext) { return this.mapping.get(auth); }

  @Post('template-mapping')
  @HttpCode(200)
  save(@Auth() auth: AuthContext, @Body() body: unknown) { return this.mapping.save(auth, body); }

  @Get('import-aliases')
  aliases(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) { return this.mapping.aliases(auth, q); }

  @Put('import-aliases')
  saveAlias(@Auth() auth: AuthContext, @Body() body: unknown) { return this.mapping.saveAlias(auth, body); }

  @Get('import-header-aliases')
  headerAliases(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) { return this.mapping.headerAliases(auth, q); }

  @Put('import-header-aliases')
  saveHeaderAlias(@Auth() auth: AuthContext, @Body() body: unknown) { return this.mapping.saveHeaderAlias(auth, body); }
}
