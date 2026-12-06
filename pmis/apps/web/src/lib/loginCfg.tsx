import { createContext, useContext } from 'react';
import { useLoginPagePublic } from '@/api/settings';
import type { LoginPagePublic } from '@/api/types';

/** The sign-in page config that the signed-out pages draw: the public read, or an override (the settings preview draws an unsaved draft through it). */
export const LoginCfgOverride = createContext<LoginPagePublic | null>(null);
export const useLoginCfg = (): LoginPagePublic | undefined => {
  const o = useContext(LoginCfgOverride);
  const q = useLoginPagePublic();
  return o ?? q.data;
};
/** True while the preview of the settings draws the shell (no network side effects: no default-language switch, no real images from a draft). */
export const LoginPreviewFlag = createContext(false);
export const useLoginPreview = () => useContext(LoginPreviewFlag);

/** Overlay colours: "default" follows the accent of the page; the others are the accent palette. */
export const OVERLAY_COLORS: Record<string, string> = {
  default: 'var(--accent)', teal: '#0f766e', blue: '#1d4ed8', violet: '#6d28d9', green: '#15803d', orange: '#c2410c', red: '#b91c1c', amber: '#b45309',
};
