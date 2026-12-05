import { useQuery } from '@tanstack/react-query';
import { api } from './client';

export interface Installation {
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
  mail: { enabled: boolean; host?: string; port?: number; tls?: string; from?: string };
  web_push: { enabled: boolean };
}

export const useInstallation = () => useQuery({ queryKey: ['installation'], queryFn: () => api.get<Installation>('/settings/installation') });
