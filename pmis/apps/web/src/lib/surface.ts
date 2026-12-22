/**
 * The two surfaces of the owned design system (Radix primitives + Tailwind utilities + semantic tokens;
 * no Carbon/Material component library): one token set, two characters, chosen by route in the shell.
 *   executive   Dashboard and Reports: soft corners, light shadows, roomy rows.
 *   operational Registers and Settings: high density, fine borders, tight corners, no card shadow.
 * Every other screen keeps the base tokens exactly as before (no attribute). The character itself lives
 * in styles/surfaces.css as token overrides scoped to [data-surface] on <main>, so the client branding
 * (primary colour, font, default theme) and the light/dark theme ride both surfaces unchanged.
 */
export type Surface = 'executive' | 'operational';

const EXECUTIVE = ['/dashboard', '/reports'];
const OPERATIONAL = ['/registers', '/admin/settings', '/settings'];

const under = (pathname: string, roots: string[]) =>
  roots.some((r) => pathname === r || pathname.startsWith(`${r}/`));

export function surfaceForPath(pathname: string): Surface | undefined {
  if (under(pathname, EXECUTIVE)) return 'executive';
  if (under(pathname, OPERATIONAL)) return 'operational';
  return undefined;
}
