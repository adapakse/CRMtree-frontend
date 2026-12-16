import { ChangeDetectionStrategy, Component, ElementRef, effect, inject, viewChild } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { ConfirmService } from '../../../core/services/confirm.service';

/** The dialog behind `ConfirmService.ask()`. Mounted once, in the app root. */
@Component({
  selector: 'wt-confirm-dialog',
  standalone: true,
  imports: [TranslocoPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (confirm.request(); as request) {
      <div class="cd-overlay" (click)="confirm.answer(false)" (keydown.escape)="confirm.answer(false)">
        <div class="cd-dialog" role="alertdialog" aria-modal="true" aria-describedby="cd-message" (click)="$event.stopPropagation()">
          <div class="cd-body" id="cd-message">{{ request.message }}</div>
          <div class="cd-ftr">
            <button class="btn btn-g" (click)="confirm.answer(false)">{{ 'actions.cancel' | transloco }}</button>
            <button #confirmButton class="btn" [class.btn-d]="request.danger" [class.btn-p]="!request.danger" (click)="confirm.answer(true)">{{ 'actions.confirm' | transloco }}</button>
          </div>
        </div>
      </div>
    }
  `,
  styles: [`
    .cd-overlay { position: fixed; inset: 0; z-index: 1000; background: rgba(0, 0, 0, .4); display: flex; justify-content: center; align-items: center; padding: 16px; }
    .cd-dialog { width: 480px; max-width: 100%; max-height: calc(100dvh - 32px); background: var(--surface); border-radius: 14px;
                 border: 1px solid var(--gray-200); display: flex; flex-direction: column; box-shadow: var(--shadow-lg); }
    .cd-body { padding: 20px; font-size: 14px; line-height: 1.5; color: var(--gray-700); white-space: pre-line; overflow-y: auto; overflow-wrap: anywhere; }
    .cd-ftr { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; justify-content: flex-end; padding: 12px 20px; border-top: 1px solid var(--gray-200); }
    @media (max-width: 767px) {
      .cd-ftr { flex-direction: column-reverse; align-items: stretch; }
    }
  `],
})
export class ConfirmDialogComponent {
  readonly confirm = inject(ConfirmService);
  private readonly confirmButton = viewChild<ElementRef<HTMLButtonElement>>('confirmButton');

  constructor() {
    // The browser's own dialog starts on the confirm button; so does this one (Enter confirms, Esc cancels).
    effect(() => {
      const button = this.confirmButton();
      if (button) button.nativeElement.focus();
    });
  }
}
