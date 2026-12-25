import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useMe } from '@/api/hooks';
import {
  resolveConnectMobileSettings,
  type ConnectMobileSettings,
} from '@/api/connectMobile';
import { isNative } from '@/lib/mobile';
import {
  resolveMobileInterface,
  type MobileInterfaceSettings,
  type ResolvedMobileInterface,
} from '@/lib/mobileRole';

/** The narrow interface read (GET /connect-mobile/interface): only the switches the shell enforces. */
interface MobileInterfaceState {
  enabled?: boolean;
  kill_switch?: boolean;
  /** The interface the server resolved from the caller's active role assignments; null for none. */
  interface?: string | null;
  interfaces?: unknown;
  employee?: unknown;
  connect?: unknown;
  notifications?: { pushEnabled?: boolean };
  offline?: { enabled?: boolean };
  attendance?: { enabled?: boolean };
}

interface MobileRoleState {
  /** Settings resolved over the contract defaults; undefined while loading or on error (fail open to legacy). */
  settings: MobileInterfaceSettings | undefined;
  pushEnabled: boolean;
  /** The active role interface on this surface, or null for the legacy shell. */
  resolved: ResolvedMobileInterface | null;
  native: boolean;
  loaded: boolean;
}

/**
 * Read the interface settings and resolve this person's role interface.
 * `surface` lets the Shell include the phone tab bar on the web; the native
 * app is always a mobile surface. The query only runs on a mobile surface,
 * so the desktop shell pays nothing for it. A failed read resolves to the
 * legacy shell, never to a guessed interface.
 */
export function useMobileRole(surface: boolean): MobileRoleState {
  const native = isNative();
  // Phone-width web is a mobile surface too (the tab bar breakpoint), so an
  // enabled interface appears there without the legacy tab-bar switch.
  const [narrow, setNarrow] = useState(
    () => typeof window !== 'undefined' && !!window.matchMedia?.('(max-width: 767px)').matches,
  );
  useEffect(() => {
    const mq = window.matchMedia?.('(max-width: 767px)');
    if (!mq) return;
    const onChange = () => setNarrow(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);
  const on = native || surface || narrow;
  const me = useMe(on);
  const q = useQuery({
    queryKey: ['connect-mobile-interface'],
    queryFn: () => api.get<MobileInterfaceState>('/connect-mobile/interface'),
    enabled: on,
    staleTime: 60_000,
  });
  const settings: MobileInterfaceSettings | undefined = q.data
    ? (() => {
        const full: ConnectMobileSettings = resolveConnectMobileSettings({
          enabled: q.data.enabled === true,
          killSwitch: q.data.kill_switch === true,
          interfaces: q.data.interfaces,
          employee: q.data.employee,
          connect: q.data.connect,
        });
        return {
          enabled: full.enabled,
          killSwitch: full.killSwitch,
          interfaces: full.interfaces,
          employee: full.employee,
          connect: full.connect,
        };
      })()
    : undefined;
  return {
    settings,
    pushEnabled: q.data?.notifications?.pushEnabled === true,
    // The server decides the employee's interface; the shell renders
    // that decision and never resolves a wider one locally.
    resolved: resolveMobileInterface({
      person: me.data,
      settings,
      surface: on,
      serverInterface: q.data ? (q.data.interface ?? null) : undefined,
    }),
    native,
    loaded: q.isSuccess,
  };
}
