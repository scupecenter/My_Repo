import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { AccessService } from '../access/access.service';

/**
 * The switch of the shared EXIF reader (ENG-21, contract 0.15.2950, migration 2950): setting media.exif_reader, Settings > Documents > Media. `use_device_fix`
 * (OFF by default): a photo from the in-app camera has no EXIF block, so its device clock stands in for the missing capture date and its device point for the
 * missing EXIF point. A photo that has EXIF is never changed by it. Nothing here changes a right.
 */
const putBody = z.object({ use_device_fix: z.boolean(), reason: z.string().trim().min(3).max(1000) }).strict();
export interface ExifSettings {
  use_device_fix: boolean; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null; version: number; can_edit: boolean;
}

@Injectable()
export class ExifReaderService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly stepUp: StepUpService) {}

  async getSettings(): Promise<ExifSettings> {
    return (await this.db.tx.$queryRaw<{ r: ExifSettings }[]>(Prisma.sql`SELECT media_exif_state() AS r`))[0]!.r;
  }

  async setSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<ExifSettings> {
    const { reason, ...body } = parse(putBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return (await this.db.tx.$queryRaw<{ r: ExifSettings }[]>(Prisma.sql`SELECT admin_set_media_exif(${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS r`))[0]!.r;
  }

  /**
   * The capture date of an upload: the EXIF wall clock when the photo has one (as before); otherwise, only when the switch is ON and the photo came from the
   * in-app camera, the device clock. `null` keeps the old "unknown capture date" path.
   */
  async captureFor(exifWall: Date | null, wallToInstant: (d: Date) => Date, device: { in_app: boolean; at: Date | null }): Promise<Date | null> {
    if (exifWall) return wallToInstant(exifWall);
    if (!device.in_app || !device.at) return null;
    return (await this.getSettings()).use_device_fix ? device.at : null;
  }
}
