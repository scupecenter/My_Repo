import { MailMessage, MailPort } from './mail.port';

/** Sends without ever failing the caller: a mail outage must not undo the request, and never drops a check (Q158). */
export async function sendQuietly(mail: MailPort, m: MailMessage, onError: (e: unknown) => Promise<void> | void): Promise<boolean> {
  const to = [...new Set(m.to.filter((x) => typeof x === 'string' && x.includes('@')))];
  if (to.length === 0) return false;
  try {
    await mail.send({ ...m, to });
    return true;
  } catch (e) {
    await onError(e);
    return false;
  }
}
