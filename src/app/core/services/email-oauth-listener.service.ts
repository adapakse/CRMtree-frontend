// src/app/core/services/email-oauth-listener.service.ts
//
// Listens for the OAuth-result signal that crm/{gmail,outlook,zoho,yandex}/callback
// pages broadcast after Google/Microsoft/Zoho/Yandex redirects back from the
// provider's consent screen. Three delivery mechanisms are raced because no
// single one is reliable across browsers/redirect flows: BroadcastChannel,
// a `storage` event on a `<provider>_oauth_connected` localStorage key, and
// `window.postMessage` to the opener.
//
// None of the three works when the callback page lives on another origin than
// the page that opened the popup (the backend sends the popup to app.crmtree.pl,
// users work on <tenant>.crmtree.pl). So after `arm()` the service also emits
// 'recheck' whenever the user comes back to this tab; consumers then ask the
// server for the mailbox status. `disarm()` (or any real result) stops that.
//
// Provide this per-component (not providedIn: 'root') so each consumer gets
// its own listeners, torn down automatically via ngOnDestroy when the
// component is destroyed.

import { Injectable, OnDestroy } from '@angular/core';
import { Subject } from 'rxjs';

const OAUTH_CHANNEL_NAMES = ['gmail-oauth', 'outlook-oauth', 'zoho-oauth', 'yandex-oauth'];

@Injectable()
export class EmailOauthListenerService implements OnDestroy {
  private channels: BroadcastChannel[] = [];
  private resultSubject = new Subject<string>();
  readonly result$ = this.resultSubject.asObservable();
  private armed = false;
  private armedUntil = 0;
  private lastRecheckAt = 0;

  /** Call right before opening the OAuth popup. Rechecks stop after 10 minutes
   *  (user closed the popup without logging in) or on the first real result. */
  arm(): void { this.armed = true; this.armedUntil = Date.now() + 10 * 60_000; }
  disarm(): void { this.armed = false; }

  private emit(status: string): void {
    this.armed = false;
    this.resultSubject.next(status);
  }

  private returnHandler = (): void => {
    if (!this.armed || document.visibilityState !== 'visible') return;
    const now = Date.now();
    if (now > this.armedUntil) { this.armed = false; return; }
    // focus and visibilitychange both fire on one return to the tab: one recheck is enough.
    if (now - this.lastRecheckAt < 1000) return;
    this.lastRecheckAt = now;
    this.resultSubject.next('recheck');
  };

  private storageHandler = (e: StorageEvent): void => {
    if (e.key?.endsWith('_oauth_connected') && e.newValue) {
      localStorage.removeItem(e.key);
      this.emit('connected');
    }
  };

  private messageHandler = (e: MessageEvent): void => {
    if (e.origin !== window.location.origin) return;
    if (typeof e.data?.type === 'string' && e.data.type.endsWith('-oauth-result')) {
      this.emit(e.data.status);
    }
  };

  constructor() {
    for (const name of OAUTH_CHANNEL_NAMES) {
      try {
        const bc = new BroadcastChannel(name);
        bc.onmessage = (e) => {
          if (typeof e.data?.type === 'string' && e.data.type.endsWith('-oauth-result')) {
            this.emit(e.data.status);
          }
        };
        this.channels.push(bc);
      } catch (_) { /* BroadcastChannel unsupported — storage/message fallbacks still work */ }
    }
    window.addEventListener('storage', this.storageHandler);
    window.addEventListener('message', this.messageHandler);
    window.addEventListener('focus', this.returnHandler);
    document.addEventListener('visibilitychange', this.returnHandler);
  }

  ngOnDestroy(): void {
    this.channels.forEach(bc => bc.close());
    this.channels = [];
    window.removeEventListener('storage', this.storageHandler);
    window.removeEventListener('message', this.messageHandler);
    window.removeEventListener('focus', this.returnHandler);
    document.removeEventListener('visibilitychange', this.returnHandler);
    this.resultSubject.complete();
  }
}
