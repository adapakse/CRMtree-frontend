import { ChangeDetectionStrategy, Component, OnInit, inject, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoDirective, TranslocoService, provideTranslocoScope } from '@jsverse/transloco';
import { MAILBOX_ERROR, MailboxApiService, MailboxBlocklistEntry } from '../../../core/services/mailbox-api.service';
import { ToastService } from '../../../core/services/toast.service';
import { describeHttpError } from '../../../core/services/http-error-message';
import { INBOX_SHARED_STYLES } from './inbox.styles';

/** Dialog: the person's own list of blocked addresses and domains. */
@Component({
  selector: 'wt-crm-inbox-blocklist',
  standalone: true,
  imports: [FormsModule, TranslocoDirective],
  providers: [provideTranslocoScope('inbox')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
<div class="ib-overlay is-centered" *transloco="let t; prefix: 'inbox'" (click)="closed.emit()">
  <div class="ib-dialog" role="dialog" aria-modal="true" [attr.aria-label]="t('blocklist.title')" (click)="$event.stopPropagation()">
    <div class="ib-panel-hdr">
      <h2>{{ t('blocklist.title') }}</h2>
      <button class="ib-close" [attr.aria-label]="t('actions.close')" (click)="closed.emit()">✕</button>
    </div>

    <div class="ib-panel-body">
      <p class="ib-muted">{{ t('blocklist.hint') }}</p>
      <div class="fg">
        <label class="fl" for="ib-block-pattern">{{ t('blocklist.add') }}</label>
        <div class="ib-add">
          <input id="ib-block-pattern" class="fi" maxlength="320" [class.fi-err]="!!patternError()" [placeholder]="t('blocklist.placeholder')"
                 [(ngModel)]="pattern" (keyup.enter)="add()">
          <button class="btn btn-p" [disabled]="isSaving()" (click)="add()"><i class="ei ei-plus"></i> {{ t('blocklist.addButton') }}</button>
        </div>
        @if (patternError()) { <span class="field-err">{{ patternError() }}</span> }
      </div>

      @if (isLoading()) {
        <div class="ib-muted">{{ t('page.loading') }}</div>
      } @else if (!entries().length) {
        <div class="ib-muted">{{ t('blocklist.empty') }}</div>
      } @else {
        <div class="ib-entries">
          @for (entry of entries(); track entry.id) {
            <div class="ib-entry">
              <span>{{ entry.pattern }}</span>
              <button class="btn-quiet btn-quiet-danger" (click)="remove(entry)">{{ t('blocklist.remove') }}</button>
            </div>
          }
        </div>
        <p class="ib-muted">{{ t('blocklist.removeHint') }}</p>
      }
    </div>

    <div class="ib-panel-ftr">
      <button class="btn btn-g" (click)="closed.emit()">{{ t('actions.close') }}</button>
    </div>
  </div>
</div>
  `,
  styles: [INBOX_SHARED_STYLES, `
    .ib-add { display: flex; gap: 8px; flex-wrap: wrap; }
    .ib-add .fi { flex: 1 1 200px; min-width: 0; }
    .ib-entries { display: grid; border: 1px solid var(--gray-200); border-radius: 10px; overflow: hidden; }
    .ib-entry { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 12px; font-size: 14px;
                color: var(--gray-800); border-bottom: 1px solid var(--gray-100); overflow-wrap: anywhere; }
    .ib-entry:last-child { border-bottom: 0; }
  `],
})
export class CrmInboxBlocklistComponent implements OnInit {
  private readonly api = inject(MailboxApiService);
  private readonly toast = inject(ToastService);
  private readonly transloco = inject(TranslocoService);

  readonly closed = output<void>();
  readonly changed = output<void>();

  readonly entries = signal<MailboxBlocklistEntry[]>([]);
  readonly isLoading = signal(true);
  readonly isSaving = signal(false);
  readonly patternError = signal<string | null>(null);
  pattern = '';

  ngOnInit(): void {
    this.load();
  }

  add(): void {
    const pattern = this.pattern.trim();
    if (!pattern) {
      this.patternError.set(this.transloco.translate('inbox.blocklist.invalid'));
      return;
    }
    this.patternError.set(null);
    this.isSaving.set(true);
    this.api.addToBlocklist(pattern).subscribe({
      next: entry => {
        this.isSaving.set(false);
        this.pattern = '';
        this.toast.success(this.transloco.translate('inbox.toast.blocked', { pattern: entry.pattern }));
        this.changed.emit();
        this.load();
      },
      error: error => {
        this.isSaving.set(false);
        const isInvalid = error?.status === 400 || error?.error?.code === MAILBOX_ERROR.invalidPattern;
        this.patternError.set(isInvalid ? this.transloco.translate('inbox.blocklist.invalid') : describeHttpError(error, this.transloco));
      },
    });
  }

  remove(entry: MailboxBlocklistEntry): void {
    this.api.removeFromBlocklist(entry.id).subscribe({
      next: () => {
        this.entries.set(this.entries().filter(other => other.id !== entry.id));
        this.changed.emit();
      },
      error: () => undefined,
    });
  }

  private load(): void {
    this.api.listBlocklist().subscribe({
      next: ({ items }) => { this.entries.set(items); this.isLoading.set(false); },
      error: () => this.isLoading.set(false),
    });
  }
}
