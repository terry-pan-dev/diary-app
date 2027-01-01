/**
 * Outgoing email (D27, D51): admin alerts, and one-time codes to the person signing in. Only when SMTP is configured. Behind an interface so tests use
 * a fake and never send anything.
 */
import nodemailer from 'nodemailer';

export interface MailMessage {
  /** One recipient sees their own address; several are hidden from each other. */
  readonly to: readonly string[];
  readonly subject: string;
  readonly text: string;
  readonly deliveryKey?: string;
  readonly expiresAt?: Date;
  readonly alertIds?: readonly string[];
}

export interface Mailer {
  /** send resolves at durable acceptance, not delivery, for an outbox producer. */
  readonly durableQueue?: boolean;
  /** Sends the message; to nobody, does nothing. */
  send(message: MailMessage): Promise<void>;
}

export function createSmtpMailer(smtp: { url: string; from: string }): Mailer {
  const url = new URL(smtp.url);
  // A failed mailbox must release the row lease before another worker can claim it.
  url.searchParams.set('connectionTimeout', '10000');
  url.searchParams.set('greetingTimeout', '10000');
  url.searchParams.set('socketTimeout', '20000');
  const transport = nodemailer.createTransport(url.toString());
  return {
    async send(message) {
      const [only, ...others] = message.to;
      if (only === undefined) return;
      const deadline = setTimeout(() => transport.close(), 45_000);
      try {
        await transport.sendMail({
          from: smtp.from,
          // Several go in BCC so admins don't see each other's addresses.
          ...(others.length === 0 ? { to: only } : { to: smtp.from, bcc: [...message.to] }),
          ...(message.deliveryKey ? { messageId: `<${message.deliveryKey}@diary.local>` } : {}),
          subject: message.subject,
          text: message.text,
        });
      } finally {
        clearTimeout(deadline);
      }
    },
  };
}

/** Collects messages instead of sending them; optionally fails, to test retries. */
export class FakeMailer implements Mailer {
  readonly sent: MailMessage[] = [];
  failWith: Error | null = null;

  async send(message: MailMessage): Promise<void> {
    if (this.failWith) throw this.failWith;
    this.sent.push(message);
  }
}
