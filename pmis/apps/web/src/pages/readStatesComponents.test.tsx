import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// read-state coverage: every fixed screen tells a failed or running read from an empty list (audit 2026-12-04)
const pages: [string, string[]][] = [['src/components/home/RoadmapSection.tsx', ['QueryError', 'roadmap-loading']], ['src/components/EntityLocks.tsx', ['QueryError', 'locks-none']], ['src/components/NotificationPanel.tsx', ['bell-retry', 'bell-empty']], ['src/pages/Register.tsx', ['register-record-retry', 'register-defs-retry']]];
describe('component read states', () => {
  it.each(pages)('%s', (f, needles) => {
    const s = readFileSync(f, 'utf8');
    for (const n of needles) expect(s).toContain(n);
  });
});
