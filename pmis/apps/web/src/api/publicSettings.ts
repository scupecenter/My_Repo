import { useQuery } from '@tanstack/react-query';
import { api } from './client';
import type { LoginPagePublic, SigninBlockPublic, UiPublicIdentity } from './types';

export interface UiProductName { name: string; is_default: boolean; version: number }

// SKILLS-FIX-20261218-18 (LCP): the public (signed-out) settings reads live apart from
// api/settings.ts. That module carries every admin settings hook and is shared by the lazy
// signed-in screens; importing it from Login/AuthShell/PublicLogo pulled all of it into the
// entry chunk a /login visitor downloads. api/settings.ts re-exports these, so existing
// signed-in imports keep working unchanged.

/** 0.15.97 (migration 0197): Settings, Screens, Login page. The public read answers only what the signed-out pages render. */
export const useLoginPagePublic = () => useQuery({ queryKey: ['login-page-public'], queryFn: () => api.get<LoginPagePublic>('/settings/login-page/public'), staleTime: 30_000, retry: 1 });
/** 0.15.1631 (migration 0904, N-108 block part): the sign-in block. System Admin only; the public read is what the sign-in page shows. */
export const useSigninBlockPublic = () => useQuery({ queryKey: ['signin-block-public'], queryFn: () => api.get<SigninBlockPublic>('/settings/signin-block/public'), staleTime: 30_000, retry: 1 });
export const useUiProductName = () => useQuery({ queryKey: ['ui-product-name'], queryFn: () => api.get<UiProductName>('/ui/public/product-name'), staleTime: 30_000, retry: 1 });
/** The public read (no session): which public pages show the logo. Both null until an admin switches one on. */
export const useUiPublicIdentity = () => useQuery({ queryKey: ['ui-public-identity'], queryFn: () => api.get<UiPublicIdentity>('/ui/public/identity'), staleTime: 30_000, retry: 1 });
