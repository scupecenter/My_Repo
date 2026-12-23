import { Injectable } from '@nestjs/common';
import { DbService } from '../db/db.service';

/**
 * The one database door for client errors: the receiver in logs/ and the
 * settings controller in settings/ both answer through here, so the raw
 * queries keep a single owner.
 */
@Injectable()
export class ClientErrorsService {
  constructor(private readonly db: DbService) {}

  async settings(): Promise<Record<string, unknown>> {
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`SELECT client_error_settings_json() AS j`;
    return rows[0]?.j ?? {};
  }

  async saveSettings(settings: Record<string, unknown>, reason: string): Promise<Record<string, unknown>> {
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
      SELECT admin_set_client_error_settings(${JSON.stringify(settings)}::jsonb, ${reason}::text) AS j`;
    return rows[0]?.j ?? {};
  }

  async healthSettings(): Promise<Record<string, unknown>> {
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`SELECT health_check_settings_json() AS j`;
    return rows[0]?.j ?? {};
  }

  async saveHealthSettings(settings: Record<string, unknown>, reason: string): Promise<Record<string, unknown>> {
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
      SELECT admin_set_health_check_settings(${JSON.stringify(settings)}::jsonb, ${reason}::text) AS j`;
    return rows[0]?.j ?? {};
  }

  /** External monitor heartbeat settings (12433): off by default; the door checks settings view/edit + reason and audits. */
  async externalMonitorSettings(): Promise<Record<string, unknown>> {
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`SELECT external_monitor_settings_json() AS j`;
    return rows[0]?.j ?? {};
  }

  async saveExternalMonitorSettings(settings: Record<string, unknown>, reason: string): Promise<Record<string, unknown>> {
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
      SELECT admin_set_external_monitor_settings(${JSON.stringify(settings)}::jsonb, ${reason}::text) AS j`;
    return rows[0]?.j ?? {};
  }

  async alerts(): Promise<Record<string, unknown>> {
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`SELECT client_error_alerts_json() AS j`;
    return rows[0]?.j ?? { items: [] };
  }

  async ack(id: string, reason: string): Promise<Record<string, unknown>> {
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
      SELECT client_error_ack_alert(${id}::uuid, ${reason}::text) AS j`;
    return rows[0]?.j ?? { items: [] };
  }

  async caps(): Promise<{ per_user_per_minute?: number; per_ip_per_minute?: number } | undefined> {
    const cfg = await this.db.tx.$queryRaw<{ j: { per_user_per_minute?: number; per_ip_per_minute?: number } }[]>`SELECT client_error_settings_json() AS j`;
    return cfg[0]?.j;
  }

  async report(message: string, route: string, stack: string): Promise<boolean> {
    const rows = await this.db.tx.$queryRaw<{ j: { accepted: boolean } }[]>`
      SELECT client_error_report(${message}::text, ${route}::text, ${stack}::text) AS j`;
    return rows[0]?.j.accepted === true;
  }
}
