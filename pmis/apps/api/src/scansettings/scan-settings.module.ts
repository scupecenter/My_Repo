import { Module } from "@nestjs/common";
import { AccessModule } from "../access/access.module";
import { AuthModule } from "../auth/auth.module";
import { ScanSettingsController } from "./scan-settings.controller";
import { ScanSettingsService } from "./scan-settings.service";

@Module({ imports: [AuthModule, AccessModule], controllers: [ScanSettingsController], providers: [ScanSettingsService] })
export class ScanSettingsModule {}
