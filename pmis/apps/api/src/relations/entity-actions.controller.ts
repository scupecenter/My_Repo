import { Controller, Delete, Get, HttpCode, Param, Put, Query } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { EntityActionsService } from "./entity-actions.service";

/** 0.15.927 (FR-6b..d): follow, labels and activity of any record whose kind has the feature. */
@Controller()
export class EntityActionsController {
  constructor(private readonly svc: EntityActionsService) {}

  @Put("entities/:kind/:id/follow")
  @HttpCode(200)
  follow(@Auth() auth: AuthContext, @Param("kind") kind: string, @Param("id") id: string) {
    return this.svc.followOn(auth, kind, id);
  }

  @Delete("entities/:kind/:id/follow")
  @HttpCode(204)
  unfollow(@Auth() auth: AuthContext, @Param("kind") kind: string, @Param("id") id: string) {
    return this.svc.followOff(auth, kind, id);
  }

  @Get("entities/:kind/:id/labels")
  labels(@Auth() auth: AuthContext, @Param("kind") kind: string, @Param("id") id: string) {
    return this.svc.labelsOf(auth, kind, id);
  }

  @Get("entities/:kind/:id/activity")
  activity(@Auth() auth: AuthContext, @Param("kind") kind: string, @Param("id") id: string, @Query() q: Record<string, unknown>) {
    return this.svc.activity(auth, kind, id, q);
  }
}
