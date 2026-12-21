import { useEffect, useState } from 'react';
import { API_BASE } from '@/api/client';
import { OVERLAY_COLORS, useLoginCfg } from '@/lib/loginCfg';
import { ResponsiveImage } from './ResponsiveImage';

/**
 * The background images of the sign-in page (migration 0828): the enabled slots cycle with one transition (fade, slide or zoom) every few seconds, under a colour
 * overlay from the accent palette. A visitor who prefers reduced motion sees the first image still. Decorative only (aria-hidden). Draws nothing while the
 * admin chose the animated graphic or no image is enabled.
 */
export function AuthBackgroundImages() {
  const cfg = useLoginCfg();
  const images = cfg?.bg_mode === 'images' ? cfg.bg_images : [];
  const [i, setI] = useState(0);
  const reduced = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const n = images.length;
  const every = Math.max(3, cfg?.bg_interval_s ?? 8) * 1000;
  useEffect(() => {
    if (n < 2 || reduced) return undefined;
    const id = window.setInterval(() => setI((x) => (x + 1) % n), every);
    return () => window.clearInterval(id);
  }, [n, reduced, every]);
  if (!cfg || !n) return null;
  const on = i % n;
  const opacity = Math.min(80, Math.max(0, cfg.overlay_opacity)) / 100;
  return (
    <div className="auth-bg-images absolute inset-0 overflow-hidden" data-testid="auth-bg" data-transition={cfg.bg_transition} data-count={n} aria-hidden>
      {images.map((im, k) => (
        <ResponsiveImage key={im.slot} width={1920} height={1080} alt="" testid={`auth-bg-${im.slot}`} data-active={k === on ? '1' : '0'} className={`auth-bg-img auth-bg-${cfg.bg_transition}`}
          critical={k === 0} sizes="100vw" src={`${API_BASE}/settings/login-page/background/${im.slot}?v=${im.version}`} />
      ))}
      <div className="absolute inset-0" data-testid="auth-bg-overlay" style={{ background: OVERLAY_COLORS[cfg.overlay_color] ?? OVERLAY_COLORS.default, opacity }} />
    </div>
  );
}
