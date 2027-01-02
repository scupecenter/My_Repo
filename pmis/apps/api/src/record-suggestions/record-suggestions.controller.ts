import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { RecordSuggestionsService } from "./record-suggestions.service";

/** Contract tag `locks`: suggestions mode on a locked record, and the presence settings (migration 10461). */
@Controller("record-suggestions")
export class RecordSuggestionsController {
  constructor(private readonly suggestions: RecordSuggestionsService) {}

  @Get("presence-settings")
  presenceSettings() {
    return this.suggestions.presenceSettings();
  }

  @Put("presence-settings")
  savePresenceSettings(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown) {
    return this.suggestions.savePresenceSettings(auth, ifMatch, body);
  }

  @Get(":kind/:id")
  list(@Param("kind") kind: string, @Param("id") id: string) {
    return this.suggestions.list(kind, id);
  }

  @Post(":kind/:id")
  @HttpCode(201)
  create(@Auth() auth: AuthContext, @Param("kind") kind: string, @Param("id") id: string, @Body() body: unknown) {
    return this.suggestions.create(auth, kind, id, body);
  }

  @Post(":id/decide")
  @HttpCode(200)
  decide(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.suggestions.decide(auth, id, body);
  }

  @Post(":id/withdraw")
  @HttpCode(200)
  withdraw(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.suggestions.withdraw(auth, id, body);
  }
}
