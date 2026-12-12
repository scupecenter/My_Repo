import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { CalculatedFieldsService, type CalculatedField } from './calculated-fields.service';

@Controller('reports/calculated-fields')
export class CalculatedFieldsController {
  constructor(private readonly service: CalculatedFieldsService) {}

  /** The calculated fields of a report, with their definitions, in position order. */
  @Get()
  list(@Query('report_id') reportId: string): Promise<CalculatedField[]> {
    return this.service.list(reportId);
  }

  /** The columns of a report for running and exporting: its own columns plus the calculated fields. */
  @Get('run-columns')
  runColumns(@Query('report_id') reportId: string) {
    return this.service.runColumns(reportId);
  }

  /** Validates a formula against a report before saving (columns, types, cycles, caps). */
  @Post('validate')
  @HttpCode(200)
  validate(@Body() body: unknown): Promise<{ valid: boolean; errors: string[] }> {
    return this.service.validate(body);
  }

  /** Previews a formula over sample rows the caller supplies. */
  @Post('preview')
  @HttpCode(200)
  preview(@Body() body: unknown): Promise<{ valid: boolean; errors: string[]; values: unknown[] }> {
    return this.service.preview(body);
  }

  /** Creates or edits a calculated field (reports.edit, reason, If-Match on row_version). */
  @Post('save')
  save(@Body() body: unknown): Promise<CalculatedField> {
    return this.service.save(body);
  }

  /** Deletes a calculated field (reports.edit, reason, audited). */
  @Post(':id/delete')
  @HttpCode(200)
  remove(@Param('id') id: string, @Body() body: unknown): Promise<{ id: string; deleted: boolean }> {
    return this.service.remove(id, body);
  }
}
