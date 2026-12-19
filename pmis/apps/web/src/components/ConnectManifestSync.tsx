import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { applyConnectManifest, isConnectPath } from '@/lib/connectMobile';

/**
 * Connect Mobile (contract 0.15.9732): inside Connect, while the mobile.features switch is on, the page carries the
 * Connect Mobile manifest (name, icons, shortcuts) so the browser install prompt and the Capacitor apps see it. The emergency kill switch and the install-prompt setting both withdraw it.
 * Outside Connect, or while the switch is off, nothing changes. The features are read only while the location is
 * inside Connect, so nobody outside the module pays for the call.
 */
export function ConnectManifestSync() {
  const { pathname } = useLocation();
  const inConnect = isConnectPath(pathname);
  const q = useQuery({
    queryKey: ['connect-mobile-features'],
    queryFn: () => api.get<{ enabled: boolean; install_prompt?: boolean; settings?: { killSwitch?: boolean } }>('/settings/connect-mobile-features'),
    enabled: inConnect,
    staleTime: 60_000,
  });
  const active = inConnect && q.data?.enabled === true && q.data?.install_prompt !== false && q.data?.settings?.killSwitch !== true;
  useEffect(() => { applyConnectManifest(active); }, [active]);
  return null;
}
