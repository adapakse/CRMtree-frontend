import { Injectable, signal } from '@angular/core';

export interface Toast {
  id: number;
  message: string;
  type: 'success' | 'error' | 'info';
  /** Ogólny komunikat z przechwytywacza błędów zapisu; ekran, który zaraz pokaże własny błąd, go zastępuje. */
  generic?: boolean;
  at?: number;
}

const ERROR_MS = 8000;
const SHORT_MS = 3500;

@Injectable({ providedIn: 'root' })
export class ToastService {
  private counter = 0;
  private readonly timers = new Map<number, { handle: ReturnType<typeof setTimeout> | null; remaining: number; startedAt: number }>();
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
    const dropped = this.toasts().filter(t => !keep(t));
    dropped.forEach(t => this.clearTimer(t.id));
    this.toasts.update(list => [...list.filter(keep), { id, message, type, generic, at: now }]);
    this.startTimer(id, type === 'error' ? ERROR_MS : SHORT_MS);
  }

  /** Błąd zostaje na ekranie, dopóki wskaźnik myszy lub fokus jest na powiadomieniu. */
  pause(id: number): void {
    const timer = this.timers.get(id);
    if (!timer || timer.handle === null) return;
    clearTimeout(timer.handle);
    timer.remaining = Math.max(1000, timer.remaining - (Date.now() - timer.startedAt));
    timer.handle = null;
  }

  resume(id: number): void {
    const timer = this.timers.get(id);
    if (!timer || timer.handle !== null) return;
    this.startTimer(id, timer.remaining);
  }

  remove(id: number): void {
    this.clearTimer(id);
    this.toasts.update(t => t.filter(x => x.id !== id));
  }

  private startTimer(id: number, ms: number): void {
    const handle = setTimeout(() => this.remove(id), ms);
    this.timers.set(id, { handle, remaining: ms, startedAt: Date.now() });
  }

  private clearTimer(id: number): void {
    const timer = this.timers.get(id);
    if (timer?.handle != null) clearTimeout(timer.handle);
    this.timers.delete(id);
  }
}
