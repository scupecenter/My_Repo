import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import { ExportAction } from "../security/export-lock";
import { AiAnswersService, type AiSavedAnswer } from "./ai-answers.service";

/** Contract 0.15.9589: save an AI answer as a report (owner only), list, read, delete, and export it (Markdown or CSV; the export lock applies). */
@Controller()
export class AiAnswersController {
  constructor(private readonly svc: AiAnswersService) {}

  @Post("ai/answers")
  @HttpCode(200)
  async save(@Body() body: unknown): Promise<AiSavedAnswer> {
    return this.svc.save(body);
  }

  @Get("ai/answers")
  async list(@Query() q: unknown) {
    return this.svc.list(q);
  }

  @Get("ai/answers/:id")
  async get(@Param("id") id: string): Promise<AiSavedAnswer> {
    return this.svc.get(id);
  }

  @Delete("ai/answers/:id")
  @HttpCode(204)
  async remove(@Param("id") id: string): Promise<void> {
    await this.svc.remove(id);
  }

  @ExportAction()
  @Get("ai/answers/:id/export")
  async exportFile(@Param("id") id: string, @Query("format") format: string | undefined, @Res({ passthrough: true }) res: Response): Promise<string> {
    const f = await this.svc.exportFile(id, format);
    res.setHeader("Content-Type", f.contentType);
    res.setHeader("Content-Disposition", `attachment; filename="${f.filename}"`);
    return f.body;
  }
}
