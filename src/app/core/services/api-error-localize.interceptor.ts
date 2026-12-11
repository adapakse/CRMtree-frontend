import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';
import { catchError, throwError } from 'rxjs';
import { markLocalizedApiMessage } from './api-error.util';

/**
 * The API names what a person can run into with a stable `code` next to its
 * message. Where the app has a text for that code (`apiErrors.<CODE>` in the
 * `common` scope), the message of the failed response is replaced with it —
 * so every screen that shows the API's message shows it in the user's
 * language, without knowing about codes. An unknown code leaves the response
 * as it came.
 */
export const apiErrorLocalizeInterceptor: HttpInterceptorFn = (req, next) => {
  const transloco = inject(TranslocoService);
  return next(req).pipe(
    catchError((err: unknown) => {
      if (!(err instanceof HttpErrorResponse)) return throwError(() => err);
      const body = err.error as { code?: unknown; params?: Record<string, unknown> } | null;
      const code = typeof body?.code === 'string' ? body.code : null;
      if (!code) return throwError(() => err);
      const key = `apiErrors.${code}`;
      const text = transloco.translate(key, body?.params ?? {});
      // Transloco answers with the key itself when it has no such text.
      if (!text || text === key) return throwError(() => err);
      markLocalizedApiMessage(text);
      return throwError(() => new HttpErrorResponse({
        error: { ...body, error: text },
        headers: err.headers,
        status: err.status,
        statusText: err.statusText,
        url: err.url ?? undefined,
      }));
    }),
  );
};
