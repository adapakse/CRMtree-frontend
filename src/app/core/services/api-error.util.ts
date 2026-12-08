import { TranslocoService } from '@jsverse/transloco';

/** The message the API put in a failed response (`{ error: "…" }`), if any. */
export function apiErrorMessage(error: unknown): string | undefined {
  return (error as { error?: { error?: string } } | null)?.error?.error;
}

// Messages the app itself wrote in the user's language, in place of the API's
// (see apiErrorLocalizeInterceptor). They are safe to show in any language.
const localizedMessages = new Set<string>();

export function markLocalizedApiMessage(message: string): void {
  localizedMessages.add(message);
}

export function isLocalizedApiMessage(message: string | undefined): boolean {
  return message !== undefined && localizedMessages.has(message);
}

/**
 * The message of a failed request, when it can be shown to this user: a text
 * the app translated from the API's error code, or — for a Polish interface
 * only — the API's own message. Older API messages are Polish and API texts
 * are not translated (decision of 2026-10-05), so for any other language the
 * caller's translated fallback is shown instead.
 */
export function localizedApiErrorMessage(message: string | undefined, transloco: TranslocoService): string | undefined {
  if (isLocalizedApiMessage(message)) return message;
  return transloco.getActiveLang() === 'pl' ? message : undefined;
}
