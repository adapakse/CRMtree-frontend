import { Injectable, signal } from '@angular/core';

export interface ConfirmRequest {
  message: string;
  /** Destructive action (delete, disconnect…): the confirm button is red. */
  danger: boolean;
  resolve: (confirmed: boolean) => void;
}

/**
 * One confirmation dialog for the whole app (replaces the browser's `confirm()`).
 * `ask()` resolves to true after the confirm button and to false after Cancel, Esc or a click
 * on the backdrop. The dialog itself is drawn by `wt-confirm-dialog` in the app root.
 */
@Injectable({ providedIn: 'root' })
export class ConfirmService {
  readonly request = signal<ConfirmRequest | null>(null);

  ask(message: string, options: { danger?: boolean } = {}): Promise<boolean> {
    // A second question while one is open cancels the first one.
    this.request()?.resolve(false);
    return new Promise<boolean>(resolve => {
      this.request.set({ message, danger: !!options.danger, resolve });
    });
  }

  answer(confirmed: boolean): void {
    const current = this.request();
    if (!current) return;
    this.request.set(null);
    current.resolve(confirmed);
  }
}
