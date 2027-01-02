import { Body, Controller, Get, HttpCode, Param, Post, Put } from "@nestjs/common";
import { UserMemoryService } from "./user-memory.service";

/** The caller's own record memory and recent filters (contract tag `me`, 0.15.1402). */
@Controller("me")
export class UserMemoryController {
  constructor(private readonly svc: UserMemoryService) {}

  @Get("memory")
  list() {
    return this.svc.list();
  }

  @Post("memory/import")
  @HttpCode(200)
  importMemory(@Body() body: unknown) {
    return this.svc.importMemory(body);
  }

  @Put("memory/:kind")
  save(@Param("kind") kind: string, @Body() body: unknown) {
    return this.svc.save(kind, body);
  }
}
