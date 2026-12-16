import { Injectable, inject } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { RouterStateSnapshot, TitleStrategy } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';

const APP_NAME = 'CRMtree';

/**
 * Karta przeglądarki: „Nazwa ekranu · CRMtree”. `title` w trasie to klucz tłumaczenia
 * (te same nazwy co w menu bocznym), więc nazwa jest w języku interfejsu.
 */
@Injectable({ providedIn: 'root' })
export class PageTitleStrategy extends TitleStrategy {
  private readonly title = inject(Title);
  private readonly transloco = inject(TranslocoService);

  override updateTitle(snapshot: RouterStateSnapshot): void {
    const key = this.buildTitle(snapshot);
    const screen = key ? this.transloco.translate(key) : '';
    this.title.setTitle(screen && screen !== key ? `${screen} · ${APP_NAME}` : APP_NAME);
  }
}
