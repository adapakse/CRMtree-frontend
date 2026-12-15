import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Observable, map } from 'rxjs';
import { TranslocoDirective, TranslocoService, provideTranslocoScope } from '@jsverse/transloco';
import { CrmApiService } from '../../../core/services/crm-api.service';
import {
  MAILBOX_ERROR, MailboxApiService, MailboxMessage, MailboxRecordType,
} from '../../../core/services/mailbox-api.service';
import { ToastService } from '../../../core/services/toast.service';
import { describeHttpError } from '../../../core/services/http-error-message';
import { INBOX_SHARED_STYLES } from './inbox.styles';

interface RecordOption {
  id: number | string;
  company: string;
}

const SEARCH_DEBOUNCE_MS = 300;
const MIN_SEARCH_LENGTH = 2;
const RESULT_LIMIT = 10;

/** Dialog: attach the sender of a message to a lead or partner the person already works on. */
@Component({
  selector: 'wt-crm-inbox-link',
  standalone: true,
  imports: [FormsModule, TranslocoDirective],
  providers: [provideTranslocoScope('inbox')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
<div class="ib-overlay is-centered" *transloco="let t; prefix: 'inbox'" (click)="closed.emit()">
  <div class="ib-dialog" role="dialog" aria-modal="true" [attr.aria-label]="t('link.title')" (click)="$event.stopPropagation()">
    <div class="ib-panel-hdr">
      <h2>{{ t('link.title') }}</h2>
      <button class="ib-close" [attr.aria-label]="t('actions.close')" (click)="closed.emit()">✕</button>
    </div>

    <div class="ib-panel-body">
      <p class="ib-muted">{{ t('link.hint', { sender: message().from_name || message().from_email }) }}</p>
      <div class="tabs seg" role="group" [attr.aria-label]="t('link.recordType')">
        <button class="tab-btn" [class.active]="recordType() === 'lead'" (click)="setRecordType('lead')">{{ t('link.lead') }}</button>
        <button class="tab-btn" [class.active]="recordType() === 'partner'" (click)="setRecordType('partner')">{{ t('link.partner') }}</button>
      </div>
      <div class="fg">
        <label class="fl" for="ib-link-search">{{ t('link.search') }} <span class="req">*</span></label>
        <input id="ib-link-search" type="search" class="srch ib-wide" maxlength="200" [class.fi-err]="isTargetMissing()"
               [placeholder]="t('link.searchPlaceholder')" [ngModel]="searchText()" (ngModelChange)="onSearch($event)">
        @if (isTargetMissing()) { <span class="field-err">{{ t('link.pickRequired') }}</span> }
      </div>

      @if (isSearching()) {
        <div class="ib-muted">{{ t('page.loading') }}</div>
      } @else if (results().length) {
        <div class="ib-results" role="listbox">
          @for (record of results(); track record.id) {
            <button class="ib-result" role="option" [class.is-picked]="picked()?.id === record.id" [attr.aria-selected]="picked()?.id === record.id"
                    (click)="pick(record)">{{ record.company }}</button>
          }
        </div>
      } @else if (searchText().trim().length >= minSearchLength) {
        <div class="ib-muted">{{ t('link.noResults') }}</div>
      }

      <label class="ib-chk"><input type="checkbox" [(ngModel)]="shouldAddAsContact"> {{ t('link.addAsContact') }}</label>
      <p class="ib-muted">{{ t('link.moveHint') }}</p>
    </div>

    <div class="ib-panel-ftr">
      <button class="btn btn-g" (click)="closed.emit()">{{ t('actions.cancel') }}</button>
      <button class="btn btn-p" [disabled]="isSaving()" (click)="save()"><i class="ei ei-link"></i> {{ t('actions.link') }}</button>
    </div>
  </div>
</div>
  `,
  styles: [INBOX_SHARED_STYLES, `
    .ib-wide { width: 100%; }
    .ib-results { display: grid; border: 1px solid var(--gray-200); border-radius: 10px; overflow: hidden; }
    .ib-result { border: 0; border-bottom: 1px solid var(--gray-100); background: none; text-align: left; padding: 10px 12px; font: inherit;
                 font-size: 14px; color: var(--gray-800); cursor: pointer; overflow-wrap: anywhere; }
    .ib-result:last-child { border-bottom: 0; }
    .ib-result:hover { background: var(--gray-50); }
    .ib-result.is-picked { background: var(--orange-pale); font-weight: 600; }
    .ib-chk { display: inline-flex; align-items: center; gap: 8px; font-size: 14px; color: var(--gray-700); cursor: pointer; }
  `],
})
export class CrmInboxLinkComponent implements OnInit {
  private readonly api = inject(MailboxApiService);
  private readonly crmApi = inject(CrmApiService);
  private readonly toast = inject(ToastService);
  private readonly transloco = inject(TranslocoService);
  private readonly destroyRef = inject(DestroyRef);

  readonly message = input.required<MailboxMessage>();
  readonly closed = output<void>();
  readonly linked = output<void>();

  readonly minSearchLength = MIN_SEARCH_LENGTH;
  readonly recordType = signal<MailboxRecordType>('lead');
  readonly searchText = signal('');
  readonly results = signal<RecordOption[]>([]);
  readonly picked = signal<RecordOption | null>(null);
  readonly isSearching = signal(false);
  readonly isSaving = signal(false);
  readonly isTargetMissing = signal(false);
  shouldAddAsContact = true;

  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  private searchRevision = 0;

  ngOnInit(): void {
    this.destroyRef.onDestroy(() => { if (this.searchTimer) clearTimeout(this.searchTimer); });
  }

  setRecordType(recordType: MailboxRecordType): void {
    this.recordType.set(recordType);
    this.picked.set(null);
    this.search();
  }

  onSearch(text: string): void {
    this.searchText.set(text);
    this.picked.set(null);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.search(), SEARCH_DEBOUNCE_MS);
  }

  pick(record: RecordOption): void {
    this.picked.set(record);
    this.isTargetMissing.set(false);
  }

  save(): void {
    const target = this.picked();
    this.isTargetMissing.set(!target);
    if (!target) return;
    this.isSaving.set(true);
    const body = this.recordType() === 'lead'
      ? { lead_id: Number(target.id), add_as_contact: this.shouldAddAsContact }
      : { partner_id: String(target.id), add_as_contact: this.shouldAddAsContact };
    this.api.linkToRecord(this.message().id, body).subscribe({
      next: result => {
        this.toast.success(this.transloco.translate('inbox.toast.linked', { company: result.company, count: result.moved_messages }));
        this.linked.emit();
      },
      error: error => {
        this.isSaving.set(false);
        this.toast.error(error?.error?.code === MAILBOX_ERROR.recordForbidden
          ? this.transloco.translate('inbox.link.forbidden')
          : describeHttpError(error, this.transloco));
      },
    });
  }

  private search(): void {
    const text = this.searchText().trim();
    const revision = ++this.searchRevision;
    if (text.length < MIN_SEARCH_LENGTH) {
      this.results.set([]);
      this.isSearching.set(false);
      return;
    }
    this.isSearching.set(true);
    const query = { search: text, limit: RESULT_LIMIT };
    const request: Observable<RecordOption[]> = this.recordType() === 'lead'
      ? this.crmApi.getLeads(query).pipe(map(page => page.data.map(lead => ({ id: lead.id, company: lead.company }))))
      // A partner known only from the data warehouse has no CRM record to attach mail to.
      : this.crmApi.getPartners(query).pipe(map(page => page.data.flatMap(
        partner => (partner.crm_uuid ? [{ id: partner.crm_uuid, company: partner.company }] : []))));
    request.subscribe({
      next: records => {
        if (revision !== this.searchRevision) return;
        this.results.set(records);
        this.isSearching.set(false);
      },
      error: () => {
        if (revision !== this.searchRevision) return;
        this.results.set([]);
        this.isSearching.set(false);
      },
    });
  }
}
