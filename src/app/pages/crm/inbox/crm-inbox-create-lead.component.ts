import { ChangeDetectionStrategy, Component, OnInit, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { TranslocoDirective, TranslocoService, provideTranslocoScope } from '@jsverse/transloco';
import { CrmApiService, LeadSource } from '../../../core/services/crm-api.service';
import {
  MAILBOX_ERROR, MailboxApiService, MailboxExistingRecord, MailboxMessage,
} from '../../../core/services/mailbox-api.service';
import { ToastService } from '../../../core/services/toast.service';
import { describeHttpError } from '../../../core/services/http-error-message';
import { INBOX_SHARED_STYLES } from './inbox.styles';
import { PhoneInputComponent } from '../../../shared/components/phone-input/phone-input.component';

interface LeadForm {
  company: string;
  contact_name: string;
  email: string;
  phone: string;
  website: string;
  source: string;
  notes: string;
}

const EMPTY_FORM: LeadForm = { company: '', contact_name: '', email: '', phone: '', website: '', source: '', notes: '' };

/**
 * Side panel: a new lead from the sender of a message. The form is filled
 * from the message; when the sender's company is already in CRM the lead is
 * not created — the panel says whose record it is.
 */
@Component({
  selector: 'wt-crm-inbox-create-lead',
  standalone: true,
  imports: [PhoneInputComponent, FormsModule, TranslocoDirective],
  providers: [provideTranslocoScope('inbox')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
<div class="ib-overlay" *transloco="let t; prefix: 'inbox'" (click)="closed.emit()">
  <div class="ib-panel" role="dialog" aria-modal="true" [attr.aria-label]="t('createLead.title')" (click)="$event.stopPropagation()">
    <div class="ib-panel-hdr">
      <h2>{{ t('createLead.title') }}</h2>
      <button class="ib-close" [attr.aria-label]="t('actions.close')" (click)="closed.emit()">✕</button>
    </div>

    <div class="ib-panel-body">
      @if (isLoading()) {
        <div class="ib-muted">{{ t('page.loading') }}</div>
      } @else if (existingRecord(); as existing) {
        <div class="ib-note" role="alert">
          <i class="ei ei-warn"></i>
          <div>
            <b>{{ t('createLead.exists.title', { company: existing.company }) }}</b>
            <div>{{ existing.owner_name
              ? t('createLead.exists.' + existing.record_type + 'Owner', { owner: existing.owner_name })
              : t('createLead.exists.' + existing.record_type + 'NoOwner') }}</div>
            <div>{{ existing.can_link ? t('createLead.exists.canLink') : t('createLead.exists.cannotLink') }}</div>
          </div>
        </div>
      } @else {
        <p class="ib-muted">{{ t('createLead.hint') }}</p>
        <div class="fg">
          <label class="fl" for="ib-company">{{ t('createLead.company') }} <span class="req">*</span></label>
          <input id="ib-company" class="fi" maxlength="200" [class.fi-err]="isCompanyMissing()" [(ngModel)]="form.company">
          @if (isCompanyMissing()) { <span class="field-err">{{ t('createLead.companyRequired') }}</span> }
        </div>
        <div class="fg">
          <label class="fl" for="ib-contact">{{ t('createLead.contact') }}</label>
          <input id="ib-contact" class="fi" maxlength="200" [(ngModel)]="form.contact_name">
        </div>
        <div class="fg">
          <label class="fl" for="ib-email">{{ t('createLead.email') }}</label>
          <input id="ib-email" class="fi" type="email" maxlength="320" [(ngModel)]="form.email">
        </div>
        <div class="fg">
          <label class="fl">{{ t('createLead.phone') }}</label>
          <wt-phone-input [(ngModel)]="form.phone" />
        </div>
        <div class="fg">
          <label class="fl" for="ib-website">{{ t('createLead.website') }}</label>
          <input id="ib-website" class="fi" maxlength="200" [(ngModel)]="form.website">
        </div>
        <div class="fg">
          <label class="fl" for="ib-source">{{ t('createLead.source') }}</label>
          <select id="ib-source" class="fsel" [(ngModel)]="form.source">
            @for (source of sources(); track source.value) { <option [value]="source.value">{{ source.label }}</option> }
          </select>
        </div>
        <div class="fg">
          <label class="fl" for="ib-notes">{{ t('createLead.notes') }}</label>
          <textarea id="ib-notes" class="fta" rows="4" [(ngModel)]="form.notes"></textarea>
        </div>
        <p class="ib-muted">{{ t('createLead.moveHint') }}</p>
      }
    </div>

    <div class="ib-panel-ftr">
      <button class="btn btn-g" (click)="closed.emit()">{{ t('actions.cancel') }}</button>
      @if (existingRecord(); as existing) {
        @if (existing.can_link) {
          <button class="btn btn-p" (click)="linkRequested.emit()"><i class="ei ei-link"></i> {{ t('actions.link') }}</button>
        }
      } @else if (!isLoading()) {
        <button class="btn btn-p" [disabled]="isSaving()" (click)="save()"><i class="ei ei-plus"></i> {{ t('actions.createLead') }}</button>
      }
    </div>
  </div>
</div>
  `,
  styles: [INBOX_SHARED_STYLES],
})
export class CrmInboxCreateLeadComponent implements OnInit {
  private readonly api = inject(MailboxApiService);
  private readonly crmApi = inject(CrmApiService);
  private readonly toast = inject(ToastService);
  private readonly transloco = inject(TranslocoService);
  private readonly router = inject(Router);

  readonly message = input.required<MailboxMessage>();
  readonly closed = output<void>();
  readonly created = output<void>();
  readonly linkRequested = output<void>();

  readonly isLoading = signal(true);
  readonly isSaving = signal(false);
  readonly isCompanyMissing = signal(false);
  readonly existingRecord = signal<MailboxExistingRecord | null>(null);
  readonly sources = signal<LeadSource[]>([]);
  form: LeadForm = { ...EMPTY_FORM };

  ngOnInit(): void {
    this.crmApi.getLeadSources().subscribe({ next: sources => this.sources.set(sources), error: () => undefined });
    this.api.getLeadDraft(this.message().id).subscribe({
      next: ({ draft, existing_record }) => {
        this.form = {
          ...EMPTY_FORM, company: draft.company, contact_name: draft.contact_name, email: draft.email,
          website: draft.website ?? '', source: draft.source, notes: draft.notes,
        };
        this.existingRecord.set(existing_record);
        this.isLoading.set(false);
      },
      error: () => this.closed.emit(),
    });
  }

  save(): void {
    this.isCompanyMissing.set(!this.form.company.trim());
    if (this.isCompanyMissing()) return;
    this.isSaving.set(true);
    this.api.createLead(this.message().id, this.form).subscribe({
      next: ({ lead, moved_messages }) => {
        this.toast.success(this.transloco.translate('inbox.toast.leadCreated', { company: lead.company, count: moved_messages }));
        this.created.emit();
        this.router.navigate(['/crm/leads', lead.id]);
      },
      error: error => {
        this.isSaving.set(false);
        if (error?.error?.code === MAILBOX_ERROR.senderAlreadyInCrm && error.error.existing_record) {
          this.existingRecord.set(error.error.existing_record);
          return;
        }
        this.toast.error(describeHttpError(error, this.transloco));
      },
    });
  }
}
