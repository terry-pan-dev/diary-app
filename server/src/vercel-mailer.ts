import type { Mailer } from './services/mailer.js';

/** Keep existing non-enumerating sign-in responses while tracking detached SMTP work. */
export function invocationMailer(
  mailer: Mailer,
  keepAlive: (promise: Promise<unknown>) => void,
): Mailer {
  return {
    send(message) {
      const sending = mailer.send(message);
      // The caller still receives the original failure and logs its sanitized error code.
      keepAlive(sending.catch(() => undefined));
      return sending;
    },
  };
}
