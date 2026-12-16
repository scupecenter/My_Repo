/** One mail to a user, queued in the mail outbox. `kind` is a lower-case code (for example `identity.password_reset`). */
export interface UserMailMessage {
  kind: string;
  /** One line, at most 200 characters. */
  subject: string;
  /** Plain text, at most 20 000 characters. `{{app_url}}` is replaced by APP_BASE_URL when the mail is sent. */
  text: string;
  /** The body holds a secret (a verification link): the outbox list hides the subject and nothing of it reaches a log. */
  sensitive?: boolean;
  /** A mail with a key already queued is not queued again (the call answers null). */
  dedupKey?: string;
}

/**
 * The one door other modules use to queue a mail to a user, bound to MailService in app.module.ts.
 * Callers depend on this contract in common/, never on the mail module itself.
 */
export abstract class UserMailPort {
  abstract sendToUser(userId: string, msg: UserMailMessage): Promise<string | null>;
}
