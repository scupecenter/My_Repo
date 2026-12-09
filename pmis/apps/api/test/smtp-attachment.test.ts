import { describe, expect, it } from 'vitest';
import { SmtpError, buildMessage } from '../src/mail/smtp';

const cfg = { fromHeader: 'Workspace <noreply@example.test>', fromAddress: 'noreply@example.test' };
const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(300, 7), Buffer.from('\n%%EOF\n')]);

describe('buildMessage with one attachment (m166, migration 0903)', () => {
  it('a mail without a file stays a single text/plain part', () => {
    const { data } = buildMessage(cfg, { to: 'a@example.test', subject: 'Hi', text: 'Hello' });
    expect(data).toContain('Content-Type: text/plain; charset=UTF-8');
    expect(data).not.toContain('multipart');
  });

  it('a file makes it multipart/mixed: the text first, then the PDF as base64 that decodes to the same bytes', () => {
    const { data } = buildMessage(cfg, { to: 'a@example.test', subject: 'Report', text: 'See the attachment', attachment: { filename: 'performance-report.pdf', mime: 'application/pdf', content: pdf } });
    const boundary = /boundary="([^"]+)"/.exec(data)?.[1] as string;
    expect(boundary).toBeTruthy();
    const parts = data.split(`--${boundary}`).slice(1, -1);
    expect(parts).toHaveLength(2);
    expect(parts[0]).toContain('text/plain');
    expect(parts[1]).toContain('Content-Disposition: attachment; filename="performance-report.pdf"');
    const b64 = (parts[1] as string).split('\r\n\r\n')[1]!.replace(/\r\n/g, '');
    expect(Buffer.from(b64, 'base64').equals(pdf)).toBe(true);
    expect(data.endsWith(`--${boundary}--\r\n`)).toBe(true);
    for (const line of data.split('\r\n')) expect(line.length).toBeLessThanOrEqual(998);
  });

  it('refuses an unsafe file name or type', () => {
    for (const filename of ['a/b.pdf', 'x"y.pdf', 'line\r\nbreak.pdf', '.pdf']) {
      expect(() => buildMessage(cfg, { to: 'a@example.test', subject: 'x', text: 'y', attachment: { filename, mime: 'application/pdf', content: pdf } })).toThrow(SmtpError);
    }
    expect(() => buildMessage(cfg, { to: 'a@example.test', subject: 'x', text: 'y', attachment: { filename: 'a.pdf', mime: 'bad type', content: pdf } })).toThrow(SmtpError);
  });
});
