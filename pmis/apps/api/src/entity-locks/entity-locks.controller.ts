import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Put, Query } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { oneParam, type Query as Q } from "../common/query";
import { EntityLocksService } from "./entity-locks.service";

/** Contract tag `locks`: lock and unlock a Warehouse item or movement, a Daily Plan or one of its rows, or a column of them (migration 0565). Contract 0.15.10440 (migration 10440, C4-1) adds the five record kinds (site, company, task, snag, document) to the column locks, the lock state of one record, and the per-kind enable switches. */
@Controller("entity-locks")
export class EntityLocksController {
  constructor(private readonly locks: EntityLocksService) {}

  @Get()
  list(@Query() q: Q) {
    return this.locks.list(oneParam(q, "kind"));
  }

  @Get("columns/settings")
  columnSettings() {
    return this.locks.columnSettings();
  }

  @Put("columns/settings")
  saveColumnSettings(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown) {
    return this.locks.saveColumnSettings(auth, ifMatch, body);
  }

  @Get(":kind/:id/lock")
  state(@Param("kind") kind: string, @Param("id") id: string) {
    return this.locks.state(kind, id);
  }

  @Post("columns/:kind/:field")
  @HttpCode(200)
  lockColumn(@Auth() auth: AuthContext, @Param("kind") kind: string, @Param("field") field: string, @Body() body: unknown) {
    return this.locks.setColumnLock(auth, kind, field, body, true);
  }

  @Delete("columns/:kind/:field")
  @HttpCode(200)
  unlockColumn(@Auth() auth: AuthContext, @Param("kind") kind: string, @Param("field") field: string, @Body() body: unknown) {
    return this.locks.setColumnLock(auth, kind, field, body, false);
  }

  @Post(":kind/:id")
  @HttpCode(200)
  lock(@Auth() auth: AuthContext, @Param("kind") kind: string, @Param("id") id: string, @Body() body: unknown) {
    return this.locks.setLock(auth, kind, id, body, true);
  }

  @Delete(":kind/:id")
  @HttpCode(200)
  unlock(@Auth() auth: AuthContext, @Param("kind") kind: string, @Param("id") id: string, @Body() body: unknown) {
    return this.locks.setLock(auth, kind, id, body, false);
  }
}
