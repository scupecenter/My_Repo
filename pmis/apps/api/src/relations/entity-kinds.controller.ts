import { Controller, Get } from "@nestjs/common";
import { EntityKindsService } from "./entity-kinds.service";

/** 0.15.921 (FR-1): the entity kinds catalogue, read by anyone signed in, labels and active flag edited in Settings. */
@Controller()
export class EntityKindsController {
  constructor(private readonly svc: EntityKindsService) {}

  @Get("entity-kinds")
  list() {
    return this.svc.list();
  }

}
