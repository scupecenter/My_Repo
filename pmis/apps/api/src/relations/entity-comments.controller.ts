import { Controller, Get, Param, Query } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { EntityCommentsService } from "./entity-comments.service";

/** 0.15.925 (FR-6): the comment thread of any record whose kind has the comments feature. */
@Controller()
export class EntityCommentsController {
  constructor(private readonly svc: EntityCommentsService) {}

  @Get("entities/:kind/:id/comments")
  list(@Auth() auth: AuthContext, @Param("kind") kind: string, @Param("id") id: string, @Query() q: Record<string, unknown>) {
    return this.svc.list(auth, kind, id, q);
  }
}
