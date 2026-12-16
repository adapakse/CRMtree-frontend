import { Injectable, signal } from '@angular/core';

export interface Toast {
  id: number;
  message: string;
  type: 'success' | 'error' | 'info';
  /** Ogólny komunikat z przechwytywacza błędów zapisu; ekran, który zaraz pokaże własny błąd, go zastępuje. */
  generic?: boolean;
  at?: number;
}

@Injectable({ providedIn: 'root' })
export class ToastService {
  private counter = 0;
  readonly toasts = signal<Toast[]>([]);

  success(message: string): void { this.show(message, 'success'); }
  error(message: string, generic = false): void { this.show(message, 'error', generic); }
  info(message: string): void    { this.show(message, 'info'); }

  private show(message: string, type: Toast['type'], generic = false): void {
    if (this.toasts().some(t => t.message === message && t.type === type)) return;
    const now = Date.now();
    const id = ++this.counter;
    // Własny komunikat ekranu zastępuje ogólny z przechwytywacza, który pojawił się chwilę wcześniej (jeden błąd = jeden komunikat).
    const keep = (t: Toast) => !(type === 'error' && !generic && t.generic && now - (t.at ?? 0) < 1000);
    this.toasts.update(list => [...list.filter(keep), { id, message, type, generic, at: now }]);
    setTimeout(() => this.remove(id), type === 'error' ? 7000 : 3500);
  }

  remove(id: number): void {
    this.toasts.update(t => t.filter(x => x.id !== id));
  }
}
