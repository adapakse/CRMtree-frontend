import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoDirective, TranslocoService, provideTranslocoScope } from '@jsverse/transloco';
import { MAILBOX_ERROR, MailboxApiService } from '../../../core/services/mailbox-api.service';
import { ToastService } from '../../../core/services/toast.service';
import { describeHttpError } from '../../../core/services/http-error-message';

const MIN_DAYS = 1;

/**
 * Inbox module settings of the organisation (tenant admin): how long messages
 * that are not linked to a lead or partner are kept, and how far back a newly
 * connected mailbox is imported. The import range can never exceed the retention.
 */
@Component({
  selector: 'wt-inbox-settings',
  standalone: true,
  imports: [FormsModule, TranslocoDirective],
  providers: [provideTranslocoScope('admin')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
<form class="inb" *transloco="let t; prefix: 'admin.settings.inbox'" (ngSubmit)="save()" autocomplete="off">
  <p class="inb-muted">{{ t('lead') }}</p>
  @if (isLoading()) {
    <div class="inb-muted">{{ t('loading') }}</div>
  } @else {
    <div class="inb-row">
      <div class="fg">
        <label class="fl" for="inbRetention">{{ t('retention') }} <span class="req">*</span></label>
        <input id="inbRetention" name="retention" type="number" class="fi inb-num" [min]="minDays" [max]="maxDays()"
               [class.fi-err]="!!retentionError()" [(ngModel)]="retentionDays">
        @if (retentionError()) { <span class="field-err">{{ retentionError() }}</span> }
        <span class="inb-muted">{{ t('retentionHint') }}</span>
      </div>
      <div class="fg">
        <label class="fl" for="inbBackfill">{{ t('backfill') }} <span class="req">*</span></label>
        <input id="inbBackfill" name="backfill" type="number" class="fi inb-num" [min]="minDays" [max]="maxDays()"
               [class.fi-err]="!!backfillError()" [(ngModel)]="backfillDays">
        @if (backfillError()) { <span class="field-err">{{ backfillError() }}</span> }
        <span class="inb-muted">{{ t('backfillHint') }}</span>
      </div>
    </div>
    <div><button type="submit" class="btn btn-p" [disabled]="isSaving()"><i class="ei ei-save"></i> {{ t('save') }}</button></div>
  }
</form>
  `,
  styles: [`
    :host { display: block; }
    .inb { display: grid; gap: 12px; }
    .inb-muted { margin: 0; font-size: 12px; color: var(--gray-500); }
    .inb-row { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 16px; }
    .inb-num { width: 120px; }
  `],
})
export class InboxSettingsComponent implements OnInit {
  private readonly api = inject(MailboxApiService);
  private readonly toast = inject(ToastService);
  private readonly transloco = inject(TranslocoService);

  readonly minDays = MIN_DAYS;
  readonly maxDays = signal(365);
  readonly isLoading = signal(true);
  readonly isSaving = signal(false);
  readonly retentionError = signal<string | null>(null);
  readonly backfillError = signal<string | null>(null);
  retentionDays: number | null = null;
  backfillDays: number | null = null;

  ngOnInit(): void {
    this.api.getSettings().subscribe({
      next: settings => {
        this.retentionDays = settings.retention_days;
        this.backfillDays = settings.backfill_days;
        this.maxDays.set(settings.max_retention_days);
        this.isLoading.set(false);
      },
      error: error => {
        this.isLoading.set(false);
        this.toast.error(describeHttpError(error, this.transloco));
      },
    });
  }

  save(): void {
    const retention = Number(this.retentionDays);
    const backfill = Number(this.backfillDays);
    const range = { min: MIN_DAYS, max: this.maxDays() };
    this.retentionError.set(this.isInRange(retention) ? null : this.label('range', range));
    this.backfillError.set(
      !this.isInRange(backfill) ? this.label('range', range)
        : backfill > retention ? this.label('backfillTooLong') : null,
    );
    if (this.retentionError() || this.backfillError()) return;

    this.isSaving.set(true);
    this.api.saveSettings({ retention_days: retention, backfill_days: backfill }).subscribe({
      next: () => {
        this.isSaving.set(false);
        this.toast.success(this.label('saved'));
      },
      error: error => {
        this.isSaving.set(false);
        if (error?.error?.code === MAILBOX_ERROR.invalidSettings) this.backfillError.set(this.label('backfillTooLong'));
        else this.toast.error(describeHttpError(error, this.transloco));
      },
    });
  }

  private isInRange(days: number): boolean {
    return Number.isInteger(days) && days >= MIN_DAYS && days <= this.maxDays();
  }

  private label(key: string, params?: Record<string, unknown>): string {
    return this.transloco.translate(`admin.settings.inbox.${key}`, params);
  }
}
