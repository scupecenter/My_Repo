import { Controller, Get, Param } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { EntityPageService } from "./entity-page.service";

/** 0.15.10841 (LH-9): GET /entities/{kind}/{id}/page, the page of any kind of record in the entity catalogue. */
@Controller("entities")
export class EntityPageController {
  constructor(private readonly svc: EntityPageService) {}

  @Get(":kind/:id/page")
  page(@Auth() auth: AuthContext, @Param("kind") kind: string, @Param("id") id: string) {
    return this.svc.page(auth, kind, id);
  }
}
