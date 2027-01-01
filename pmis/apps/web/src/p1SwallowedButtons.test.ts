import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * P1 (swallowed errors, priority slice): a button the person pressed must
 * never fail silently. The download/open/print/stop actions below used to
 * end in `.catch(() => undefined)` (or no catch at all); each now surfaces
 * the standard error toast. The link-preview suppression after a sent
 * reply surfaces the same toast instead of swallowing its failure.
 */
const FILES = [
  'components/DocSlots.tsx',
  'components/MediaViewer.tsx',
  'components/TemplateUploadDialog.tsx',
  'components/ConnectMobileAiPanel.tsx',
  'pages/MyWork.tsx',
  'pages/logs/ActivityReport.tsx',
];

describe('P1 swallowed button errors', () => {
  it('no priority button file swallows a pressed action silently', () => {
    for (const rel of FILES) {
      const s = readFileSync(join('src', rel), 'utf8');
      expect(s, rel).not.toContain('.catch(() => undefined)');
      expect(s, rel).toContain("t('errors.generic')");
      expect(s, rel).toContain('useToast');
    }
  });

  it('the message attachment download surfaces its failure', () => {
    const s = readFileSync(join('src', 'pages/Messages.tsx'), 'utf8');
    expect(s).toContain("downloadChatAttachment(threadId, a).catch(() => toast(t('errors.generic'), 'err'))");
    expect(s).not.toContain('.catch(() => undefined)');
  });

  it('document slot downloads are caught, not left as unhandled rejections', () => {
    const s = readFileSync(join('src', 'components/DocSlots.tsx'), 'utf8');
    expect(s).not.toMatch(/void downloadDocument\([^)]*\)\}/);
    expect(s).toContain('downloadDocument(f.id).catch(fail)');
  });
});
