import { Controller, Get, Header, Query } from "@nestjs/common";
import { KnowledgeService } from "./knowledge.service";

/** Knowledge base: the lessons of the project (contract tag `insights`, 0.15.8603). The session guard is global; the module right and regions are checked in the service. */
@Controller("knowledge")
export class KnowledgeController {
  constructor(private readonly svc: KnowledgeService) {}

  @Get("lessons")
  @Header("Cache-Control", "no-store")
  lessons(@Query() q: Record<string, unknown>) {
    return this.svc.lessons(q);
  }
}
