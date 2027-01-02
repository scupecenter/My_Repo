import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultLayout, NAV_SIDE } from '@/lib/navLayout';
import ar from '@/i18n/ar.json';
import en from '@/i18n/en.json';

/** Items 140-149: UI/UX unification (audit UI-UX-AUDIT-20261224). */
const read = (f: string) => readFileSync(resolve(process.cwd(), f), 'utf8');
const flat = (d: Record<string, unknown>, p = '', o: Record<string, unknown> = {}): Record<string, unknown> => {
  for (const [k, v] of Object.entries(d)) {
    const key = p ? `${p}.${k}` : k;
    if (v && typeof v === 'object') flat(v as Record<string, unknown>, key, o);
    else o[key] = v;
  }
  return o;
};

describe('UI/UX unification 140-149', () => {
  it('140: index.html paints locale, direction and theme before first paint', () => {
    const html = read('index.html');
    // External same-origin script: the production CSP is script-src 'self', so an inline
    // pre-paint script would be blocked and the flash would remain in production.
    expect(html).toContain('<script src="/prepaint.js"></script>');
    expect(html.indexOf('/prepaint.js')).toBeLessThan(html.indexOf('/src/main.tsx'));
    const pre = read('public/prepaint.js');
    expect(pre).toContain("localStorage.getItem('workspace.locale')");
    expect(pre).toContain("localStorage.getItem('workspace.theme.system')");
    expect(pre).toContain("root.dir = locale === 'ar' ? 'rtl' : 'ltr'");
  });

  it('141/142/145: one Settings door and one Connect door, old routes redirect, distinct screens kept', () => {
    const app = read('src/App.tsx');
    expect(app).toContain('path="perf/settings" element={<DoorRedirect to="/admin/settings/screens/perf" />}');
    expect(app).toContain('path="settings/engines-hub" element={<DoorRedirect to="/admin/settings/data/engines-hub" />}');
    expect(app).toContain('path="messages" element={<Navigate to="/connect/chat" replace />}');
    expect(app).toContain('path="portfolio"'); // rollup, distinct from /portfolios groupings
    expect(app).toContain('path="portfolios"');
    const settings = read('src/pages/settings/Settings.tsx');
    expect(settings).toContain('path="engines-hub"');
    expect(settings).toContain('path="perf"');
    // Coding 2: the other two old Settings doors (links corrected in #4426) redirect too, so all four
    // old doors land on the one canonical Settings door; no old door is left uncovered.
    expect(settings).toContain("automation: 'alerts/automation'");
    expect(settings).toContain("'ai/write': 'ai/config'");
    const tabs = read('src/pages/settings/settingsTabs.ts');
    expect(tabs).toContain("{ key: 'perf', adminOnly: true }"); // discoverable in sidebar/search, admin only
    expect(tabs).toContain("{ key: 'engines-hub', adminOnly: true }");
  });

  it('143: internal surfaces are specialist-gated, never menu entries', () => {
    const app = read('src/App.tsx');
    for (const route of ['ai/design48/ask29', 'ai/qal', 'pmo/plc-surfaces', 'pmo-wbs/complete', 'reports/ai-report22'])
      expect(app).toContain(`path="${route}" element={spec(`);
    expect(NAV_SIDE.some((n) => /design48|plc-|qal|complete|ai-report22/.test(n.to))).toBe(false);
    expect(NAV_SIDE.find((n) => n.key === 'messages')!.to).toBe('/connect/chat');
    // Functional doors are not specialist-gated: project creation stays open to its creators,
    // the Ask draft is gated by ai.view, and the duplicate pmo14 surface redirects to its one home.
    expect(app).toContain('path="pmo/plc-creation" element={<PlcCreation22 />}');
    expect(app).toContain('path="ai/plc-draft-ask" element={<AiViewGate to="/ask">');
    expect(app).toContain('path="ai/design48/pmo14" element={<DoorRedirect to="/pmo/benefits/complete" />}');
    expect(read('src/components/QalAccessLayer.tsx')).toContain("me.data?.is_system_admin ? <Link");
  });

  it('144: the default menu is 7 groups and every screen appears exactly once', () => {
    const d = defaultLayout();
    expect(d.headings).toHaveLength(7);
    const all = d.headings.flatMap((h) => h.children.flatMap((c) => (typeof c === 'string' ? [c] : c.children)));
    expect([...all].sort()).toEqual(NAV_SIDE.map((n) => n.key).sort());
    // Coding 2: the registers heading holds only its 4 category sub-headings, 48 registers folded, none on top.
    // Coding 2: the registers heading holds only its 4 category sub-headings, 47 registers folded, none on top.
    const regs = d.headings.find((h) => h.id === 'registers')!.children;
    expect(regs.every((c) => typeof c !== 'string')).toBe(true);
    const folded = regs.flatMap((c) => (typeof c === 'string' ? [c] : c.children));
    expect(folded).toHaveLength(48);
    expect(new Set(folded).size).toBe(48);
    expect(folded).toHaveLength(47);
    expect(new Set(folded).size).toBe(47);
  });

  it('146: Arabic and English catalogues carry the same keys', () => {
    expect(Object.keys(flat(ar as Record<string, unknown>)).sort()).toEqual(Object.keys(flat(en as Record<string, unknown>)).sort());
  });

  it('147/148: no solid colours outside tokens.css; font-medium is the real 400 face', () => {
    for (const f of ['src/styles/index.css', 'src/styles/settingsUi.css'])
      expect(read(f)).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(/);
    expect(read('src/styles/tokens.css')).toContain('--print-ink');
    expect(read('src/styles/index.css')).toContain('--font-weight-medium: 400;');
  });
});
