import { Body, Controller, Delete, Get, Param, Post } from '@nestjs/common';
import { Auth } from '../auth/auth.decorator';
import type { AuthContext } from '../auth/auth.types';
import { PasteTemplatesService } from './paste-templates.service';

/** C5-16 (0.15.10563): save pasted name lists as templates, per person. */
@Controller('paste-templates')
export class PasteTemplatesController {
  constructor(private readonly templates: PasteTemplatesService) {}

  @Get()
  list(@Auth() auth: AuthContext) {
    return this.templates.list(auth);
  }

  @Post()
  save(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.templates.save(auth, body);
  }

  @Delete(':id')
  remove(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.templates.remove(auth, id);
  }
}
