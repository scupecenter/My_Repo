import { Inject, Injectable } from '@nestjs/common';
import { AccessService } from '../access/access.service';
import { ProblemException } from '../common/problem';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { SYSTEM_VERSION } from './login-page.service';

export interface InstallationDto {
  server_version: string;
  node_env: string;
  host: string;
  port: number;
  db_pool_size: number | null;
  cookie_secure: boolean;
  jobs_enabled: boolean;
  app_base_url: string | null;
  storage: { driver: 's3' | 'local'; endpoint?: string; bucket?: string; region?: string };
  scan: { mode: 'off' | 'clamd'; on_failure: 'fail_closed' | 'fail_open' };
  mail: { enabled: boolean; host?: string; port?: number; tls?: 'starttls' | 'tls' | 'none'; from?: string };
  web_push: { enabled: boolean };
}

/**
 * SET-PROP-6: the installation panel. The instance values the environment owns (config.ts), shown read-only to a System Admin so they no longer need shell
 * access to answer "how is this installation set up". Secrets never leave the config module: no keys, passwords or tokens are part of this answer, only the
 * fact and shape of each integration (the mail host, not its password; that web push is on, not its keys). Nothing here is writable from the app: the
 * environment is the only writer, so there is no save, no reason and no audit to add.
 */
@Injectable()
export class InstallationService {
  constructor(private readonly access: AccessService, @Inject(APP_CONFIG) private readonly config: AppConfig) {}

  async installation(): Promise<InstallationDto> {
    if (!(await this.access.isSystemAdmin())) throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin reads the installation values.' });
    const c = this.config;
    return {
      server_version: SYSTEM_VERSION,
      node_env: c.nodeEnv,
      host: c.host,
      port: c.port,
      db_pool_size: c.dbPoolSize ?? null,
      cookie_secure: c.cookieSecure,
      jobs_enabled: c.jobsEnabled,
      app_base_url: c.appBaseUrl ?? null,
      storage: c.storage.driver === 's3' && c.storage.s3
        ? { driver: 's3', endpoint: c.storage.s3.endpoint, bucket: c.storage.s3.bucket, region: c.storage.s3.region }
        : { driver: 'local' },
      scan: { mode: c.scan.mode, on_failure: c.scan.onFailure },
      mail: c.mail?.enabled
        ? { enabled: true, host: c.mail.host, port: c.mail.port, tls: c.mail.tls, from: c.mail.fromHeader }
        : { enabled: false },
      web_push: { enabled: c.webPush.enabled },
    };
  }
}
