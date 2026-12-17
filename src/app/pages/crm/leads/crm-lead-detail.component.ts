// src/app/pages/crm/leads/crm-lead-detail.component.ts
import { Component, OnInit, OnDestroy, Input, inject, ChangeDetectorRef, NgZone, ViewChild } from '@angular/core';
import { ActTypeIconComponent } from './act-type-icon.component';
import { ContactBlockComponent } from '../../../shared/components/contact-block/contact-block.component';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { sanitizeEmailHtml } from '../../../shared/utils/email-html.util';
import { CommonModule } from '@angular/common';
import { RouterModule, Router, ActivatedRoute } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { finalize } from 'rxjs/operators';
import { Subscription } from 'rxjs';
import {
  CrmApiService, Lead, LeadActivity, LeadStage,
  LEAD_SOURCES, LeadSource, LeadContact, LinkedDocument, LeadHistoryEntry, CrmUser,
  GmailSendResult, ConsentValue, EmailStatus, GmailThreadResponse, WhatsappHistoryEntry, WhatsappTemplateSelection, SmsConversation,
} from '../../../core/services/crm-api.service';
import { AppSettingsService } from '../../../core/services/app-settings.service';
import { LeadStagesService } from '../../../core/services/lead-stages.service';
import { AuthService } from '../../../core/auth/auth.service';
import { ActivityCountBadgeComponent } from '../../../shared/components/activity-count-badge/activity-count-badge.component';
import { AddToCalendarComponent } from '../../../shared/components/add-to-calendar/add-to-calendar.component';
import { EntityAttachment } from '../../../core/services/entity-attachments-api.service';
import { EntityAttachmentsComponent } from '../../../shared/components/entity-attachments/entity-attachments.component';
import { PendingAttachmentsComponent } from '../../../shared/components/entity-attachments/pending-attachments.component';
import { EntityAttachmentsApiService } from '../../../core/services/entity-attachments-api.service';
import { ToastService } from '../../../core/services/toast.service';
import { LinkedProjectTasksComponent } from '../../../shared/components/linked-project-tasks/linked-project-tasks.component';
import { CustomFieldsComponent } from '../../../shared/components/custom-fields/custom-fields.component';
import { CalendarEntry, activityCalendarEntry } from '../../../shared/utils/calendar-export.util';
import { PhoneCallSimulatorComponent } from '../../../shared/components/phone-call-simulator/phone-call-simulator.component';
import { PbxService } from '../../../core/services/pbx.service';
import { formatAddressDisplay, formatAddressListDisplay, countExtraAddresses, isSameMailboxAddress, decodeAddressEntities, takeTypedAddresses } from '../../../shared/utils/email-address.util';
import { trimEdgeEmptyHtml, softenNonBreakingSpaces } from '../../../shared/utils/email-body.util';
import { formatPhoneDisplay, requiresCountryCode, normalizePhoneDigits, PhonePipe } from '../../../shared/utils/phone-format.util';
import { isWhatsappWindowOpen } from '../../../shared/utils/whatsapp-window.util';
import { WhatsappTemplatePickerComponent } from '../../../shared/components/whatsapp-template-picker/whatsapp-template-picker.component';
import { EMAIL_PROVIDERS, EmailProviderKey } from '../../../core/config/email-providers.config';
import { EmailOauthListenerService } from '../../../core/services/email-oauth-listener.service';
import { QuillModule } from 'ngx-quill';
import { PersonConsentsComponent } from '../../../shared/components/person-consents/person-consents.component';
import { TranslocoDirective, TranslocoPipe, TranslocoService, provideTranslocoScope } from '@jsverse/transloco';
import { FormErrorSummaryComponent } from '../../../shared/forms/form-error-summary.component';
import { LocaleService } from '../../../core/i18n/locale.service';
import { leadSourceLabelKey } from '../../../core/i18n/crm-label-keys';
import { localizedApiErrorMessage } from '../../../core/services/api-error.util';
import { PhoneInputComponent } from '../../../shared/components/phone-input/phone-input.component';
import { describeHttpError } from '../../../core/services/http-error-message';
import { amountError, scrollToFirstFieldError } from '../../../shared/utils/field-error.util';
import { TenantDefaultLabelPipe, TenantDefaultLabels } from '../../../core/i18n/tenant-default-label.pipe';
import { ConfirmService } from '../../../core/services/confirm.service';
import { ActivateDirective } from '../../../shared/utils/activate.directive';

// One WhatsApp conversation = all messages with a single counterpart phone
// number. Numbers are never merged into each other's history.
interface WhatsappConversation {
  phone: string;
  messages: WhatsappHistoryEntry[];
}

interface WhatsappConvUiState {
  expanded: boolean;
  replyOpen: boolean;
  replyMessage: string;
  replySending: boolean;
  replyError: string | null;
}

@Component({
  selector: 'wt-crm-lead-detail',
  standalone: true,
  imports: [ActivateDirective, PhonePipe, CommonModule, RouterModule, FormsModule, PhoneInputComponent, ActTypeIconComponent, ContactBlockComponent, ActivityCountBadgeComponent, PhoneCallSimulatorComponent, QuillModule,
            AddToCalendarComponent, LinkedProjectTasksComponent, EntityAttachmentsComponent, PendingAttachmentsComponent, CustomFieldsComponent, WhatsappTemplatePickerComponent, TranslocoDirective, TranslocoPipe, FormErrorSummaryComponent, PersonConsentsComponent, TenantDefaultLabelPipe],
  providers: [EmailOauthListenerService, provideTranslocoScope('crm')],
  template: `
<ng-container *transloco="let t; prefix: 'crm'">
<div class="card-page" style="display:flex;flex-direction:column;height:100%;overflow:hidden;padding:24px;box-sizing:border-box;gap:24px" *ngIf="lead">

  <!-- HEADER -->
  <div class="card-hdr" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;flex-shrink:0">
    <button type="button" class="back-link" routerLink="/crm/leads"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>{{ t('leadDetail.header.backToLeads') }}</button>
    <div class="card-hdr-name" style="display:flex;align-items:center;gap:12px;flex:1;min-width:0">
      <div *ngIf="lead.logo_url && logoSasUrl" style="width:36px;height:36px;border-radius:50%;background-size:cover;background-position:center;box-shadow:var(--shadow-sm);flex-shrink:0;background-color:var(--gray-50)"
           [style.background-image]="logoSasUrl"></div>
      <h1 style="font-size:22px;font-weight:800;margin:0;color:var(--gray-800);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{{lead.company}}</h1>
    </div>
    <span class="stage-badge"
          [style.background]="stages.pillBackground(lead.stage)"
          [style.color]="stages.color(lead.stage)">{{stageLabel(lead.stage)}}</span>
    <span *ngIf="lead.hot" style="background:color-mix(in srgb, #fef3c7 var(--tint-mix), var(--surface));color:oklch(from #92400e max(l, var(--text-min-l)) c h);font-size:12px;padding:2px 8px;border-radius:10px;font-weight:700;display:inline-flex;align-items:center;gap:4px">🔥 {{ t('leadDetail.header.hot') }}</span>
    <span *ngIf="lead.hold_active" style="background:color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface));color:var(--gray-700);font-size:12px;padding:2px 8px;border-radius:10px;font-weight:700;display:inline-flex;align-items:center;gap:4px" title="{{lead.hold_reason | tenantLabel:'holdReasons'}}">⏸️{{ t('leadDetail.hold.until', { date: (lead.hold_until | date:'d MMM y') }) }}</span>
    <div class="card-hdr-actions" style="display:flex;gap:8px;flex-wrap:wrap">
      <button class="btn btn-quiet btn-sm hdr-btn" *ngIf="canEdit && (lead.hold_active || isHoldEligibleStage(lead.stage))"
              [style.background]="lead.hold_active ? 'color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface))' : ''"
              [style.color]="lead.hold_active ? 'var(--gray-700)' : ''"
              (click)="openHoldModal()"
              [title]="lead.hold_active ? t('leadDetail.hold.editTooltip', { date: (lead.hold_until | date:'d MMM y') }) : t('leadDetail.hold.set')">
        <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5v14M15 5v14"/></svg>{{ lead.hold_active ? t('leadDetail.hold.active') : t('leadDetail.hold.label') }}
      </button>
      <button class="btn btn-quiet btn-sm hdr-btn" *ngIf="canEdit && lead.stage !== 'archived'" (click)="archiveLead()" [title]="t('leadDetail.archive.tooltip')">
        <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10h14V9M10 13h4"/></svg>{{ t('leadDetail.archive.action') }}
      </button>
      <button class="btn btn-quiet btn-sm hdr-btn" *ngIf="lead.phone && canEdit"  (click)="mockCall()"        [title]="t('calls.callNumber', { phone: (lead.phone | phone) })" [attr.aria-label]="t('calls.callNumber', { phone: (lead.phone | phone) })"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8.1 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"/></svg></button>
      <button class="btn btn-quiet btn-sm hdr-btn" *ngIf="lead.email && canEdit"  (click)="openEmailCompose()"  [title]="t('email.addressTooltip', { email: lead.email })">
        <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>{{ t('email.label') }}
        <span *ngIf="emailActivityCount>0" class="email-badge">{{emailActivityCount}}</span>
      </button>
      <button class="btn btn-quiet btn-sm hdr-btn" (click)="canEdit ? openEdit() : explainNoPermission()" [title]="canEdit ? t('leadDetail.edit.title') : t('leadDetail.edit.noPermission')"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>{{ t('leadDetail.header.edit') }}</button>
      <button class="btn btn-quiet btn-sm hdr-btn" *ngIf="!lead.converted_at && canEdit" (click)="openTestAccountModal()" [title]="t('leadDetail.testAccount.openTooltip')">
        <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>{{ t('leadDetail.testAccount.title') }}
        <span *ngIf="testAccount?.status==='created'" class="ta-badge-ok">✓</span>
        <span *ngIf="testAccount?.status==='error'"   class="ta-badge-err">!</span>
      </button>
      <button class="btn btn-p btn-sm hdr-btn" *ngIf="!lead.converted_at && canEdit" (click)="showConvert=true"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 15c-1.5 1.3-2 4-2 6 2 0 4.7-.5 6-2"/><path d="M9 18l-3-3c1-4 4-9 10-11 1 0 2 0 3 1 1 1 1 2 1 3-2 6-7 9-11 10z"/><circle cx="15" cy="9" r="1.6"/><path d="M8 12H4l2-3h4M12 16v4l3-2v-4"/></svg>{{ t('leadDetail.onboarding.start') }}</button>
    </div>
  </div>

  <!-- BODY: 3 kolumny -->
  <div class="card-body" [class.left-collapsed]="leftCollapsed" [style.grid-template-columns]="leftCollapsed ? '32px 1fr 260px' : '260px 1fr 260px'" style="flex:1;display:grid;gap:16px;overflow:hidden;min-height:0">

    <!-- LEWA: Informacje -->
    <div class="lead-card card-col-left" style="display:flex;flex-direction:column;min-height:0" [class.left-panel-collapsed]="leftCollapsed">
      <div class="left-panel-hdr">
        <span *ngIf="!leftCollapsed" class="left-panel-title">{{ t('leadDetail.info.title') }}</span>
        <button type="button" class="panel-collapse-btn" (click)="toggleLeftPanel()" [title]="leftCollapsed ? t('leadDetail.info.expandPanel') : t('leadDetail.info.collapsePanel')" [attr.aria-label]="leftCollapsed ? t('leadDetail.info.expandPanel') : t('leadDetail.info.collapsePanel')">@if (leftCollapsed) { <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18"/><path d="m14 9 3 3-3 3"/></svg> } @else { <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18"/><path d="m16 15-3-3 3-3"/></svg> }</button>
      </div>
      <div *ngIf="!leftCollapsed" class="card-info-scroll" style="padding:16px;overflow-y:auto;flex:1">

      <!-- Firma -->
      <div class="info-section">
        <div class="info-section-title">{{ t('leadDetail.sections.company') }}</div>
        <div class="info-kv kv-row"><span class="lbl">{{ t('leadDetail.fields.name') }}</span><span class="val fw">{{lead.company}}</span></div>
        <div class="info-kv kv-row" *ngIf="lead.nip"><span class="lbl">{{ t('leadDetail.fields.nip') }}</span><span class="val">{{lead.nip}}</span></div>
        <div class="info-kv kv-row" *ngIf="lead.website">
          <span class="lbl">{{ t('leadDetail.fields.www') }}</span>
          <span class="val val-line"><a class="link" [href]="'https://'+lead.website" target="_blank" [title]="lead.website">{{lead.website}}</a></span>
        </div>
        <div class="info-kv kv-row" *ngIf="lead.industry"><span class="lbl">{{ t('leadDetail.fields.industry') }}</span><span class="val">{{lead.industry}}</span></div>
        <div *ngIf="lead.hot" style="display:inline-flex;align-items:center;gap:4px;background:color-mix(in srgb, #fef3c7 var(--tint-mix), var(--surface));color:oklch(from #92400e max(l, var(--text-min-l)) c h);font-size:12px;padding:2px 10px;border-radius:10px;font-weight:700;margin-top:4px">🔥 {{ t('leadDetail.fields.hotLead') }}</div>
        <div *ngIf="lead.hold_active" style="display:inline-flex;flex-direction:column;gap:4px;background:var(--gray-100);color:var(--gray-700);font-size:12px;padding:8px 12px;border-radius:10px;font-weight:600;margin-top:4px">
          <span style="display:inline-flex;align-items:center;gap:4px">⏸️{{ t('leadDetail.hold.until', { date: (lead.hold_until | date:'d MMM y') }) }}</span>
          <span style="font-weight:400;color:var(--gray-500)">{{lead.hold_reason | tenantLabel:'holdReasons'}}</span>
        </div>
      </div>

      <!-- Główny kontakt -->
      <div class="info-section" *ngIf="lead.contact_name || lead.email || lead.phone">
        <div class="info-section-title">{{ t('leadDetail.sections.contact') }}</div>
        <wt-contact-block [name]="lead.contact_name" [title]="lead.contact_title"
                          [email]="lead.email" [emailActionTitle]="t('email.send')" (emailAction)="openEmailCompose()"
                          [phone]="lead.phone" [phoneActionTitle]="canEdit ? t('calls.call') : null" (phoneAction)="mockCall()"></wt-contact-block>
      </div>

      <!-- Dodatkowe kontakty -->
      <div class="info-section" *ngIf="lead.extra_contacts?.length">
        <div class="info-section-title">{{ t('leadDetail.sections.extraContacts') }}</div>
        @for (ec of lead.extra_contacts || []; track ec.id) {
          <div style="padding:8px 0;border-bottom:1px solid var(--gray-100)">
            <wt-contact-block [name]="ec.contact_name" [title]="ec.contact_title" [email]="ec.email" [phone]="ec.phone"></wt-contact-block>
          </div>
        }
      </div>

      <!-- Agent -->
      <div class="info-section" *ngIf="lead.agent_name || lead.agent_email || lead.agent_phone">
        <div class="info-section-title" style="color: var(--orange-text)"><i class="ei ei-handshake"></i> {{ t('leadDetail.sections.agent') }}</div>
        <div class="info-kv kv-row" *ngIf="lead.agent_name"><span class="lbl">{{ t('leadDetail.fields.fullName') }}</span><span class="val fw">{{lead.agent_name}}</span></div>
        <div class="info-kv kv-row" *ngIf="lead.agent_email">
          <span class="lbl">{{ t('leadDetail.fields.email') }}</span>
          <a class="val link" href="mailto:{{lead.agent_email}}">{{lead.agent_email}}</a>
        </div>
        <div class="info-kv kv-row" *ngIf="lead.agent_phone"><span class="lbl">{{ t('leadDetail.fields.phone') }}</span><span class="val">{{lead.agent_phone | phone}}</span></div>
      </div>

      <!-- Sprzedaż -->
      <div class="info-section">
        <div class="info-section-title">{{ t('leadDetail.sections.sales') }}</div>
        <div class="info-kv kv-row"><span class="lbl">{{ t('leadDetail.fields.stage') }}</span><span class="val"><span class="stage-badge" style="font-size:10px"
            [style.background]="stages.pillBackground(lead.stage)"
            [style.color]="stages.color(lead.stage)">{{stageLabel(lead.stage)}}</span></span></div>
        <div class="info-kv kv-row" *ngIf="stages.isLost(lead.stage) && lead.lost_reason">
          <span class="lbl">{{ t('leadDetail.fields.lostReason') }}</span>
          <span class="val" style="color:oklch(from #991b1b max(l, var(--text-min-l)) c h)">{{lead.lost_reason | tenantLabel:'lostReasons'}}</span>
        </div>
        <div class="info-kv kv-row"><span class="lbl">{{ t('leadDetail.fields.probability') }}</span><span class="val">{{lead.probability||0}}%</span></div>
        <div class="info-kv kv-row" *ngIf="lead.value_pln">
          <span class="lbl">{{ t('leadDetail.fields.annualTurnover') }}</span>
          <span class="val" style="color:var(--orange-dark);font-weight:600">{{lead.value_pln|number:'1.0-0'}} {{lead.annual_turnover_currency||'PLN'}}</span>
        </div>
        <div class="info-kv kv-row" *ngIf="lead.online_pct!=null"><span class="lbl">{{ t('leadDetail.fields.onlinePct') }}</span><span class="val">{{lead.online_pct}}%</span></div>
        <div class="info-kv kv-row" *ngIf="lead.source"><span class="lbl">{{ t('leadDetail.fields.source') }}</span><span class="val">{{sourceLabel(lead.source)}}</span></div>
        <div class="info-kv kv-row" *ngIf="lead.created_at"><span class="lbl">{{ t('leadDetail.fields.addedOn') }}</span><span class="val">{{lead.created_at|date:'d MMM y, HH:mm'}}</span></div>
        <div class="info-kv kv-row" *ngIf="lead.first_contact_date"><span class="lbl">{{ t('leadDetail.fields.firstContact') }}</span><span class="val">{{lead.first_contact_date|date:'d MMM y'}}</span></div>
        <div class="info-kv kv-row" *ngIf="lead.close_date"><span class="lbl">{{ t('leadDetail.fields.closeDate') }}</span><span class="val">{{lead.close_date|date:'d MMM y'}}</span></div>
        <div class="info-kv kv-row" *ngIf="lead.assigned_to_name"><span class="lbl">{{ t('leadDetail.fields.salesperson') }}</span><span class="val fw">{{lead.assigned_to_name}}</span></div>
      </div>

      <!-- Notatki i tagi -->
      <div class="info-section" *ngIf="lead.tags?.length || lead.notes">
        <div class="info-section-title">{{ t('leadDetail.sections.notes') }}</div>
        <div *ngIf="lead.tags?.length" style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:8px">
          <span *ngFor="let t of lead.tags" style="background:color-mix(in srgb, #eff6ff var(--tint-mix), var(--surface));color:oklch(from #1d4ed8 max(l, var(--text-min-l)) c h);border-radius:12px;padding:1px 8px;font-size:12px">{{t}}</span>
        </div>
        <div *ngIf="lead.notes" style="font-size:12px;color:var(--gray-500);white-space:pre-line;line-height:1.5">{{lead.notes}}</div>
      </div>

      <!-- Pola dodatkowe tenanta (migracja 0328) — podgląd; edycja w oknie „Edytuj". -->
      @if (lead.custom_fields?.length) {
        <div class="info-section">
          <div class="info-section-title">{{ t('leadDetail.sections.customFields') }}</div>
          <app-custom-fields [fields]="lead.custom_fields!" [readonly]="true" />
        </div>
      }

      </div>
    </div>

    <!-- ŚRODEK: Aktywności (tabs: Aktywności | Historia) -->
    <div class="lead-card card-col-mid" style="display:flex;flex-direction:column;overflow:hidden;min-height:0">

      <!-- STAGE STEPPER BAR -->
      <div class="stage-bar" style="background:var(--surface);border-bottom:1px solid var(--gray-100);padding:12px 16px;flex-shrink:0;display:flex;align-items:center;gap:8px">
        <!-- Onboarding in progress: blue banner -->
        <ng-container *ngIf="lead.stage==='onboarding'">
          <span style="font-size:16px"><i class="ei ei-hourglass"></i></span>
          <span style="color:oklch(from #1d4ed8 max(l, var(--text-min-l)) c h);font-weight:700;font-size:14px">{{ t('leadDetail.onboarding.inProgress') }}</span>
          <span style="font-size:12px;color:var(--gray-500);margin-left:4px">— {{ t('leadDetail.onboarding.partnerInProgress') }}</span>
          <span style="flex:1"></span>
          <span style="font-size:12px;color:var(--gray-400)">{{ t('leadDetail.onboarding.leadLocked') }}</span>
          <a routerLink="/crm/onboarding" style="font-size:12px;color:oklch(from #2563eb max(l, var(--text-min-l)) c h);font-weight:600;text-decoration:none;margin-left:8px">→ {{ t('leadDetail.onboarding.panelLink') }}</a>
        </ng-container>
        <!-- Onboarded: locked banner -->
        <ng-container *ngIf="lead.stage==='onboarded'">
          <span style="font-size:16px"><i class="ei ei-check-circle"></i></span>
          <span style="color:oklch(from #15803d max(l, var(--text-min-l)) c h);font-weight:700;font-size:14px">{{ t('leadDetail.onboarding.completedPartnerActive') }}</span>
          <span style="flex:1"></span>
          <span style="font-size:12px;color:var(--gray-400)">{{ t('leadDetail.onboarding.leadLocked') }}</span>
          <a routerLink="/crm/partners" style="font-size:12px;color:oklch(from #2563eb max(l, var(--text-min-l)) c h);font-weight:600;text-decoration:none;margin-left:8px">→ {{ t('leadDetail.onboarding.partnerRegistryLink') }}</a>
        </ng-container>
        <!-- Closed lost: red banner mode -->
        <ng-container *ngIf="stages.isLost(lead.stage)">
          <span style="font-size:16px"><i class="ei ei-ban"></i></span>
          <span style="color:oklch(from #dc2626 max(l, var(--text-min-l)) c h);font-weight:700;font-size:14px">{{ stageLabel(lead.stage) }}</span>
          <span *ngIf="lead.lost_reason" style="font-size:12px;color:oklch(from #991b1b max(l, var(--text-min-l)) c h)">· {{lead.lost_reason | tenantLabel:'lostReasons'}}</span>
          <span style="flex:1"></span>
          <button *ngIf="canEdit" class="btn btn-g btn-sm" style="color:oklch(from #15803d max(l, var(--text-min-l)) c h)" (click)="quickChangeStage(entryStageKey)">↩ {{ t('leadDetail.stage.backToNew') }}</button>
        </ng-container>
        <!-- Normal stepper mode -->
        <ng-container *ngIf="!stages.isLost(lead.stage) && lead.stage!=='onboarded' && lead.stage!=='onboarding'">
          <button class="stage-arrow-btn" [disabled]="!prevStage()" (click)="canEdit ? quickChangeStage(prevStage()!) : explainNoPermission()" [title]="t('leadDetail.stage.previous')" [attr.aria-label]="t('leadDetail.stage.previous')">‹</button>
          <div class="stepper-track" style="flex:1;display:flex;align-items:flex-start;padding-top:2px">
            <ng-container *ngFor="let s of orderedStageOptions; let last=last">
              <div class="stepper-step" style="flex:1;display:flex;flex-direction:column;align-items:center;gap:4px">
                <div class="stepper-slot"><div class="stepper-dot" [ngStyle]="stepperDotStyle(s.key)"
                     (click)="isStageAllowed(s.key) && canEdit && quickChangeStage(s.key)"
                     [style.cursor]="canEdit && isStageAllowed(s.key) ? 'pointer' : 'default'"
                     [title]="s.label"></div></div>
                <div class="stepper-label" [ngStyle]="stepperLabelStyle(s.key)">{{s.label}}</div>
              </div>
              <div *ngIf="!last" class="stepper-gap" style="flex:0 0 8px;height:2px;margin-top:8px;border-radius:1px"
                   [style.background]="isStageCompleted(s.key) ? '#22c55e' : 'var(--gray-300)'"></div>
            </ng-container>
          </div>
          <button class="stage-arrow-btn" [disabled]="!nextStage()" (click)="canEdit ? quickChangeStage(nextStage()!) : explainNoPermission()" [title]="t('leadDetail.stage.next')" [attr.aria-label]="t('leadDetail.stage.next')">›</button>
          <!-- Awaryjne wyjście w przegraną istnieje tylko, gdy tenant ma taki etap -->
          <button *ngIf="canEdit && !stages.isWon(lead.stage) && stages.lostKey() as lostKey" class="stage-arrow-btn" style="color:oklch(from #dc2626 max(l, var(--text-min-l)) c h);border-color:color-mix(in srgb, #fecaca var(--tint-mix), var(--surface))" (click)="quickChangeStage(lostKey)" [title]="stageLabel(lostKey)" [attr.aria-label]="stageLabel(lostKey)"><i class="ei ei-ban"></i></button>
        </ng-container>
      </div>

      <div class="tabs one-line" style="padding:0 16px;margin-bottom:0;background:var(--surface);flex-shrink:0">
        <button class="tab-btn" [class.active]="midTab==='all'" (click)="midTab='all'">
          {{ t('activity.tabs.all') }}
          <wt-activity-count-badge [activities]="lead.activities||[]"></wt-activity-count-badge>
        </button>
        <button class="tab-btn" [class.active]="midTab==='attachments'" (click)="midTab='attachments'">{{ 'attachments.title' | transloco }}</button>
        <button class="tab-btn" [class.active]="midTab==='tasks'" (click)="midTab='tasks'">{{ t('activity.tabs.tasks') }}</button>
        <button class="tab-btn" [class.active]="midTab==='notes'" (click)="midTab='notes'">{{ t('activity.tabs.notes') }}</button>
        <button class="tab-btn" [class.active]="midTab==='emails'" (click)="midTab='emails'; refreshEmailActivities()">
          {{ t('activity.tabs.emails') }}
          <span *ngIf="emailActivityCount>0" class="email-badge" style="margin-left:4px">{{emailActivityCount}}</span>
        </button>
        <button class="tab-btn" [class.active]="midTab==='whatsapp'" (click)="openWhatsappTab()">WhatsApp</button>
        <button class="tab-btn" *ngIf="hasPbxFeature" [class.active]="midTab==='sms'" (click)="openSmsTab()">SMS</button>
        <button class="tab-btn" [class.active]="midTab==='calls'" (click)="midTab='calls'">{{ t('activity.tabs.calls') }}</button>
        <button class="tab-btn" [class.active]="midTab==='meetings'" (click)="midTab='meetings'">{{ t('activity.tabs.meetings') }}</button>
      </div>

      <!-- Aktywności tabs (all/tasks/notes/calls/meetings) -->
      <div *ngIf="midTab==='attachments'" style="flex:1;overflow-y:auto;min-height:0">
        <wt-entity-attachments sourceType="lead" [sourceId]="lead.id" [aggregate]="true" (sourceOpened)="openAttachmentSource($event)"></wt-entity-attachments>
      </div>
      <div *ngIf="midTab!=='attachments' && midTab!=='emails' && midTab!=='whatsapp' && midTab!=='sms'" style="flex:1;overflow-y:auto;padding:16px;display:flex;flex-direction:column;gap:0">
        <div style="display:flex;justify-content:flex-end;margin-bottom:12px">
          <button class="btn btn-p btn-sm" *ngIf="canEdit" (click)="openNewActivityForm()">+ {{ t('activity.add') }}</button>
        </div>

        <wt-linked-project-tasks *ngIf="midTab==='tasks' || midTab==='all'"
                                 sourceType="lead" [sourceId]="lead.id" [sourceName]="lead.company"></wt-linked-project-tasks>

        <!-- Nowa aktywność form -->
        <div *ngIf="showNewActivity" class="lead-form-box" style="margin-bottom:12px">
          <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.5px;color:var(--orange-text);display:flex;align-items:center;gap:4px">
            <wt-act-type-icon [type]="actForm.type"></wt-act-type-icon> {{actTypeName(actForm.type)}}
          </div>
          <!-- Edytowalny tytuł tylko dla Spotkania i Maila (Mail ma osobny formularz w zakładce „Maile") -->
          <input *ngIf="actForm.type==='meeting'" [(ngModel)]="actForm.title" [placeholder]="t('meetings.titleRequiredPlaceholder')" class="act-input"
                 [class.fi-err]="actSubmitted && !actForm.title?.trim()">
          @if (actSubmitted && !actForm.title?.trim()) { <span class="ferr">{{ t('fieldErrors.title') }}</span> }
          <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(140px, 1fr));gap:8px;align-items:start">
            <label style="font-size:12px;color:var(--gray-500);font-weight:600;display:flex;flex-direction:column;gap:4px">{{ t('activity.form.dueDate') }}
              <div style="position:relative">
                <div *ngIf="actDueDateOpen" style="position:fixed;inset:0;z-index:99" (click)="actDueDateOpen=false"></div>
                <button type="button" class="act-input"
                        style="display:flex;align-items:center;gap:4px;width:100%;text-align:left;cursor:pointer;background:var(--surface)"
                        (click)="actDueDateOpen=!actDueDateOpen">
                  <span style="flex:1;font-size:12px" [style.color]="actDueDatePreset ? 'var(--ink-strong)' : 'var(--gray-400)'">
                    {{actDueDateSelectedLabel || t('activity.dueDate.none')}}
                  </span>
                  <span style="font-size:10px;color:var(--gray-400)">{{actDueDateOpen ? '▲' : '▾'}}</span>
                </button>
                <div *ngIf="actDueDateOpen"
                     style="position:absolute;top:calc(100% + 4px);left:0;min-width:200px;background:var(--surface);border:1px solid var(--gray-200);border-radius:12px;box-shadow:var(--shadow);z-index:100;overflow:hidden">
                  <div *ngFor="let p of computedDueDatePresets"
                       style="padding:8px 12px;font-size:12px;cursor:pointer;border-bottom:1px solid var(--gray-100);white-space:nowrap"
                       [style.background]="actDueDatePreset===p.value ? 'color-mix(in srgb, #E6F4EA var(--tint-mix), var(--surface))' : 'var(--surface)'"
                       [style.color]="actDueDatePreset===p.value ? 'var(--orange-text)' : 'var(--gray-700)'"
                       [style.fontWeight]="actDueDatePreset===p.value ? '600' : '400'"
                       (mousedown)="selectDueDatePreset(p.value)">{{p.label}}</div>
                  <div style="padding:8px 12px;font-size:12px;cursor:pointer;white-space:nowrap"
                       [style.background]="actDueDatePreset==='custom' ? 'color-mix(in srgb, #E6F4EA var(--tint-mix), var(--surface))' : 'var(--surface)'"
                       [style.color]="actDueDatePreset==='custom' ? 'var(--orange-text)' : 'var(--gray-700)'"
                       [style.fontWeight]="actDueDatePreset==='custom' ? '600' : '400'"
                       (mousedown)="selectDueDatePreset('custom')"><i class="ei ei-calendar"></i> {{ t('activity.customDate') }}</div>
                </div>
              </div>
              <div *ngIf="actDueDatePreset && actDueDatePreset!=='custom' && actForm.type!=='task'" style="display:flex;align-items:center;gap:4px;margin-top:2px">
                <input type="time" [(ngModel)]="actDueDateHour" (change)="setActDueDateHour(actDueDateHour)" class="act-input" style="width:96px;font-size:12px">
                <button type="button" class="act-ctrl-btn del" (click)="clearDueDate()"><i class="ei ei-trash"></i></button>
              </div>
              <input *ngIf="actDueDatePreset==='custom'" type="datetime-local" [(ngModel)]="actForm.activity_at" class="act-input" style="font-size:12px;margin-top:2px">
            </label>
            <label style="font-size:12px;color:var(--gray-500);font-weight:600;display:flex;flex-direction:column;gap:4px">{{ t('activity.form.reminder') }}
              <select [(ngModel)]="actReminderType" class="act-input" style="font-size:12px">
                <option *ngFor="let r of reminderOptions" [value]="r.value">{{ t(r.labelKey) }}</option>
              </select>
              <input *ngIf="actReminderType==='custom'" type="datetime-local" [(ngModel)]="actReminderAt" class="act-input" style="font-size:12px;margin-top:2px">
            </label>
            <label style="font-size:12px;color:var(--gray-500);font-weight:600;display:flex;flex-direction:column;gap:4px">{{ t('activity.form.owner') }}
              <select [(ngModel)]="actForm.assigned_to" class="act-input" style="font-size:12px">
                <option value="">{{ t('activity.form.noOwner') }}</option>
                <option *ngFor="let u of crmUsers" [value]="u.id">{{u.display_name}}</option>
              </select>
            </label>
            <label *ngIf="actForm.type==='task'" style="font-size:12px;color:var(--gray-500);font-weight:600;display:flex;flex-direction:column;gap:4px">{{ t('activity.form.priority') }}
              <select [(ngModel)]="actForm.priority" class="act-input" style="font-size:12px">
                <option value="">{{ t('activity.form.none') }}</option>
                <option value="asap">{{ t('labels.priorities.asap') }}</option>
                <option value="important">{{ t('labels.priorities.important') }}</option>
                <option value="medium">{{ t('labels.priorities.medium') }}</option>
                <option value="low">{{ t('labels.priorities.low') }}</option>
              </select>
            </label>
          </div>
          <ng-container *ngIf="actForm.type==='meeting'">
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
              <label style="font-size:12px;color:var(--gray-500);display:flex;flex-direction:column;gap:4px;font-weight:600">{{ t('meetings.durationMin') }}<input type="number" min="0" [(ngModel)]="actForm.duration_min" placeholder="60" class="act-input" style="font-size:12px"></label>
              <label style="font-size:12px;color:var(--gray-500);display:flex;flex-direction:column;gap:4px;font-weight:600">{{ t('meetings.location') }}<input [(ngModel)]="actForm.meeting_location" [placeholder]="t('meetings.locationPlaceholder')" class="act-input" style="font-size:12px"></label>
            </div>
            <label style="font-size:12px;color:var(--gray-500);display:flex;flex-direction:column;gap:4px;font-weight:600">
              {{ t('meetings.participants') }}
              <div class="participant-input-wrap">
                <div class="participant-chips">
                  <span *ngFor="let e of actForm.participantList; let i=index" class="participant-chip">{{e}}<button (click)="removeParticipant(actForm,i)" type="button" [attr.aria-label]="'actions.remove' | transloco">✕</button></span>
                  <input class="participant-input" [(ngModel)]="participantQuery" (ngModelChange)="filterSuggestions()" (keydown.enter)="addParticipantFromInput(actForm)" (keydown.Tab)="addParticipantFromInput(actForm)" [placeholder]="t('meetings.participantPlaceholder')" autocomplete="off">
                </div>
                <div class="suggestions-dropdown" *ngIf="filteredSuggestions.length && participantQuery">
                  <div *ngFor="let s of filteredSuggestions" class="suggestion-item" (mousedown)="pickSuggestion(actForm,s)"><span style="font-weight:600">{{s.name}}</span><span style="color:var(--gray-400);margin-left:6px;font-size:12px">{{s.email}}</span></div>
                </div>
              </div>
            </label>
          </ng-container>
          <quill-editor [(ngModel)]="actForm.body" [modules]="quillModules" [placeholder]="t('activity.form.bodyPlaceholder')" style="display:block" theme="snow"></quill-editor>
          <wt-pending-attachments *ngIf="actForm.type==='task' || actForm.type==='note'" [(files)]="pendingActivityFiles"></wt-pending-attachments>
          <div style="display:flex;gap:8px;justify-content:flex-end">
            @if (actSubmitted) { <wt-form-error-summary [count]="actForm.title?.trim() ? 0 : 1" /> }
            <button class="btn btn-g btn-sm" (click)="showNewActivity=false; pendingActivityFiles=[]">{{ 'actions.cancel' | transloco }}</button>
            <button class="btn btn-p btn-sm" (click)="addActivity()" [disabled]="savingActivity">{{savingActivity?'…':('actions.save' | transloco)}}</button>
          </div>
        </div>

        <!-- Activity cards -->
        <div *ngFor="let a of filteredActivities; trackBy: trackActivity" class="act-card" [attr.id]="'crm-activity-' + a.id"
             [class.act-card-closed]="a.status==='closed'"
             [class.act-card-overdue]="a.status!=='closed' && a.activity_at && isActOverdue(a.activity_at)"
             [class.act-card-today]="a.status!=='closed' && a.activity_at && isActToday(a.activity_at)"
             [class.act-card-editable]="canEdit && inlineEditActId !== a.id"
             (click)="canEdit && inlineEditActId !== a.id && startInlineEdit(a)" wtActivate>
          <!-- View mode -->
          <ng-container *ngIf="inlineEditActId !== a.id">
            <div style="display:flex;align-items:center;gap:8px;margin-bottom:4px">
              <span style="font-size:16px;display:inline-flex"><wt-act-type-icon [type]="a.type"></wt-act-type-icon></span>
              <span class="act-type-name">{{actTypeName(a.type)}}</span>
              <span class="act-status-badge act-status-{{a.status||'new'}}">{{actStatusLabel(a.status||'new')}}</span>
              <span *ngIf="a.type==='task' && a.priority" class="priority-badge priority-{{a.priority}}">{{priorityLabel(a.priority)}}</span>
              <span *ngIf="a.activity_at" style="font-size:10px;color:var(--gray-400);margin-left:auto;white-space:nowrap">{{a.activity_at|date:'d MMM y, HH:mm'}}</span>
              <span *ngIf="!a.activity_at && a.created_at" style="font-size:10px;color:var(--gray-400);margin-left:auto;white-space:nowrap">{{ t('activity.card.createdAt', { date: (a.created_at|date:'d MMM y, HH:mm') }) }}</span>
              <wt-add-to-calendar *ngIf="a.activity_at && a.type !== 'email' && a.type !== 'marketing_email' && a.type !== 'note'"
                                  [entry]="calendarEntryOf(a)" (click)="$event.stopPropagation()"></wt-add-to-calendar>
            </div>
            <div style="font-size:12px;font-weight:600;color:var(--gray-800);margin-bottom:2px">{{a.title}}</div>
            <div class="act-meta" style="margin-bottom:4px">
              <span *ngIf="a.assigned_to_name"><i class="ei ei-user"></i> {{a.assigned_to_name}}</span>
              <span *ngIf="!a.assigned_to_name && a.created_by_name">{{a.created_by_name}}</span>
            </div>
            <div *ngIf="a.body" class="act-card-body">
              <div [class.act-body-clamp]="!isActExpanded(a.id)" [innerHTML]="softenNbsp(a.body)"></div>
              <button *ngIf="a.body.length > 200" class="act-expand-btn" (click)="$event.stopPropagation(); toggleActExpand(a.id)">
                <svg class="ic" viewBox="0 0 24 24" [style.transform]="isActExpanded(a.id) ? 'rotate(180deg)' : null"><path d="m6 9 6 6 6-6"/></svg>
                {{isActExpanded(a.id) ? t('activity.card.collapse') : t('activity.card.expand')}}
              </button>
            </div>
            <wt-entity-attachments *ngIf="a.type==='task' || a.type==='note'" sourceType="lead-activity" [sourceId]="a.id" [compact]="true" [attachmentCount]="a.attachment_count ?? null" [canUpload]="canEdit" (fileCountChange)="a.attachment_count = $event"></wt-entity-attachments>
            <div *ngIf="canEdit && a.type==='task'" class="task-actions-row" (click)="$event.stopPropagation()">
              <button *ngIf="a.status!=='closed'" class="btn btn-g btn-sm" (click)="closeActivity(a)" [disabled]="savingActivity">✓ {{ t('activity.card.closeTask') }}</button>
              <button *ngIf="a.status==='closed'" class="btn btn-g btn-sm" (click)="reopenActivity(a)" [disabled]="savingActivity">↩{{ t('activity.card.reopen') }}</button>
            </div>
            <div class="act-card-controls">
              <button *ngIf="canEdit" class="act-ctrl-btn del" (click)="$event.stopPropagation(); deleteActivity(a)" [title]="t('activity.card.delete')" [attr.aria-label]="t('activity.card.delete')"><i class="ei ei-trash"></i></button>
            </div>
          </ng-container>
          <!-- Inline edit mode -->
          <ng-container *ngIf="inlineEditActId === a.id">
            <div style="display:flex;flex-direction:column;gap:8px" (click)="$event.stopPropagation()">
              <input *ngIf="a.type==='meeting'" [(ngModel)]="inlineEditForm.title" [placeholder]="t('meetings.titlePlaceholder')" class="act-input" style="font-size:12px;font-weight:600">
              <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(140px, 1fr));gap:8px">
                <label style="font-size:12px;color:var(--gray-500);display:flex;flex-direction:column;gap:4px;font-weight:600">
                  {{ t('activity.form.dateTime') }}
                  <input type="datetime-local" [(ngModel)]="inlineEditForm.activity_at" class="act-input" style="font-size:12px">
                </label>
                <label *ngIf="a.type!=='note'" style="font-size:12px;color:var(--gray-500);display:flex;flex-direction:column;gap:4px;font-weight:600">
                  {{ t('activity.form.reminder') }}
                  <select [(ngModel)]="inlineEditForm.reminder_type" class="act-input" style="font-size:12px">
                    <option *ngFor="let r of reminderOptions" [value]="r.value">{{ t(r.labelKey) }}</option>
                  </select>
                </label>
                <label style="font-size:12px;color:var(--gray-500);display:flex;flex-direction:column;gap:4px;font-weight:600">
                  {{ t('activity.form.owner') }}
                  <select [(ngModel)]="inlineEditForm.assigned_to" class="act-input" style="font-size:12px">
                    <option value="">{{ t('activity.form.none') }}</option>
                    <option *ngFor="let u of crmUsers" [value]="u.id">{{u.display_name}}</option>
                  </select>
                </label>
              </div>
              <quill-editor [(ngModel)]="inlineEditForm.body" [modules]="quillModules" [placeholder]="t('activity.form.bodyShortPlaceholder')" style="display:block" theme="snow"></quill-editor>
              <wt-entity-attachments *ngIf="a.type==='task' || a.type==='note'" sourceType="lead-activity" [sourceId]="a.id" [compact]="true" [attachmentCount]="a.attachment_count ?? null" [canUpload]="canEdit" (fileCountChange)="a.attachment_count = $event"></wt-entity-attachments>
              <div style="display:flex;gap:8px;justify-content:flex-end">
                <button class="btn btn-g btn-sm" (click)="cancelInlineEdit()">{{ 'actions.cancel' | transloco }}</button>
                <button class="btn btn-p btn-sm" (click)="saveInlineEdit(a)" [disabled]="savingActivity">{{savingActivity?'…':('actions.save' | transloco)}}</button>
              </div>
            </div>
          </ng-container>
        </div>
        <div *ngIf="!filteredActivities.length" class="empty-act">{{ t('activity.empty') }}</div>
      </div>

      <!-- Emaile tab -->
      <div *ngIf="midTab==='emails'" style="flex:1;overflow-y:auto;padding:16px;display:flex;flex-direction:column;gap:0">
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-bottom:12px">
          <ng-container *ngIf="settings.settings().crm_training_mode">
            <button class="btn btn-g btn-sm" (click)="debugProcessEmail()" [disabled]="debugProcessing" [title]="t('email.checkNewTooltip')">@if (debugProcessing) { … } @else { <i class="ei ei-refresh"></i> } {{ t('email.checkNew') }}</button>
          </ng-container>
          <button class="btn btn-p btn-sm" *ngIf="canEdit && !showEmailCompose" [disabled]="connectingEmail" (click)="openEmailCompose()">@if (connectingEmail) { {{ t('email.connecting') }} } @else { {{ t('email.new') }} }</button>
        </div>

        <!-- INLINE COMPOSE -->
        <div *ngIf="showEmailCompose" class="lead-form-box" style="margin-bottom:16px">
          <div style="display:flex;align-items:center;justify-content:space-between">
            <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.5px;color:var(--orange-text);display:flex;align-items:center;gap:4px"><i class="ei ei-mail"></i> {{ t('email.new') }}</div>
            <button class="close-btn" style="font-size:14px" [disabled]="sendingEmail" (click)="showEmailCompose=false" [attr.aria-label]="'actions.close' | transloco">✕</button>
          </div>
          <!-- Provider row — always visible when compose is open. Every user connects
               their OWN mailbox (triggered from "Nowy email"); this shows which
               account is currently connected, or that the tenant hasn't chosen a
               provider yet. -->
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <ng-container *ngIf="!settings.settings().crm_training_mode">
            <div style="display:flex;gap:8px;flex-wrap:wrap;flex:1;min-width:0;align-items:stretch">
              <div *ngIf="emailConnected"
                   [style.border]="'1.5px solid ' + emailProviderColor"
                   [style.background]="emailProviderBg"
                   style="display:inline-flex;align-items:center;gap:8px;max-width:100%;box-sizing:border-box;font-size:12px;color:var(--gray-700);border-radius:8px;overflow:hidden;padding-right:8px">
                <span style="min-width:0;padding:4px 0 4px 10px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"
                      [title]="emailAddress">{{ t('email.from') }} <strong>{{emailAddress}}</strong> · {{emailProviderLabel}}</span>
                <button type="button" (click)="disconnectEmail()" style="background:none;border:none;cursor:pointer;color:var(--gray-500);font-size:10px;text-decoration:underline;flex-shrink:0;padding:0">{{ t('email.disconnect') }}</button>
              </div>
              <div *ngIf="!emailProviderKey" class="lead-note lead-note-warn"><i class="ei ei-warn"></i> {{ t('email.notConfigured') }}</div>
            </div>
            </ng-container>
            <div *ngIf="settings.settings().crm_training_mode" class="lead-note lead-note-warn"><i class="ei ei-graduation"></i> {{ t('email.trainingMode') }}</div>
          </div>
          <!-- Email form — shown when connected or training mode -->
          <ng-container *ngIf="emailConnected || settings.settings().crm_training_mode">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <select *ngIf="emailTemplates.length>0" (change)="applyEmailTemplate(emailTemplates[$any($event.target).selectedIndex-1])"
                      class="act-sel" style="flex-shrink:0">
                <option value="">{{ t('email.noTemplate') }}</option>
                <option *ngFor="let t of emailTemplates" [value]="t.id">{{t.name}}</option>
              </select>
            </div>
            <label style="font-size:12px;font-weight:600;display:flex;flex-direction:column;gap:4px">{{ t('email.fields.to') }}
              <div class="participant-chips" [class.fi-err]="emailSubmitted && !emailForm.recipientList?.length">
                <span *ngFor="let r of emailForm.recipientList; let i=index" class="participant-chip">{{r}}<button (click)="emailForm.recipientList.splice(i,1)" type="button" [attr.aria-label]="'actions.remove' | transloco">✕</button></span>
                <input #recipientQueryEl class="participant-input" [(ngModel)]="recipientQuery" (input)="onRecipientInput()" (keydown.enter)="recipientQuery = recipientQueryEl.value; addRecipient(); recipientQueryEl.value = recipientQuery" (keydown.Tab)="recipientQuery = recipientQueryEl.value; addRecipient(); recipientQueryEl.value = recipientQuery" (blur)="recipientQuery = recipientQueryEl.value; addRecipient(); recipientQueryEl.value = recipientQuery; showRecipientSug=false" [placeholder]="t('email.placeholders.recipient')" autocomplete="off">
                <div *ngIf="showRecipientSug" class="suggest-dropdown">
                  <div *ngFor="let s of recipientSuggestions" class="suggest-item" (mousedown)="pickRecipientSug(s)"><span style="font-weight:600">{{s.name||s.email}}</span><span style="color:var(--gray-400);font-size:10px;margin-left:4px">{{s.name ? s.email : ''}}</span></div>
                </div>
              </div>
              @if (emailSubmitted && !emailForm.recipientList?.length) { <span class="ferr">{{ t('fieldErrors.recipients') }}</span> }
            </label>
            <label style="font-size:12px;font-weight:600;display:flex;flex-direction:column;gap:4px">{{ t('email.fields.cc') }}
              <div class="participant-chips">
                <span *ngFor="let r of emailForm.ccList; let i=index" class="participant-chip">{{r}}<button (click)="emailForm.ccList.splice(i,1)" type="button" [attr.aria-label]="'actions.remove' | transloco">✕</button></span>
                <input #ccQueryEl class="participant-input" [(ngModel)]="ccQuery" (input)="onCcInput()" (keydown.enter)="ccQuery = ccQueryEl.value; addCc(); ccQueryEl.value = ccQuery" (keydown.Tab)="ccQuery = ccQueryEl.value; addCc(); ccQueryEl.value = ccQuery" (blur)="ccQuery = ccQueryEl.value; addCc(); ccQueryEl.value = ccQuery; showCcSug=false" [placeholder]="t('email.placeholders.cc')" autocomplete="crm-cc">
                <div *ngIf="showCcSug" class="suggest-dropdown">
                  <div *ngFor="let s of ccSuggestions" class="suggest-item" (mousedown)="pickCcSug(s)"><span style="font-weight:600">{{s.name||s.email}}</span><span style="color:var(--gray-400);font-size:10px;margin-left:4px">{{s.name ? s.email : ''}}</span></div>
                </div>
              </div>
            </label>
            <label style="font-size:12px;font-weight:600;display:flex;flex-direction:column;gap:4px">{{ t('email.fields.subject') }}
              <input class="act-input" [(ngModel)]="emailForm.subject" [placeholder]="t('email.placeholders.subject')" [class.fi-err]="emailSubmitted && !emailForm.subject?.trim()">
              @if (emailSubmitted && !emailForm.subject?.trim()) { <span class="ferr">{{ t('fieldErrors.subject') }}</span> }
            </label>
            <quill-editor [(ngModel)]="emailForm.body" [modules]="quillModules" [placeholder]="t('email.placeholders.body')" style="display:block" theme="snow"></quill-editor>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <input #attFileA type="file" multiple hidden (change)="onAttachmentChange($event); attFileA.value=''"><button type="button" class="btn btn-g btn-sm" (click)="attFileA.click()">{{ t('email.addAttachment') }}</button>
              <button *ngIf="emailProviderKey==='gmail' && emailConnected && !driveNeedsReauth" class="btn btn-g btn-sm" style="flex-shrink:0" (click)="openDrivePicker()" [disabled]="drivePickerLoading">@if (drivePickerLoading) { {{ ('states.loading' | transloco) }} } @else { <i class="ei ei-folder"></i> {{ t('email.fromGoogleDrive') }} }</button>
            </div>
            <div *ngIf="driveNeedsReauth" class="lead-note lead-note-warn">
              <i class="ei ei-warn"></i> {{ t('email.driveReauthRequired') }}
            </div>
            <div *ngIf="emailAttachments.length>0" style="display:flex;flex-wrap:wrap;gap:4px">
              <span *ngFor="let f of emailAttachments; let i=index" class="file-chip"><i class="ei ei-paperclip"></i> {{f.name}}<button (click)="removeAttachment(i)" [attr.aria-label]="'actions.remove' | transloco">✕</button></span>
            </div>
            <div *ngIf="emailError" class="lead-note lead-note-err"><i class="ei ei-warn"></i> {{emailError}}</div>
            <div style="display:flex;gap:8px;justify-content:flex-end">
              @if (emailSubmitted) { <wt-form-error-summary [count]="emailErrorCount()" /> }
              <button class="btn btn-g" [disabled]="sendingEmail" (click)="showEmailCompose=false">{{ 'actions.cancel' | transloco }}</button>
              <button class="btn btn-p" (click)="sendEmail()" [disabled]="sendingEmail">@if (sendingEmail) { {{ t('email.sending') }} } @else { <i class="ei ei-send"></i> {{ t('email.sendAction') }} }</button>
            </div>
          </ng-container>
        </div>

        <div *ngIf="emailActivities.length===0" class="empty-act">{{ emailStatus?.configured===false ? t('email.notConfigured') : t('email.empty') }}</div>

        <!-- Email cards — expand/collapse inline -->
        <div *ngFor="let a of emailActivities; trackBy: trackEmailActivity" class="conv-card" style="margin-bottom:12px"
             [style.border-left]="expandedEmailId===a.id ? '3px solid #3b82f6' : hasUnreadInActivity(a) ? '3px solid #ef4444' : '3px solid #dbeafe'">
          <div style="display:flex;align-items:center;gap:8px;padding:12px 16px;cursor:pointer;user-select:none"
               [style.background]="expandedEmailId===a.id ? 'color-mix(in srgb, #eff6ff var(--tint-mix), var(--surface))' : hasUnreadInActivity(a) ? 'var(--gray-50)' : 'var(--surface)'"
               (click)="toggleEmailExpand(a)">
            <span style="font-size:16px;flex-shrink:0"><i class="ei ei-mail"></i></span>
            <div style="flex:1;min-width:0">
              <div style="display:flex;align-items:center;gap:8px">
                <strong style="font-size:12px;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{{a.title}}</strong>
                <span *ngIf="hasUnreadInActivity(a)" style="width:8px;height:8px;border-radius:50%;background:#ef4444;flex-shrink:0"></span>
              </div>
              <div style="font-size:10px;color:var(--gray-400);margin-top:1px">
                <span *ngIf="a.activity_at">{{a.activity_at|date:'d MMM y, HH:mm'}}</span>
                <span *ngIf="a.created_by_name"> · {{a.created_by_name}}</span>
              </div>
            </div>
            <span style="font-size:12px;color:var(--gray-400);flex-shrink:0">{{expandedEmailId===a.id ? '▲' : '▾'}}</span>
          </div>
          <div *ngIf="expandedEmailId===a.id" style="border-top:1px solid var(--gray-100);padding:12px 16px;display:flex;flex-direction:column;gap:8px">
            <ng-container *ngIf="a.gmail_thread_id && !settings.settings().crm_training_mode; else singleBody">
              <div *ngIf="loadingThread" style="font-size:12px;color:var(--gray-400);padding:4px 0">{{ t('email.thread.loading') }}</div>
              <div *ngIf="!loadingThread && threadUnavailableReason" class="lead-note lead-note-warn" style="font-size:12px">{{threadUnavailableReason}}</div>
              <div *ngFor="let m of threadMessages"
                   [style.background]="m.created_by ? 'var(--surface)' : 'color-mix(in srgb, #fffbeb var(--tint-mix), var(--surface))'"
                   [style.border]="m.created_by ? '1px solid #e5e7eb' : '1px solid #fbbf24'"
                   style="border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:4px">
                <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;color:var(--gray-500)">
                  <span style="display:flex;align-items:center;gap:4px">
                    <span style="font-size:10px;color:var(--gray-400)">{{m.created_by ? t('email.to') : t('email.from')}}</span>
                    <span style="font-weight:600">{{m.created_by ? firstAddressDisplay(m.to) : firstAddressDisplay(m.from)}}</span>
                    <span *ngIf="m.created_by && extraAddressCount(m.to) > 0" style="font-size:10px;color:var(--gray-400)">+{{extraAddressCount(m.to)}}</span>
                  </span>
                  <span>{{m.date | date:'d MMM y, HH:mm'}}</span>
                </div>
                <div *ngIf="m.cleanBody || m.snippet" style="font-size:12px;line-height:1.6;color:var(--gray-700);background:var(--gray-50);border-radius:8px;padding:8px 12px;max-height:200px;overflow-y:auto" [innerHTML]="m.cleanBody || m.snippet"></div>
                <ng-container *ngIf="m.quotedBody">
                  <button (click)="m._showQuote = !m._showQuote" style="font-size:12px;color:var(--gray-500);background:none;border:none;cursor:pointer;padding:2px 0;text-align:left">
                    {{m._showQuote ? '▲ ' + t('email.hideQuoted') : '▾ ' + t('email.showQuoted')}}
                  </button>
                  <div *ngIf="m._showQuote" style="font-size:12px;line-height:1.6;color:var(--gray-500);border-left:3px solid var(--gray-300);padding:8px;margin-top:2px;max-height:200px;overflow-y:auto" [innerHTML]="m.quotedBody"></div>
                </ng-container>
              </div>
            </ng-container>
            <ng-template #singleBody>
              <div *ngIf="a.safeBody" style="font-size:12px;line-height:1.6;color:var(--gray-700);background:var(--gray-50);border-radius:8px;padding:12px;max-height:400px;overflow-y:auto" [innerHTML]="a.safeBody"></div>
            </ng-template>
            <!-- Inline reply form -->
            <div *ngIf="showReplyInline" style="border-radius:12px;padding:16px;background:color-mix(in srgb, #f8faff var(--tint-mix), var(--surface));display:flex;flex-direction:column;gap:8px">
              <!-- Compact header -->
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
                <div style="font-size:12px;color:var(--gray-700);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                  ↩ <strong>{{ t('email.reply.replyingTo') }}</strong> {{inlineReplyForm.recipientList[0] || '—'}}
                  <span style="color:var(--gray-400)"> · </span>{{inlineReplyForm.subject}}
                </div>
                <button class="btn btn-g btn-sm" (click)="showReplyDetails=!showReplyDetails"
                        style="flex-shrink:0">
                  {{showReplyDetails ? '▲ ' + t('email.reply.hideDetails') : '▾ ' + t('email.reply.showDetails')}}
                </button>
              </div>
              <!-- Collapsible fields -->
              <ng-container *ngIf="showReplyDetails">
                <label style="font-size:12px;font-weight:600;display:flex;flex-direction:column;gap:4px">{{ t('email.fields.to') }}
                  <div class="participant-chips" [class.fi-err]="inlineReplySubmitted && !inlineReplyForm.recipientList?.length">
                    <span *ngFor="let r of inlineReplyForm.recipientList; let i=index" class="participant-chip">{{r}}<button (click)="inlineReplyForm.recipientList.splice(i,1)" type="button" [attr.aria-label]="'actions.remove' | transloco">✕</button></span>
                    <input #inlineReplyRecipientQueryEl class="participant-input" [(ngModel)]="inlineReplyRecipientQuery" (keydown.enter)="inlineReplyRecipientQuery = inlineReplyRecipientQueryEl.value; addInlineReplyRecipient(); inlineReplyRecipientQueryEl.value = inlineReplyRecipientQuery" (keydown.Tab)="inlineReplyRecipientQuery = inlineReplyRecipientQueryEl.value; addInlineReplyRecipient(); inlineReplyRecipientQueryEl.value = inlineReplyRecipientQuery" (blur)="inlineReplyRecipientQuery = inlineReplyRecipientQueryEl.value; addInlineReplyRecipient(); inlineReplyRecipientQueryEl.value = inlineReplyRecipientQuery" [placeholder]="t('email.placeholders.recipient')" autocomplete="off">
                  </div>
                  @if (inlineReplySubmitted && !inlineReplyForm.recipientList?.length) { <span class="ferr">{{ t('fieldErrors.recipients') }}</span> }
                </label>
                <label style="font-size:12px;font-weight:600;display:flex;flex-direction:column;gap:4px">{{ t('email.fields.cc') }}
                  <div class="participant-chips">
                    <span *ngFor="let r of inlineReplyForm.ccList; let i=index" class="participant-chip">{{r}}<button (click)="inlineReplyForm.ccList.splice(i,1)" type="button" [attr.aria-label]="'actions.remove' | transloco">✕</button></span>
                    <input #inlineReplyCcQueryEl class="participant-input" [(ngModel)]="inlineReplyCcQuery" (keydown.enter)="inlineReplyCcQuery = inlineReplyCcQueryEl.value; addInlineReplyCc(); inlineReplyCcQueryEl.value = inlineReplyCcQuery" (keydown.Tab)="inlineReplyCcQuery = inlineReplyCcQueryEl.value; addInlineReplyCc(); inlineReplyCcQueryEl.value = inlineReplyCcQuery" (blur)="inlineReplyCcQuery = inlineReplyCcQueryEl.value; addInlineReplyCc(); inlineReplyCcQueryEl.value = inlineReplyCcQuery" [placeholder]="t('email.placeholders.cc')" autocomplete="crm-cc">
                  </div>
                </label>
                <label style="font-size:12px;font-weight:600;display:flex;flex-direction:column;gap:4px">{{ t('email.fields.subject') }}
                  <input class="act-input" [(ngModel)]="inlineReplyForm.subject" [class.fi-err]="inlineReplySubmitted && !inlineReplyForm.subject?.trim()">
                  @if (inlineReplySubmitted && !inlineReplyForm.subject?.trim()) { <span class="ferr">{{ t('fieldErrors.subject') }}</span> }
                </label>
              </ng-container>
              <quill-editor [(ngModel)]="inlineReplyForm.body" [modules]="quillModules" [placeholder]="t('email.placeholders.replyBody')" style="display:block" theme="snow"
                            [class.fi-err]="inlineReplySubmitted && !inlineReplyForm.body?.trim()"></quill-editor>
              @if (inlineReplySubmitted && !inlineReplyForm.body?.trim()) { <span class="ferr">{{ t('fieldErrors.message') }}</span> }
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                <input #attFileB type="file" multiple hidden (change)="onInlineReplyAttachmentChange($event); attFileB.value=''"><button type="button" class="btn btn-g btn-sm" (click)="attFileB.click()">{{ t('email.addAttachment') }}</button>
                <button *ngIf="emailProviderKey==='gmail' && emailConnected && !driveNeedsReauth" class="btn btn-g btn-sm" style="flex-shrink:0" (click)="openDrivePicker('reply')" [disabled]="drivePickerLoading">@if (drivePickerLoading) { {{ ('states.loading' | transloco) }} } @else { <i class="ei ei-folder"></i> {{ t('email.fromDrive') }} }</button>
              </div>
              <div *ngIf="inlineReplyAttachments.length>0" style="display:flex;flex-wrap:wrap;gap:4px">
                <span *ngFor="let f of inlineReplyAttachments; let i=index" class="file-chip"><i class="ei ei-paperclip"></i> {{f.name}}<button (click)="removeInlineReplyAttachment(i)" [attr.aria-label]="'actions.remove' | transloco">✕</button></span>
              </div>
              <div *ngIf="inlineReplyError" class="lead-note lead-note-err"><i class="ei ei-warn"></i> {{inlineReplyError}}</div>
              <div style="display:flex;gap:8px;justify-content:flex-end">
                @if (inlineReplySubmitted) { <wt-form-error-summary [count]="inlineReplyErrorCount()" /> }
                <button class="btn btn-g" [disabled]="inlineReplySending" (click)="cancelInlineReply()">{{ 'actions.cancel' | transloco }}</button>
                <button class="btn btn-p" (click)="sendInlineReply()" [disabled]="inlineReplySending">@if (inlineReplySending) { {{ t('email.sending') }} } @else { <i class="ei ei-send"></i> {{ t('email.reply.send') }} }</button>
              </div>
            </div>
            <div *ngIf="!showReplyInline" style="display:flex;gap:8px">
              <button *ngIf="a.gmail_thread_id && canEdit && canReplyToActivity(a)" class="btn btn-g btn-sm" (click)="startInlineReply(a)"
                      [title]="threadCanReply ? '' : t('email.thread.ownedByTooltip', { owner: threadOwnerEmail || t('email.thread.anotherUser') })">
                @if (threadCanReply) { ↩ {{ t('email.reply.action') }} } @else { <i class="ei ei-mail"></i> {{ t('email.writeNew') }} }
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- WhatsApp tab -->
      <div *ngIf="midTab==='whatsapp'" style="flex:1;overflow-y:auto;padding:16px;display:flex;flex-direction:column;gap:12px">

        <div *ngIf="whatsappConfigured===null && !whatsappHistoryLoading && whatsappConversations.length===0" style="flex:1;display:flex;align-items:center;justify-content:center;color:var(--gray-400);font-size:14px">{{ t('whatsapp.checkingConfig') }}</div>

        <!-- "Brak numeru" tylko gdy naprawdę nie ma też żadnej historii do pokazania. -->
        <div *ngIf="whatsappConfigured===false && !whatsappHistoryLoading && whatsappConversations.length===0" style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px">
          <div class="ico-tile ico-tile--lg" style="margin:0 auto 0px"><i class="ei ei-message"></i></div>
          <div style="font-family:'Sora',sans-serif;font-size:16px;font-weight:700;color:var(--gray-800)">WhatsApp</div>
          <div style="font-size:14px;color:var(--gray-400);text-align:center">{{ t('whatsapp.notConfigured') }}</div>
        </div>

        <div *ngIf="whatsappConfigured===true" id="wa-new-message" class="lead-form-box">
          <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.5px;color:var(--orange-text);display:flex;align-items:center;gap:4px"><i class="ei ei-message"></i> {{ t('whatsapp.newMessage') }}</div>

          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <div style="display:inline-flex;align-items:center;border:1.5px solid var(--orange-strong);background:color-mix(in srgb, #f0fdf4 var(--tint-mix), var(--surface));border-radius:8px;overflow:hidden">
              <span style="padding:4px 10px;font-size:12px;color:var(--gray-700)">{{ t('whatsapp.from') }} <strong>{{whatsappFromDisplay}}</strong> · WhatsApp</span>
            </div>
          </div>

          <label style="font-size:12px;font-weight:600;display:flex;flex-direction:column;gap:4px">{{ t('whatsapp.toField') }}
            <wt-phone-input [(ngModel)]="whatsappToPhone" [disabled]="!canEdit || whatsappSending" [invalid]="whatsappSubmitted && (!whatsappToPhone.trim() || whatsappToPhoneMissingCountryCode)" />
            @if (whatsappSubmitted && !whatsappToPhone.trim()) { <span class="ferr">{{ t('fieldErrors.phone') }}</span> }
          </label>
          <div *ngIf="whatsappToPhoneMissingCountryCode" style="font-size:12px;color:oklch(from #b45309 max(l, var(--text-min-l)) c h)">{{ t('whatsapp.missingCountryCode') }}</div>

          <div class="wa-mode-switch">
            <button type="button" class="fchip" [class.on]="whatsappMode==='template'" [disabled]="whatsappSending" (click)="whatsappMode='template'"><i class="ei ei-clipboard"></i> {{ t('whatsapp.mode.template') }}</button>
            <button type="button" class="fchip" [class.on]="whatsappMode==='text'" [disabled]="whatsappSending" (click)="whatsappMode='text'"><i class="ei ei-pencil"></i> {{ t('whatsapp.mode.text') }}</button>
          </div>
          <div *ngIf="whatsappMode==='text' && whatsappToPhone.trim() && !whatsappToPhoneMissingCountryCode && !isWhatsappWindowOpen(whatsappToPhone)" class="wa-window-hint">
            <i class="ei ei-clock"></i> {{ t('whatsapp.window.closedHint') }}
          </div>

          <label *ngIf="whatsappMode==='text'" style="font-size:12px;font-weight:600;display:flex;flex-direction:column;gap:4px">{{ t('whatsapp.messageBody') }}
            <textarea class="act-input" [(ngModel)]="whatsappMessage" [disabled]="!canEdit || whatsappSending" rows="5"
                      [placeholder]="t('whatsapp.messagePlaceholder')" [class.fi-err]="whatsappSubmitted && !canSendWhatsappContent"></textarea>
          </label>
          <wt-whatsapp-template-picker *ngIf="whatsappMode==='template'" [disabled]="!canEdit || whatsappSending"
                                       (selectionChange)="whatsappTemplateSelection=$event" />
          @if (whatsappSubmitted && !canSendWhatsappContent) { <span class="ferr">{{ t(whatsappMode === 'text' ? 'fieldErrors.message' : 'fieldErrors.whatsappTemplate') }}</span> }

          <div *ngIf="whatsappError" class="lead-note lead-note-err"><i class="ei ei-warn"></i> {{whatsappError}}</div>
          <div *ngIf="whatsappSuccess" class="lead-note lead-note-ok"><i class="ei ei-check-circle"></i> {{ t('whatsapp.sent') }}</div>

          <div style="display:flex;gap:8px;justify-content:flex-end">
            @if (whatsappSubmitted) { <wt-form-error-summary [count]="whatsappErrorCount()" /> }
            <button class="btn btn-p btn-sm" [disabled]="whatsappSending"
                    (click)="sendWhatsapp()">
              {{ whatsappSending ? t('whatsapp.sending') : t('whatsapp.send') }}
            </button>
          </div>
        </div>

        <!-- Konwersacje WhatsApp — jeden numer = jedna osobna rozmowa, wspólny dla
             całego tenanta. -->
        <ng-container *ngIf="whatsappConfigured===true || whatsappHistoryLoading || whatsappConversations.length>0">
          <div *ngIf="whatsappHistoryLoading && whatsappConversations.length===0" style="font-size:12px;color:var(--gray-400);padding:4px 0">{{ t('whatsapp.loadingHistory') }}</div>
          <div *ngIf="!whatsappHistoryLoading && whatsappConversations.length===0" class="empty-act">{{ t('whatsapp.empty') }}</div>

          <div *ngFor="let conv of whatsappConversations" class="conv-card"
               [style.border-left]="getWhatsappConvState(conv.phone).expanded ? '3px solid #3b82f6' : '3px solid #dbeafe'">
            <div style="display:flex;align-items:center;gap:8px;padding:12px 16px;cursor:pointer;user-select:none"
                 [style.background]="getWhatsappConvState(conv.phone).expanded ? 'color-mix(in srgb, #eff6ff var(--tint-mix), var(--surface))' : 'var(--surface)'"
                 (click)="toggleWhatsappConvExpanded(conv.phone)">
              <span style="font-size:16px;flex-shrink:0"><i class="ei ei-message"></i></span>
              <div style="flex:1;min-width:0">
                <div style="display:flex;align-items:center;gap:8px">
                  <strong style="font-size:12px;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{{ t('whatsapp.conversation') }}</strong>
                </div>
                <div style="font-size:10px;color:var(--gray-400);margin-top:1px">
                  {{formatWhatsappHistoryPhone(conv.phone)}} · {{ t('whatsapp.lastMessage') }} {{conv.messages[conv.messages.length-1].created_at | date:'d MMM y, HH:mm'}}
                </div>
              </div>
              <span style="font-size:12px;color:var(--gray-400);flex-shrink:0">{{getWhatsappConvState(conv.phone).expanded ? '▲' : '▾'}}</span>
            </div>

            <div *ngIf="getWhatsappConvState(conv.phone).expanded" style="border-top:1px solid var(--gray-100);padding:12px 16px;display:flex;flex-direction:column;gap:8px">
              <div *ngFor="let h of conv.messages"
                   [style.background]="h.direction==='incoming' ? 'color-mix(in srgb, #fffbeb var(--tint-mix), var(--surface))' : 'var(--surface)'"
                   [style.border]="h.direction==='incoming' ? '1px solid #fbbf24' : '1px solid #e5e7eb'"
                   style="border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:4px">
                <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;color:var(--gray-500)">
                  <span style="display:flex;align-items:center;gap:4px">
                    <span style="font-size:10px;color:var(--gray-400)">{{h.direction==='outgoing' ? t('whatsapp.to') : t('whatsapp.from')}}</span>
                    <span style="font-weight:600">{{formatWhatsappHistoryPhone(h.direction==='outgoing' ? h.to_phone : h.from_phone)}}</span>
                  </span>
                  <span style="display:flex;align-items:center;gap:8px">
                    <span *ngIf="h.direction==='outgoing' && h.status==='failed'" class="wa-failed" [title]="t('whatsapp.status.failedHint')"><i class="ei ei-warn"></i> {{ t('whatsapp.status.failed') }}</span>
                    <span>{{h.created_at | date:'d MMM y, HH:mm'}}</span>
                  </span>
                </div>
                <div style="font-size:12px;line-height:1.6;color:var(--gray-700);background:var(--gray-50);border-radius:8px;padding:8px 12px;max-height:200px;overflow-y:auto;white-space:pre-wrap">
                  <div [class.wa-body-clamp]="!isWhatsappExpanded(h.id)">{{h.message}}</div>
                </div>
                <button *ngIf="h.message && h.message.length > 200" class="wa-expand-btn" (click)="toggleWhatsappExpand(h.id)">
                  {{isWhatsappExpanded(h.id) ? '▲ ' + t('activity.card.collapse') : '▼ ' + t('activity.card.expand')}}
                </button>
              </div>

              <div *ngIf="!getWhatsappConvState(conv.phone).replyOpen" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
                <button *ngIf="isWhatsappWindowOpen(conv.phone)" class="btn btn-g btn-sm" (click)="startWhatsappConvReply(conv.phone)">↩{{ t('whatsapp.reply.action') }}</button>
                <ng-container *ngIf="!isWhatsappWindowOpen(conv.phone)">
                  <button class="btn btn-g btn-sm" (click)="startWhatsappTemplateTo(conv.phone)"><i class="ei ei-clipboard"></i> {{ t('whatsapp.window.sendTemplate') }}</button>
                  <span class="wa-window-note"><i class="ei ei-clock"></i> {{ t('whatsapp.window.closedShort') }}</span>
                </ng-container>
              </div>

              <div *ngIf="getWhatsappConvState(conv.phone).replyOpen" class="lead-form-box">
                <div style="font-size:12px;color:var(--gray-700)"><strong>↩ {{ t('whatsapp.reply.replyingVia') }}</strong></div>
                <div style="font-size:12px;color:var(--gray-500)">{{ t('whatsapp.to') }} {{formatWhatsappHistoryPhone(conv.phone)}}</div>
                <textarea class="act-input" [ngModel]="getWhatsappConvState(conv.phone).replyMessage"
                          (ngModelChange)="setWhatsappConvReplyMessage(conv.phone, $event)"
                          [disabled]="getWhatsappConvState(conv.phone).replySending" rows="3"
                          [placeholder]="t('whatsapp.reply.placeholder')"
                          [class.fi-err]="!!getWhatsappConvState(conv.phone).replyError && !getWhatsappConvState(conv.phone).replyMessage.trim()"></textarea>
                <div *ngIf="getWhatsappConvState(conv.phone).replyError" class="lead-note lead-note-err"><i class="ei ei-warn"></i> {{getWhatsappConvState(conv.phone).replyError}}</div>
                <div style="display:flex;gap:8px;justify-content:flex-end">
                  <button class="btn btn-g btn-sm" (click)="cancelWhatsappConvReply(conv.phone)">{{ 'actions.cancel' | transloco }}</button>
                  <button class="btn btn-p btn-sm" [disabled]="getWhatsappConvState(conv.phone).replySending" (click)="sendWhatsappConvReply(conv.phone)">
                    @if (getWhatsappConvState(conv.phone).replySending) { {{ t('whatsapp.reply.sending') }} } @else { <i class="ei ei-send"></i> {{ t('whatsapp.reply.send') }} }
                  </button>
                </div>
              </div>
            </div>
          </div>
        </ng-container>
      </div>

      <!-- SMS tab -->
      <div *ngIf="midTab==='sms'" style="flex:1;overflow-y:auto;padding:16px;display:flex;flex-direction:column;gap:12px">

        <div *ngIf="smsThreadError" class="lead-note lead-note-warn" style="font-size:14px;padding:12px 16px">
          <i class="ei ei-warn"></i> {{smsThreadError}}
        </div>

        <div *ngIf="smsLoading && smsConversations.length===0" style="font-size:12px;color:var(--gray-400);padding:4px 0">{{ 'states.loading' | transloco }}</div>
        <div *ngIf="!smsLoading && !smsThreadError && smsConversations.length===0" class="empty-act">{{ t('sms.noNumbers') }}</div>

        <div *ngFor="let conv of smsConversations" class="conv-card"
             [style.border-left]="getSmsConvState(conv.number).expanded ? '3px solid #3b82f6' : '3px solid #dbeafe'">
          <div style="display:flex;justify-content:space-between;align-items:center;padding:12px 16px;cursor:pointer"
               [style.background]="getSmsConvState(conv.number).expanded ? 'color-mix(in srgb, #eff6ff var(--tint-mix), var(--surface))' : 'var(--surface)'"
               (click)="toggleSmsConvExpanded(conv.number)">
            <div style="display:flex;flex-direction:column;gap:2px;overflow:hidden">
              <strong style="font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><i class="ei ei-message"></i> {{conv.label}}</strong>
              <span style="font-size:12px;color:var(--gray-400)" *ngIf="conv.messages.length">
                {{ t('sms.last') }} {{conv.messages[conv.messages.length-1].created_at | date:'d MMM y, HH:mm'}}
              </span>
              <span style="font-size:12px;color:var(--gray-400)" *ngIf="!conv.messages.length">{{ t('sms.noMessages') }}</span>
            </div>
            <span style="font-size:12px;color:var(--gray-400);flex-shrink:0">{{getSmsConvState(conv.number).expanded ? '▲' : '▾'}}</span>
          </div>

          <div *ngIf="getSmsConvState(conv.number).expanded" style="border-top:1px solid var(--gray-100);display:flex;flex-direction:column">
            <div [id]="'sms-scroll-lead-' + smsDomId(conv.number)" style="max-height:360px;overflow-y:auto;padding:12px;display:flex;flex-direction:column;gap:8px;background:var(--gray-50)">
              <div *ngIf="!conv.messages.length" style="font-size:12px;color:var(--gray-400);text-align:center;padding:12px 0">{{ t('sms.emptyConversation') }}</div>
              <div *ngFor="let m of conv.messages" style="display:flex" [style.justify-content]="m.direction==='outbound' ? 'flex-end' : 'flex-start'">
                <div [style.background]="m.direction==='outbound' ? 'var(--orange-strong)' : 'var(--surface)'"
                     [style.color]="m.direction==='outbound' ? 'white' : 'var(--ink-strong)'"
                     [style.border]="m.direction==='outbound' ? 'none' : '1px solid #e5e7eb'"
                     style="max-width:75%;border-radius:12px;padding:8px 12px;font-size:14px;white-space:pre-wrap;box-shadow:0 1px 2px rgba(0,0,0,.06)">
                  <div>{{m.body}}</div>
                  <div style="font-size:10px;opacity:.75;margin-top:4px;text-align:right">
                    {{m.created_at | date:'HH:mm'}} · {{smsStatusLabel(m.status)}}
                  </div>
                </div>
              </div>
            </div>
            <div style="position:sticky;bottom:0;background:var(--surface);border-top:1px solid var(--gray-100);padding:12px;display:flex;gap:8px;align-items:flex-end">
              <textarea [ngModel]="getSmsConvState(conv.number).replyMessage"
                        (ngModelChange)="setSmsConvReplyMessage(conv.number, $event)"
                        rows="1" class="fta" style="flex:1;resize:none;min-height:0"
                        [placeholder]="t('sms.messagePlaceholder')" [disabled]="!canEdit || getSmsConvState(conv.number).sending"
                        [class.fi-err]="!!getSmsConvState(conv.number).error && !getSmsConvState(conv.number).replyMessage.trim()"></textarea>
              <button class="btn btn-p btn-sm" [disabled]="getSmsConvState(conv.number).sending"
                      (click)="sendSmsToConv(conv)">
                @if (getSmsConvState(conv.number).sending) { … } @else { {{ t('sms.send') }} }
              </button>
            </div>
            <div *ngIf="getSmsConvState(conv.number).error" style="color:oklch(from #dc2626 max(l, var(--text-min-l)) c h);font-size:12px;padding:0 12px 8px"><i class="ei ei-warn"></i> {{getSmsConvState(conv.number).error}}</div>
          </div>
        </div>
      </div>

    </div>

    <!-- PRAWA: Mock call/email + Konwertuj info -->
    <div class="shadow-room card-col-right" style="overflow-y:auto;display:flex;flex-direction:column;gap:12px;min-height:0">

      <!-- Komunikacja -->
      <div class="side-box">
        <div class="side-box-title"><i class="ei ei-phone"></i> {{ t('activity.communication') }}</div>
        <button class="comm-btn" *ngIf="canEdit" (click)="lead.phone ? mockCall() : explainMissingContact('phone')">
          <span style="font-size:16px"><i class="ei ei-phone"></i></span>
          <div style="flex:1;text-align:left">
            <div style="font-size:12px;font-weight:600">{{ t('calls.call') }}</div>
            <div style="font-size:10px;color:var(--gray-400)">{{(lead.phone | phone) || t('calls.noNumber')}}</div>
          </div>
        </button>
        <button class="comm-btn" *ngIf="canEdit" (click)="lead.email ? openEmailCompose() : explainMissingContact('email')" style="margin-top:8px">
          <span style="font-size:16px"><i class="ei ei-mail"></i></span>
          <div style="flex:1;text-align:left">
            <div style="font-size:12px;font-weight:600">{{ t('email.send') }}</div>
            <div style="font-size:10px;color:var(--gray-400)">{{lead.email || t('email.noAddress')}}</div>
          </div>
          <span *ngIf="emailActivityCount>0" class="email-badge">{{emailActivityCount}}</span>
        </button>
      </div>

      <!-- Powiązane dokumenty -->
      <div class="side-box">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px">
          <div class="side-box-title" style="margin-bottom:0"><i class="ei ei-paperclip"></i> {{ t('documents.titleWithCount', { count: linkedDocs.length }) }}</div>
          <button class="btn btn-g btn-sm" *ngIf="canEdit" (click)="showDocPicker=true">+ {{ t('documents.add') }}</button>
        </div>
        <div *ngIf="linkedDocs.length===0" style="font-size:12px;color:var(--gray-400);text-align:center;padding:8px">{{ t('documents.none') }}</div>
        <div *ngFor="let d of linkedDocs" style="display:flex;align-items:center;gap:8px;padding:4px 0;border-bottom:1px solid var(--gray-100);cursor:pointer" (click)="openDocument(d)" [title]="t('documents.open')">
          <span style="font-size:14px"><i class="ei ei-file"></i></span>
          <div style="flex:1;min-width:0">
            <div style="font-size:12px;font-weight:600;color:var(--gray-700);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{{d.document_title||'#'+d.document_id}}</div>
            <div style="font-size:10px;color:var(--gray-400)"><span *ngIf="d.doc_number">#{{d.doc_number}} · </span>{{d.doc_type}}</div>
          </div>
          <button class="act-ctrl-btn del" (click)="$event.stopPropagation();unlinkDoc(d)" [attr.aria-label]="'actions.remove' | transloco">✕</button>
        </div>
      </div>

      <!-- Zgody marketingowe -->
      <div class="side-box">
        <div class="side-box-title" style="margin-bottom:12px"><i class="ei ei-check-circle"></i> {{ t('consents.title') }}</div>
        <!-- Per-person consents: e-mail campaigns use only these -->
        <wt-person-consents kind="leads" [entityId]="lead.id" [canEdit]="canEditConsents"
                            [reloadKey]="(lead.email || '') + (lead.extra_contacts | json)"></wt-person-consents>
        <div style="font-size:12px;font-weight:600;color:var(--gray-500);margin:14px 0 8px;padding-top:10px;border-top:1px solid var(--gray-100)">{{ t('personConsents.companyTitle') }}</div>
        <div style="font-size:12px;color:var(--gray-400);line-height:1.5;margin:-4px 0 8px">{{ t('personConsents.companyHint') }}</div>
        <div *ngIf="consentLoading" style="text-align:center;color:var(--gray-400);font-size:12px;padding:8px">{{ 'states.loading' | transloco }}</div>
        <div *ngFor="let ct of consents" style="margin-bottom:14px">
          <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:4px;margin-bottom:4px">
            <div style="font-size:12px;font-weight:600;color:var(--gray-700);line-height:1.4;flex:1">{{ct.label | tenantLabel:'consentLabels'}}</div>
            <button (click)="toggleConsentExpand(ct.consent_key)"
                    style="background:none;border:none;cursor:pointer;font-size:10px;color:var(--gray-400);white-space:nowrap;padding:0;flex-shrink:0;line-height:1.8">
              {{expandedConsent===ct.consent_key ? '▲ ' + t('consents.collapse') : '▾ ' + t('consents.details')}}
            </button>
          </div>
          <div *ngIf="expandedConsent===ct.consent_key"
               style="font-size:12px;color:var(--gray-500);background:var(--gray-50);border-radius:8px;padding:8px 12px;margin-bottom:8px;line-height:1.55">
            {{ct.description | tenantLabel:'consentDescriptions'}}
            <div *ngIf="ct.updated_at" style="margin-top:4px;font-size:10px;color:var(--gray-400)">
              {{ t('consents.lastChange') }} {{ct.updated_at | date:'d MMM y, HH:mm'}}
              <span *ngIf="ct.updated_by_name"> · {{ct.updated_by_name}}</span>
            </div>
          </div>
          <div style="display:flex;gap:4px">
            <button *ngFor="let v of consentOptions"
                    (click)="canEditConsents && setConsentDraft(ct.consent_key, v.val)"
                    [style.background]="consentDraft[ct.consent_key]===v.val ? v.bg : 'var(--gray-50)'"
                    [style.color]="consentDraft[ct.consent_key]===v.val ? 'white' : 'var(--gray-500)'"
                    [style.border]="'1px solid '+(consentDraft[ct.consent_key]===v.val ? v.bg : 'color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface))')"
                    [style.cursor]="canEditConsents ? 'pointer' : 'default'"
                    style="flex:1;font-size:10px;font-weight:600;padding:6px 2px;border-radius:8px;transition:all .12s;text-align:center;line-height:1.3;font-family:inherit">
              {{ t(v.labelKey) }}
            </button>
          </div>
        </div>
        <button *ngIf="canEditConsents && consents.length" class="btn btn-sm" (click)="saveConsents()"
                [class.btn-p]="consentsDirty" [class.btn-g]="!consentsDirty"
                [disabled]="savingConsents || !consentsDirty"
                [title]="consentsDirty ? '' : ('form.noChanges' | transloco)"
                style="width:100%;margin-top:4px">
          @if (savingConsents) { {{ t('consents.saving') }} } @else { @if (consentsDirty) { <i class="ei ei-save"></i> {{ t('consents.save') }} } @else { ✓ {{ t('consents.saved') }} } }
        </button>
      </div>

      <!-- Historia zmian — mini sekcja -->
      <div class="side-box">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px">
          <div class="side-box-title" style="margin-bottom:0"><i class="ei ei-clock"></i> {{ t('history.title') }}</div>
          <button *ngIf="history.length" class="btn btn-g btn-sm" (click)="showHistoryModal=true">{{ t('history.showAll') }}</button>
        </div>
        <div *ngIf="historyLoading" style="text-align:center;color:var(--gray-400);font-size:12px;padding:8px">{{ 'states.loading' | transloco }}</div>
        <div *ngIf="!historyLoading && history.length===0" style="font-size:12px;color:var(--gray-400);text-align:center;padding:6px">{{ t('history.empty') }}</div>
        <div *ngFor="let h of history.slice(0,10)" class="hist-item">
          <div class="hist-dot" [style.background]="histColor(h.action)"></div>
          <div style="flex:1;min-width:0">
            <div style="font-size:12px;font-weight:600;color:var(--gray-700);line-height:1.35">{{histLabel(h)}}</div>
            <div style="font-size:10px;color:var(--gray-400);margin-top:1px">{{h.created_at|date:'d MMM y, HH:mm'}} · {{h.user_name||h.user_email|| t('history.systemUser')}}</div>
          </div>
        </div>
      </div>

      <!-- Onboarding -->
      <div *ngIf="!lead.converted_at && canEdit" class="side-box" style="background:var(--orange-pale)">
        <div class="side-box-title" style="color:var(--orange-dark)"><i class="ei ei-play"></i> {{ t('leadDetail.onboarding.start') }}</div>
        <div style="font-size:12px;color:var(--orange-dark);margin-bottom:12px">{{ t('leadDetail.onboarding.hint') }}</div>
        <button class="btn btn-p btn-sm" style="width:100%;box-shadow:none" (click)="showConvert=true"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 15c-1.5 1.3-2 4-2 6 2 0 4.7-.5 6-2"/><path d="M9 18l-3-3c1-4 4-9 10-11 1 0 2 0 3 1 1 1 1 2 1 3-2 6-7 9-11 10z"/><circle cx="15" cy="9" r="1.6"/><path d="M8 12H4l2-3h4M12 16v4l3-2v-4"/></svg>{{ t('leadDetail.onboarding.start') }} →</button>
      </div>
      <div *ngIf="lead.converted_at && lead.stage==='onboarding'" class="side-box" style="background:color-mix(in srgb, #eff6ff var(--tint-mix), var(--surface))">
        <div style="font-size:12px;font-weight:700;color:oklch(from #1d4ed8 max(l, var(--text-min-l)) c h);margin-bottom:4px;display:flex;align-items:center;gap:4px"><i class="ei ei-hourglass"></i> {{ t('leadDetail.onboarding.inProgress') }}</div>
        <div style="font-size:12px;color:var(--gray-400);margin-bottom:6px">{{ t('leadDetail.onboarding.startedAt') }} {{lead.converted_at|date:'d MMM y'}}</div>
        <div style="font-size:12px;color:var(--gray-500);margin-bottom:8px">{{ t('leadDetail.onboarding.inProgressHint') }}</div>
        <a routerLink="/crm/onboarding" style="font-size:12px;color:oklch(from #2563eb max(l, var(--text-min-l)) c h);font-weight:600;text-decoration:none">→ {{ t('leadDetail.onboarding.goTo') }}</a>
      </div>
      <div *ngIf="lead.stage==='onboarded'" class="side-box" style="background:color-mix(in srgb, #f0fdf4 var(--tint-mix), var(--surface))">
        <div style="font-size:12px;font-weight:700;color:oklch(from #15803d max(l, var(--text-min-l)) c h);margin-bottom:4px">✓ {{ t('leadDetail.onboarding.completed') }}</div>
        <div style="font-size:12px;color:var(--gray-400);margin-bottom:4px">{{lead.converted_at|date:'d MMM y'}}</div>
        <div style="font-size:12px;color:var(--gray-500)">{{ t('leadDetail.onboarding.partnerAfterSync') }}</div>
      </div>
    </div>
  </div>
</div>

<div *ngIf="!lead&&!loading" style="padding:40px;text-align:center;color:var(--gray-400)">
  {{ loadError ? t('leadDetail.loadError') : t('leadDetail.notFound') }}
</div>
<div *ngIf="loading" style="padding:40px;text-align:center;color:var(--gray-400)">{{ 'states.loading' | transloco }}</div>

<!-- ── Historia zmian Modal ──────────────────────────────────────────────── -->
<div class="modal-overlay" *ngIf="showHistoryModal" (click)="showHistoryModal=false">
  <div class="modal modal-wide" (click)="$event.stopPropagation()" style="width:min(600px,100%);max-height:80vh;display:flex;flex-direction:column;gap:0;padding:0">
    <div class="modal-header" style="flex-shrink:0">
      <h3><i class="ei ei-clock"></i> {{ t('history.title') }}</h3>
      <button class="close-btn" (click)="showHistoryModal=false" [attr.aria-label]="'actions.close' | transloco">✕</button>
    </div>
    <div style="padding:12px 24px;flex-shrink:0;border-bottom:1px solid var(--gray-100)">
      <input type="search" class="fi" [(ngModel)]="historySearch" [placeholder]="t('history.searchPlaceholder')">
    </div>
    <div style="overflow-y:auto;padding:8px 24px 24px">
      <div *ngFor="let h of filteredHistory" class="hist-item">
        <div class="hist-dot" [style.background]="histColor(h.action)"></div>
        <div style="flex:1;min-width:0">
          <div style="font-size:12px;font-weight:600;color:var(--gray-700)">{{histLabel(h)}}</div>
          <div style="font-size:10px;color:var(--gray-400);margin-top:1px">{{h.created_at|date:'d MMM y, HH:mm'}} · {{h.user_name||h.user_email|| t('history.systemUser')}}</div>
          <div *ngIf="histDetail(h)" style="font-size:12px;color:var(--gray-500);margin-top:4px;background:var(--gray-50);border-radius:8px;padding:4px 8px">{{histDetail(h)}}</div>
        </div>
      </div>
      <div *ngIf="!filteredHistory.length" style="text-align:center;color:var(--gray-400);font-size:12px;padding:20px">{{ t('history.noResults') }}</div>
    </div>
  </div>
</div>

<!-- Thread modal -->
<div class="modal-overlay" *ngIf="showThreadModal" (click)="showThreadModal=false">
  <div class="modal modal-wide" (click)="$event.stopPropagation()" style="width:min(680px,100%)">
    <div class="modal-header">
      <h3><i class="ei ei-message"></i> {{ t('email.thread.title') }}</h3>
      <button class="close-btn" (click)="showThreadModal=false" [attr.aria-label]="'actions.close' | transloco">✕</button>
    </div>
    <div class="modal-body" style="gap:8px">
      <div *ngIf="loadingThread" style="text-align:center;color:var(--gray-400);padding:20px">{{ t('email.thread.loading') }}</div>
      <div *ngFor="let m of threadMessages"
           [style.border]="!m.is_read && !m.created_by ? '1px solid #fbbf24' : '1px solid #e5e7eb'"
           [style.background]="!m.is_read && !m.created_by ? 'color-mix(in srgb, #fffbeb var(--tint-mix), var(--surface))' : 'var(--surface)'"
           style="border-radius:12px;padding:12px 16px;font-size:12px;cursor:pointer;transition:background .15s"
           (click)="openMsgModal(m)"
           (mouseenter)="$any($event.currentTarget).style.background='#f9fafb'"
           (mouseleave)="$any($event.currentTarget).style.background=(!m.is_read && !m.created_by) ? '#fffbeb' : 'white'">
        <div style="display:flex;justify-content:space-between;margin-bottom:4px">
          <span [style.font-weight]="!m.is_read && !m.created_by ? '700' : '600'" style="color:var(--gray-700)">{{firstAddressDisplay(m.from)}}</span>
          <span style="color:var(--gray-400);font-size:12px">{{m.date|date:'d MMM y, HH:mm'}}</span>
        </div>
        <div style="color:var(--gray-500);font-size:12px;margin-bottom:1px">{{ t('email.to') }} {{decodeAddress(m.to)}}</div>
        <div *ngIf="m.cc" style="color:var(--gray-500);font-size:12px;margin-bottom:4px">{{ t('email.cc') }} {{decodeAddress(m.cc)}}</div>
        <div style="color:var(--gray-700);line-height:1.5;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:560px">{{m.snippet}}</div>
        <!-- Wszystkie załączniki (odebrane + wysłane) -->
        <div *ngIf="(m.attachments?.length||0)+(m.sentAttachments?.length||0)>0"
             style="margin-top:6px;display:flex;flex-wrap:wrap;gap:4px" (click)="$event.stopPropagation()">
          <span *ngFor="let att of m.attachments" class="att-chip" tabindex="0" style="background:color-mix(in srgb, #eff6ff var(--tint-mix), var(--surface));border:1px solid color-mix(in srgb, #bfdbfe var(--tint-mix), var(--surface));color:oklch(from #1d4ed8 max(l, var(--text-min-l)) c h)">
            <i class="ei ei-paperclip"></i> {{att.filename}}
            <span class="att-chip-actions">
              <button class="att-action-btn view" (click)="$event.stopPropagation();viewAttachment(att,m.id)" [title]="t('email.attachments.previewTooltip')">{{ t('email.attachments.preview') }}</button>
              <button class="att-action-btn dl" (click)="$event.stopPropagation();downloadAtt(att,m.id)" [title]="t('email.attachments.downloadTooltip')">{{ t('email.attachments.download') }}</button>
            </span>
          </span>
          <span *ngFor="let att of m.sentAttachments" class="att-chip" tabindex="0" style="background:var(--gray-50);border:1px solid color-mix(in srgb, #bbf7d0 var(--tint-mix), var(--surface));color:oklch(from #166534 max(l, var(--text-min-l)) c h)">
            <i class="ei ei-paperclip"></i> {{att.filename}}
            <span class="att-chip-actions">
              <button class="att-action-btn view" (click)="$event.stopPropagation();viewAttachment(att,m.id)" [title]="t('email.attachments.previewTooltip')">{{ t('email.attachments.preview') }}</button>
              <button class="att-action-btn dl" (click)="$event.stopPropagation();downloadAtt(att,m.id)" [title]="t('email.attachments.downloadTooltip')">{{ t('email.attachments.download') }}</button>
            </span>
          </span>
        </div>
      </div>
      <div *ngIf="!loadingThread&&threadMessages.length===0&&!threadUnavailableReason" style="text-align:center;color:var(--gray-400);padding:16px">{{ t('email.thread.empty') }}</div>
      <div *ngIf="!loadingThread&&threadUnavailableReason" class="lead-note lead-note-warn" style="justify-content:center;padding:12px;font-size:12px">{{threadUnavailableReason}}</div>
    </div>
    <div class="modal-footer">
      <button class="btn btn-g" (click)="showThreadModal=false">{{ 'actions.close' | transloco }}</button>
      <button class="btn btn-p" (click)="replyToCurrentThread()" [title]="threadCanReply ? '' : t('email.thread.ownedByTooltip', { owner: threadOwnerEmail || t('email.thread.anotherUser') })">@if (threadCanReply) { ↩ {{ t('email.reply.action') }} } @else { <i class="ei ei-mail"></i> {{ t('email.writeNew') }} }</button>
    </div>
  </div>
</div>

<!-- Message Detail Modal -->
<div class="modal-overlay" *ngIf="showMsgModal" (click)="closeMsgModal()">
  <div class="modal modal-wide" (click)="$event.stopPropagation()" style="width:min(720px,100%);max-height:90vh;display:flex;flex-direction:column">
    <div class="modal-header">
      <h3><i class="ei ei-mail"></i> {{msgModalMsg?.subject}}</h3>
      <button class="close-btn" (click)="closeMsgModal()" [attr.aria-label]="'actions.close' | transloco">✕</button>
    </div>
    <div class="modal-body" style="gap:12px;overflow-y:auto;flex:1" *ngIf="msgModalMsg">
      <!-- Metadane -->
      <div style="background:var(--gray-50);border-radius:12px;padding:12px 16px;font-size:12px;display:flex;flex-direction:column;gap:4px">
        <div style="display:flex;gap:8px"><span style="color:var(--gray-400);min-width:40px">{{ t('email.from') }}</span><span style="color:var(--gray-700);font-weight:600">{{firstAddressDisplay(msgModalMsg.from)}}</span></div>
        <div style="display:flex;gap:8px"><span style="color:var(--gray-400);min-width:40px">{{ t('email.to') }}</span><span style="color:var(--gray-700)">{{decodeAddress(msgModalMsg.to)}}</span></div>
        <div *ngIf="msgModalMsg.cc" style="display:flex;gap:8px"><span style="color:var(--gray-400);min-width:40px">{{ t('email.cc') }}</span><span style="color:var(--gray-700)">{{decodeAddress(msgModalMsg.cc)}}</span></div>
        <div style="display:flex;gap:8px"><span style="color:var(--gray-400);min-width:40px">{{ t('email.date') }}</span><span style="color:var(--gray-700)">{{msgModalMsg.date|date:'d MMM y, HH:mm'}}</span></div>
      </div>
      <!-- Treść -->
      <div style="border:1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface));border-radius:12px;padding:12px 16px;font-size:14px;line-height:1.6;color:var(--gray-700);overflow-wrap:anywhere;max-height:320px;overflow-y:auto"
           [innerHTML]="msgModalMsg.body || msgModalMsg.snippet"></div>
      <!-- Załączniki -->
      <div *ngIf="(msgModalMsg.attachments?.length||0)+(msgModalMsg.sentAttachments?.length||0)>0"
           style="display:flex;flex-wrap:wrap;gap:6px">
        <span *ngFor="let att of msgModalMsg.attachments" class="att-chip" tabindex="0" style="background:color-mix(in srgb, #eff6ff var(--tint-mix), var(--surface));border:1px solid color-mix(in srgb, #bfdbfe var(--tint-mix), var(--surface));color:oklch(from #1d4ed8 max(l, var(--text-min-l)) c h);font-size:12px;padding:4px 10px">
          <i class="ei ei-paperclip"></i> {{att.filename}}
          <span class="att-chip-actions">
            <button class="att-action-btn view" (click)="$event.stopPropagation();viewAttachment(att,msgModalMsg.id)" [title]="t('email.attachments.previewTooltip')">{{ t('email.attachments.preview') }}</button>
            <button class="att-action-btn dl" (click)="$event.stopPropagation();downloadAtt(att,msgModalMsg.id)" [title]="t('email.attachments.downloadTooltip')">{{ t('email.attachments.download') }}</button>
          </span>
        </span>
        <span *ngFor="let att of msgModalMsg.sentAttachments" class="att-chip" tabindex="0" style="background:var(--gray-50);border:1px solid color-mix(in srgb, #bbf7d0 var(--tint-mix), var(--surface));color:oklch(from #166534 max(l, var(--text-min-l)) c h);font-size:12px;padding:4px 10px">
          <i class="ei ei-paperclip"></i> {{att.filename}}
          <span class="att-chip-actions">
            <button class="att-action-btn view" (click)="$event.stopPropagation();viewAttachment(att,msgModalMsg.id)" [title]="t('email.attachments.previewTooltip')">{{ t('email.attachments.preview') }}</button>
            <button class="att-action-btn dl" (click)="$event.stopPropagation();downloadAtt(att,msgModalMsg.id)" [title]="t('email.attachments.downloadTooltip')">{{ t('email.attachments.download') }}</button>
          </span>
        </span>
      </div>
      <!-- Reply form -->
      <div *ngIf="msgModalReply" style="border-top:1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface));padding-top:12px;display:flex;flex-direction:column;gap:8px">
        <div style="font-size:12px;font-weight:700;color:var(--gray-700)">↩ {{ t('email.reply.action') }}</div>
        <!-- Do -->
        <label style="font-size:12px;font-weight:600;display:flex;flex-direction:column;gap:4px">
          {{ t('email.fields.to') }}
          <div class="participant-chips" [class.fi-err]="msgReplySubmitted && !msgModalForm.recipientList?.length">
            <span *ngFor="let r of msgModalForm.recipientList; let i=index" class="participant-chip">
              {{r}}<button (click)="msgModalForm.recipientList.splice(i,1)" type="button" [attr.aria-label]="'actions.remove' | transloco">✕</button>
            </span>
            <input #msgModalRecipientQueryEl class="participant-input" [(ngModel)]="msgModalRecipientQuery"
                   (keydown.enter)="pushMsgRecipient()" (keydown.Tab)="pushMsgRecipient()" (blur)="pushMsgRecipient()"
                   [placeholder]="t('email.placeholders.recipient')" autocomplete="off">
          </div>
          @if (msgReplySubmitted && !msgModalForm.recipientList?.length) { <span class="ferr">{{ t('fieldErrors.recipients') }}</span> }
        </label>
        <!-- DW -->
        <label style="font-size:12px;font-weight:600;display:flex;flex-direction:column;gap:4px">
          {{ t('email.fields.cc') }}
          <div class="participant-chips">
            <span *ngFor="let r of msgModalForm.ccList; let i=index" class="participant-chip">
              {{r}}<button (click)="msgModalForm.ccList.splice(i,1)" type="button" [attr.aria-label]="'actions.remove' | transloco">✕</button>
            </span>
            <input #msgModalCcQueryEl class="participant-input" [(ngModel)]="msgModalCcQuery"
                   (keydown.enter)="pushMsgCc()" (keydown.Tab)="pushMsgCc()" (blur)="pushMsgCc()"
                   [placeholder]="t('email.placeholders.cc')" autocomplete="crm-cc">
          </div>
        </label>
        <!-- Temat -->
        <label style="font-size:12px;font-weight:600;display:flex;flex-direction:column;gap:4px">
          {{ t('email.fields.subject') }}
          <input class="act-input" [(ngModel)]="msgModalForm.subject" [placeholder]="t('email.placeholders.subject')" [class.fi-err]="msgReplySubmitted && !msgModalForm.subject?.trim()">
          @if (msgReplySubmitted && !msgModalForm.subject?.trim()) { <span class="ferr">{{ t('fieldErrors.subject') }}</span> }
        </label>
        <!-- Treść -->
        <label style="font-size:12px;font-weight:600;display:flex;flex-direction:column;gap:4px">
          {{ t('email.fields.body') }}
          <textarea class="act-input" id="msg-reply-textarea" [(ngModel)]="msgModalForm.body" rows="5" [placeholder]="t('email.placeholders.replyBody')"></textarea>
        </label>
        <!-- Załączniki w odpowiedzi -->
        <div style="display:flex;flex-direction:column;gap:4px">
          <span style="font-size:12px;font-weight:600">{{ t('email.fields.attachments') }}</span>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <input #attFileC type="file" multiple hidden (change)="onMsgReplyAttachmentChange($event); attFileC.value=''"><button type="button" class="btn btn-g btn-sm" (click)="attFileC.click()">{{ t('email.addAttachment') }}</button>
            <button *ngIf="emailProviderKey==='gmail' && emailConnected && !driveNeedsReauth" class="btn btn-g btn-sm" style="flex-shrink:0"
                    (click)="openDrivePicker('reply')" [disabled]="drivePickerLoading">
              <span *ngIf="!drivePickerLoading"><i class="ei ei-folder"></i> {{ t('email.fromGoogleDrive') }}</span>
              <span *ngIf="drivePickerLoading"><i class="ei ei-hourglass"></i> {{ 'states.loading' | transloco }}</span>
            </button>
          </div>
          <div *ngIf="msgModalAttachments.length>0" style="display:flex;flex-wrap:wrap;gap:4px">
            <span *ngFor="let f of msgModalAttachments; let i=index" class="file-chip">
              <i class="ei ei-paperclip"></i> {{f.name}}
              <button (click)="removeMsgReplyAttachment(i)" [attr.aria-label]="'actions.remove' | transloco">✕</button>
            </span>
          </div>
        </div>
        <div *ngIf="msgModalError" class="lead-note lead-note-err"><i class="ei ei-warn"></i> {{msgModalError}}</div>
      </div>
    </div>
    <div class="modal-footer">
      <button class="btn btn-g" (click)="closeMsgModal()">{{ 'actions.close' | transloco }}</button>
      <button *ngIf="!msgModalReply && emailConnected" class="btn btn-g" (click)="startMsgReply()">@if (threadCanReply) { ↩ {{ t('email.reply.action') }} } @else { <i class="ei ei-mail"></i> {{ t('email.writeNew') }} }</button>
      @if (msgModalReply && msgReplySubmitted) { <wt-form-error-summary [count]="msgReplyErrorCount()" /> }
      <button *ngIf="msgModalReply && emailConnected" class="btn btn-p" (click)="sendMsgReply()"
              [disabled]="msgModalSending">
        @if (msgModalSending) { {{ t('email.sending') }} } @else { <i class="ei ei-send"></i> {{ t('email.reply.send') }} }
      </button>
    </div>
  </div>
</div>

<!-- Edit modal -->
<div class="modal-overlay" *ngIf="showEdit" (click)="showEdit=false">
  <div class="modal modal-wide" (click)="$event.stopPropagation()">
    <div class="modal-header">
      <h3>{{ t('leadDetail.edit.title') }}</h3>
      <button class="close-btn" (click)="showEdit=false" [attr.aria-label]="'actions.close' | transloco">✕</button>
    </div>
    <div class="modal-body">
      <div class="edit-section">
        <div class="edit-section-title">{{ t('leadDetail.edit.sections.basic') }}</div>
        <div class="edit-row">
          <label>{{ t('leadDetail.fields.companyName') }} <span class="req">*</span><input [(ngModel)]="editForm.company" [placeholder]="t('leadDetail.fields.companyName')" required [class.fi-err]="editMissing('company')">@if (editMissing('company')) { <span class="ferr">{{ t('fieldErrors.company') }}</span> }</label>
          <label>{{ t('leadDetail.fields.stage') }}<select [(ngModel)]="editForm.stage"><option *ngFor="let s of allowedStageOptions" [value]="s.key">{{s.label}}</option></select></label>
        </div>
        <div class="edit-row" *ngIf="stages.isLost(editForm.stage)">
          <label class="full" style="color:oklch(from #991b1b max(l, var(--text-min-l)) c h)">{{ t('leadDetail.fields.lostReason') }} <span class="req">*</span>
            <select [(ngModel)]="editForm.lost_reason"
                    [class.fi-err]="editMissing('lostReason')">
              <option value="">{{ t('leadDetail.edit.chooseReason') }}</option>
              <option *ngFor="let r of lostReasons" [value]="r">{{r | tenantLabel:'lostReasons'}}</option>
            </select>
            @if (editMissing('lostReason')) { <span class="ferr">{{ t('fieldErrors.lostReason') }}</span> }
          </label>
        </div>
        <div class="edit-row"><button type="button" class="fchip hot-chip" [class.on]="editForm.hot" [attr.aria-pressed]="!!editForm.hot" [title]="t('leadsList.newLead.hotHint')" (click)="editForm.hot = !editForm.hot">🔥 {{ t('leadDetail.fields.hotLead') }}</button></div>
      </div>
      <div class="edit-section">
        <div class="edit-section-title">{{ t('leadDetail.fields.website') }} <span *ngIf="requiresFullFields" class="req">*</span></div>
        <div style="display:flex;gap:8px;align-items:center">
          <input class="fi" style="flex:1"
                 [(ngModel)]="editForm.website" [placeholder]="t('leadDetail.edit.placeholders.website')"
                 [class.fi-err]="editMissing('website') || (enrichSubmitted && !editForm.website?.trim())"
                 (keydown.enter)="runDetailEnrich()">
          <button class="btn btn-g" style="flex-shrink:0"
                  (click)="runDetailEnrich()"
                  [disabled]="detailEnriching">
            @if (detailEnriching) { {{ t('leadDetail.enrich.loading') }} } @else { <i class="ei ei-search"></i> {{ t('leadDetail.enrich.action') }} }
          </button>
        </div>
        @if (editMissing('website') || (enrichSubmitted && !editForm.website?.trim())) { <span class="ferr">{{ t('fieldErrors.website') }}</span> }
        <div *ngIf="detailEnrichDone" class="lead-note lead-note-ok" style="margin-top:8px">
          ✓ {{ t('leadDetail.enrich.done') }}
        </div>
      </div>
      <div class="edit-section">
        <div class="edit-section-title">{{ t('leadDetail.sections.contact') }}</div>
        <div class="edit-row">
          <label><span style="display:flex;align-items:center;gap:4px">{{ t('leadDetail.fields.fullName') }} <span *ngIf="requiresFullFields" class="req">*</span></span>
            <input [(ngModel)]="editForm.contact_name" [placeholder]="t('leadDetail.edit.placeholders.fullName')"
                   [class.fi-err]="editMissing('contactName')">
            @if (editMissing('contactName')) { <span class="ferr">{{ t('fieldErrors.contactName') }}</span> }
          </label>
          <label><span style="display:flex;align-items:center;gap:4px">{{ t('leadDetail.fields.contactTitle') }} <span *ngIf="requiresFullFields" class="req">*</span></span><select [(ngModel)]="editForm.contact_title"
                   [class.fi-err]="editMissing('contactTitle')"><option value="">{{ t('leadDetail.edit.none') }}</option><option *ngFor="let t of dictTitles" [value]="t">{{t}}</option></select>@if (editMissing('contactTitle')) { <span class="ferr">{{ t('fieldErrors.contactTitle') }}</span> }</label>
        </div>
        <div class="edit-row">
          <label><span style="display:flex;align-items:center;gap:4px">{{ t('leadDetail.fields.email') }} <span *ngIf="requiresFullFields" class="req">*</span></span>
            <input [(ngModel)]="editForm.email" type="email" [placeholder]="t('leadDetail.edit.placeholders.email')"
                   [class.fi-err]="editMissing('email')">
            @if (editMissing('email')) { <span class="ferr">{{ t('fieldErrors.email') }}</span> }
          </label>
          <label><span style="display:flex;align-items:center;gap:4px">{{ t('leadDetail.fields.phone') }} <span *ngIf="requiresFullFields" class="req">*</span></span>
            <wt-phone-input [(ngModel)]="editForm.phone" [invalid]="editMissing('phone')" />
            @if (editMissing('phone')) { <span class="ferr">{{ t('fieldErrors.phone') }}</span> }
          </label>
        </div>
      </div>
      <div class="edit-section">
        <div class="edit-section-title" style="display:flex;align-items:center;justify-content:space-between">
          <span>{{ t('leadDetail.sections.extraContacts') }}</span>
          <button class="btn btn-g btn-sm" style="text-transform:none;letter-spacing:0" (click)="addExtraContact()">+ {{ t('leadDetail.edit.addContact') }}</button>
        </div>
        @for (ec of extraContacts; track $index; let i = $index) {
          <div style="background:var(--gray-50);border-radius:12px;padding:12px 16px;margin-bottom:8px;position:relative">
            <button class="act-ctrl-btn del" style="position:absolute;top:8px;right:8px;line-height:1" (click)="removeExtraContact(i)" [attr.aria-label]="'actions.remove' | transloco">✕</button>
            <div class="edit-row">
              <label>{{ t('leadDetail.fields.fullName') }}<input [(ngModel)]="ec.contact_name" [placeholder]="t('leadDetail.edit.placeholders.fullName')"></label>
              <label>{{ t('leadDetail.fields.contactTitle') }}<select [(ngModel)]="ec.contact_title"><option value="">{{ t('leadDetail.edit.none') }}</option><option *ngFor="let t of dictTitles" [value]="t">{{t}}</option></select></label>
            </div>
            <div class="edit-row">
              <label>{{ t('leadDetail.fields.email') }}<input [(ngModel)]="ec.email" type="email" [placeholder]="t('leadDetail.edit.placeholders.email')"></label>
              <label>{{ t('leadDetail.fields.phone') }}<wt-phone-input [(ngModel)]="ec.phone" /></label>
            </div>
          </div>
        }
        @if (extraContacts.length === 0) {
          <div style="font-size:12px;color:var(--gray-400);text-align:center;padding:12px">{{ t('leadDetail.edit.noExtraContacts') }}</div>
        }
      </div>
      <div class="edit-section">
        <div class="edit-section-title">{{ t('leadDetail.fields.nip') }}</div>
        <div class="edit-row">
          <label class="full"><span style="display:flex;align-items:center;gap:4px;margin-bottom:4px">{{ t('leadDetail.fields.nip') }} <span class="req">*</span></span>
            <input [(ngModel)]="editForm.nip" placeholder="PL1234567890" maxlength="14"
                   (ngModelChange)="validateEditNip()"
                   [class.fi-err]="!!editNipError">
            @if (editNipError) { <span class="ferr">{{ editNipError }}</span> }
          </label>
        </div>
      </div>
      <div class="edit-section">
        <div class="edit-section-title">{{ t('leadDetail.edit.sections.sales') }}</div>
        <div class="edit-row">
          <label>{{ t('leadDetail.fields.annualTurnover') }} <span *ngIf="requiresFullFields" class="req">*</span><div style="display:flex;gap:6px"><input [(ngModel)]="editForm.value_pln" type="number" min="0" placeholder="0" style="flex:1" [class.fi-err]="editMissing('value') || !!amountError(editForm.value_pln)"><select [(ngModel)]="editForm.annual_turnover_currency" style="width:80px"><option value="PLN">PLN</option><option value="EUR">EUR</option><option value="USD">USD</option><option value="GBP">GBP</option><option value="CHF">CHF</option></select></div>@if (editMissing('value')) { <span class="ferr">{{ t('fieldErrors.value') }}</span> }@if (amountError(editForm.value_pln); as amountKey) { <span class="ferr">{{ t('fieldErrors.' + amountKey) }}</span> }</label>
          <label>{{ t('leadDetail.fields.onlinePct') }} <span *ngIf="requiresFullFields" class="req">*</span><select [(ngModel)]="editForm.online_pct" [class.fi-err]="editMissing('onlinePct')"><option value="">{{ t('leadDetail.edit.none') }}</option><option *ngFor="let v of [0,10,20,30,40,50,60,70,80,90,100]" [value]="v">{{v}}%</option></select>@if (editMissing('onlinePct')) { <span class="ferr">{{ t('fieldErrors.onlinePct') }}</span> }</label>
        </div>
        <div class="edit-row">
          <label>{{ t('leadDetail.fields.firstContact') }} <span *ngIf="requiresFullFields" class="req">*</span><input [(ngModel)]="editForm.first_contact_date" type="date" [class.fi-err]="editMissing('firstContact')">@if (editMissing('firstContact')) { <span class="ferr">{{ t('fieldErrors.firstContact') }}</span> }</label>
          <label>{{ t('leadDetail.fields.closeDate') }} <span *ngIf="requiresFullFields" class="req">*</span><input [(ngModel)]="editForm.close_date" type="date" [class.fi-err]="editMissing('closeDate')">@if (editMissing('closeDate')) { <span class="ferr">{{ t('fieldErrors.closeDate') }}</span> }</label>
        </div>
        <div class="edit-row">
          <label>{{ t('leadDetail.fields.source') }} <span *ngIf="requiresFullFields" class="req">*</span><select [(ngModel)]="editForm.source" (ngModelChange)="onSourceChange()" [class.fi-err]="editMissing('source')"><option value="">{{ t('leadDetail.edit.none') }}</option>
                  @for (s of sourcesWithoutGroup(); track s.value) { <option [value]="s.value">{{sourceOptionLabel(s)}}</option> }
                  @for (g of sourceGroups(); track g) { <optgroup [label]="g">@for (s of sourcesInGroup(g); track s.value) { <option [value]="s.value">{{sourceOptionLabel(s)}}</option> }</optgroup> }
                  </select>@if (editMissing('source')) { <span class="ferr">{{ t('fieldErrors.source') }}</span> }</label>
          <label>{{ t('leadDetail.fields.industry') }} <span *ngIf="requiresFullFields" class="req">*</span><select [(ngModel)]="editForm.industry" [class.fi-err]="editMissing('industry')"><option value="">{{ t('leadDetail.edit.none') }}</option><option *ngFor="let ind of dictIndustries" [value]="ind">{{ind}}</option></select>@if (editMissing('industry')) { <span class="ferr">{{ t('fieldErrors.industry') }}</span> }</label>
        </div>
        <ng-container *ngIf="editForm.source==='agent'">
          <div style="background:var(--orange-pale);border-radius:12px;padding:12px 16px;display:flex;flex-direction:column;gap:12px;margin-top:4px">
            <div style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.5px;color: var(--orange-text);display:flex;align-items:center;gap:4px"><i class="ei ei-handshake"></i> {{ t('leadDetail.edit.sections.agent') }}</div>
            <div class="edit-row">
              <label>{{ t('leadDetail.fields.fullName') }}<input [(ngModel)]="editForm.agent_name" [placeholder]="t('leadDetail.edit.placeholders.fullName')"></label>
              <label>{{ t('leadDetail.fields.phone') }}<wt-phone-input [(ngModel)]="editForm.agent_phone" /></label>
            </div>
            <div class="edit-row"><label class="full">{{ t('leadDetail.fields.email') }}<input [(ngModel)]="editForm.agent_email" type="email" [placeholder]="t('leadDetail.edit.placeholders.agentEmail')"></label></div>
          </div>
        </ng-container>
        <div class="edit-row">
          <label>{{ t('leadDetail.fields.salesperson') }} <span *ngIf="requiresFullFields" class="req">*</span><select [(ngModel)]="editForm.assigned_to" [class.fi-err]="editMissing('salesperson')"><option value="">{{ t('leadDetail.edit.unassigned') }}</option><option *ngFor="let u of crmUsers" [value]="u.id">{{u.display_name}}</option></select>@if (editMissing('salesperson')) { <span class="ferr">{{ t('fieldErrors.salesperson') }}</span> }</label>
          <label>{{ t('leadDetail.fields.probabilityPct') }} <span *ngIf="requiresFullFields" class="req">*</span><select [(ngModel)]="editForm.probability" [class.fi-err]="editMissing('probability')"><option value="">{{ t('leadDetail.edit.none') }}</option><option *ngFor="let v of [0,10,20,30,40,50,60,70,80,90,100]" [value]="v">{{v}}%</option></select>@if (editMissing('probability')) { <span class="ferr">{{ t('fieldErrors.probability') }}</span> }</label>
        </div>
        <div class="edit-row">
          <label class="full">{{ t('leadDetail.fields.tagsHint') }}<input [(ngModel)]="editForm.tagsStr" placeholder="tag1, tag2"></label>
        </div>
      </div>
      <div class="edit-section">
        <div class="edit-section-title">{{ t('leadDetail.sections.notes') }}</div>
        <textarea [(ngModel)]="editForm.notes" rows="3" class="edit-textarea" [placeholder]="t('leadDetail.edit.placeholders.notes')"></textarea>
      </div>
      <!-- Pola dodatkowe tenanta (migracja 0328). Jadą w tym samym żądaniu co
           reszta formularza, więc „Zapisz" zapisuje wszystko naraz. -->
      @if (lead?.custom_fields?.length) {
        <div class="edit-section">
          <div class="edit-section-title">{{ t('leadDetail.sections.customFields') }}</div>
          <app-custom-fields [fields]="lead!.custom_fields!" (valuesChange)="customValues = $event" />
        </div>
      }
    </div>


    @if (saveError) {
      <div class="ferr" role="alert" style="margin:0 24px 8px">{{ saveError }}</div>
    }
    <div class="modal-footer">
      <button class="btn btn-g" (click)="showEdit=false">{{ 'actions.cancel' | transloco }}</button>
      <button class="btn btn-p" (click)="saveLead()" [disabled]="saving">{{saving ? t('leadDetail.edit.saving') : t('leadDetail.edit.saveChanges')}}</button>
    </div>
  </div>
</div>

<!-- Document Picker Modal -->
<div class="modal-overlay" *ngIf="showDocPicker" (click)="showDocPicker=false">
  <div class="modal modal-wide" (click)="$event.stopPropagation()" style="width:min(640px,100%)">
    <div class="modal-header"><h3><i class="ei ei-paperclip"></i> {{ t('documents.picker.title') }}</h3><button class="close-btn" (click)="showDocPicker=false" [attr.aria-label]="'actions.close' | transloco">✕</button></div>
    <div class="modal-body" style="gap:12px">
      <div style="font-size:12px;color:var(--gray-500)">{{ t('documents.picker.hint') }}</div>
      <input type="search" class="fi" [(ngModel)]="docSearch" (ngModelChange)="onDocSearch()" [placeholder]="t('documents.picker.searchPlaceholder')">
      <div *ngIf="docSearching" style="text-align:center;color:var(--gray-400);font-size:12px;padding:12px">{{ t('documents.picker.searching') }}</div>
      <div *ngIf="!docSearching&&docResults.length===0&&docSearch.length>1" style="text-align:center;color:var(--gray-400);font-size:12px;padding:12px">{{ t('documents.picker.noResults') }}</div>
      <div style="max-height:280px;overflow-y:auto;display:flex;flex-direction:column;gap:4px">
        <div *ngFor="let doc of docResults"
             style="display:flex;align-items:center;gap:12px;padding:8px 12px;border:1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface));border-radius:10px;transition:background .1s"
             [style.cursor]="doc._access==='read' ? 'default' : 'pointer'"
             [style.opacity]="doc._access==='read' ? '0.55' : '1'"
             [title]="doc._access==='read' ? t('documents.picker.readOnlyTooltip') : ''"
             [style.background]="isLinked(doc.id)?'color-mix(in srgb, #f0fdf4 var(--tint-mix), var(--surface))':'var(--surface)'"
             (click)="toggleLinkDoc(doc)">
          <span style="font-size:16px"><i class="ei ei-file"></i></span>
          <div style="flex:1;min-width:0"><div style="font-size:12px;font-weight:600;color:var(--gray-700);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{{doc.name}}</div><div style="font-size:10px;color:var(--gray-400)"><span *ngIf="doc.doc_number">#{{doc.doc_number}} · </span>{{doc.doc_type}}</div></div>
          <span *ngIf="doc._access==='read'" style="font-size:12px;color:var(--gray-400)"><i class="ei ei-lock"></i> {{ t('documents.picker.readOnly') }}</span>
          <span *ngIf="doc._access!=='read' && isLinked(doc.id)" style="font-size:12px;font-weight:700;color:oklch(from #16a34a max(l, var(--text-min-l)) c h)">✓ {{ t('documents.picker.added') }}</span>
          <span *ngIf="doc._access!=='read' && !isLinked(doc.id)" style="font-size:12px;color:var(--gray-400)">{{ t('documents.add') }}</span>
        </div>
      </div>
      <div *ngIf="linkDocError" class="lead-note lead-note-err">
        <i class="ei ei-warn"></i> {{linkDocError}}
      </div>
    </div>
    <div class="modal-footer"><button class="btn btn-g" (click)="showDocPicker=false">{{ 'actions.close' | transloco }}</button></div>
  </div>
</div>

<!-- Test Account Modal -->
<div class="modal-overlay" *ngIf="showTestAccount" (click)="closeTestAccountModal()">
  <div class="modal modal-wide" (click)="$event.stopPropagation()" style="width:min(660px,100%)">
    <div class="modal-header">
      <div style="display:flex;flex-direction:column;gap:2px">
        <h3><i class="ei ei-monitor"></i> {{ t('leadDetail.testAccount.title') }}</h3>
        <div style="font-size:12px;color:var(--gray-400);font-weight:400">{{lead?.company}}<span *ngIf="lead?.nip"> · {{ t('leadDetail.fields.nip') }}: {{lead?.nip}}</span></div>
      </div>
      <button class="close-btn" (click)="closeTestAccountModal()" [attr.aria-label]="'actions.close' | transloco">✕</button>
    </div>

    <div class="modal-body" style="gap:20px">

      <!-- Status: konto już założone -->
      <div *ngIf="testAccount?.status==='created'" class="ta-status-ok">
        <span class="ico-tile"><i class="ei ei-check-circle"></i></span>
        <div style="flex:1">
          <div style="font-size:12px;font-weight:700;color:oklch(from #15803d max(l, var(--text-min-l)) c h)">{{ t('leadDetail.testAccount.created') }}</div>
          <div style="font-size:12px;color:oklch(from #16a34a max(l, var(--text-min-l)) c h);font-family:monospace;margin-top:2px">
            {{ t('leadDetail.testAccount.numberLabel') }} {{testAccount!.test_account_number}}
            <span *ngIf="testAccount!.htcd_partner_id" style="color:var(--gray-500)"> · ID HTCD: {{testAccount!.htcd_partner_id}}</span>
          </div>
          <div *ngIf="testAccount!.price_list_url" style="margin-top:4px">
            <a [href]="testAccount!.price_list_url" target="_blank"
               style="font-size:12px;color:oklch(from #2563eb max(l, var(--text-min-l)) c h);text-decoration:underline">
              <i class="ei ei-clipboard"></i> {{ t('leadDetail.testAccount.openPriceList') }}
            </a>
          </div>
          <div style="font-size:10px;color:var(--gray-500);margin-top:2px">{{ t('leadDetail.testAccount.numberHint') }}</div>
        </div>
      </div>

      <!-- Status: błąd poprzedniego wywołania -->
      <div *ngIf="testAccount?.status==='error'" class="ta-status-err">
        <span class="ico-tile ico-tile--warn"><i class="ei ei-warn"></i></span>
        <div>
          <div style="font-size:12px;font-weight:700;color:oklch(from #dc2626 max(l, var(--text-min-l)) c h)">{{ t('leadDetail.testAccount.previousError') }}</div>
          <div style="font-size:12px;color:oklch(from #ef4444 max(l, var(--text-min-l)) c h);margin-top:2px">{{testAccount!.last_error}}</div>
          <div style="font-size:10px;color:var(--gray-500);margin-top:2px">{{ t('leadDetail.testAccount.fixAndRetry') }}</div>
        </div>
      </div>

      <!-- Błąd bieżącego wywołania -->
      <div *ngIf="testAccountError" class="ta-status-err">
        <span class="ico-tile ico-tile--danger"><i class="ei ei-x-circle"></i></span>
        <div style="font-size:12px;color:oklch(from #dc2626 max(l, var(--text-min-l)) c h);font-weight:600">{{testAccountError}}</div>
      </div>

      <!-- Sekcja A: Dane techniczne -->
      <div class="ta-section">
        <div class="ta-section-title">{{ t('leadDetail.testAccount.sections.technical') }}</div>
        <div class="ta-row">
          <label>{{ t('leadDetail.testAccount.fields.subdomain') }} <span class="req">*</span>
            <input [(ngModel)]="taForm.subdomain" [placeholder]="t('leadDetail.testAccount.placeholders.subdomain')" [style.border-color]="taSubmitAttempt&&!taForm.subdomain?'#ef4444':''">
          </label>
          <label>{{ t('leadDetail.testAccount.fields.language') }} <span class="req">*</span>
            <select [(ngModel)]="taForm.language" [style.border-color]="taSubmitAttempt&&!taForm.language?'#ef4444':''">
              <option value="">{{ t('leadDetail.testAccount.choose') }}</option>
              <option value="PL">{{ t('leadDetail.testAccount.languages.pl') }}</option>
              <option value="EN">{{ t('leadDetail.testAccount.languages.en') }}</option>
              <option value="DE">{{ t('leadDetail.testAccount.languages.de') }}</option>
              <option value="RU">{{ t('leadDetail.testAccount.languages.ru') }}</option>
              <option value="RO">{{ t('leadDetail.testAccount.languages.ro') }}</option>
            </select>
          </label>
        </div>
        <div class="ta-row">
          <label>{{ t('leadDetail.testAccount.fields.currency') }} <span class="req">*</span>
            <select [(ngModel)]="taForm.partner_currency" [style.border-color]="taSubmitAttempt&&!taForm.partner_currency?'#ef4444':''">
              <option value="">{{ t('leadDetail.testAccount.choose') }}</option>
              <option value="PLN">PLN</option>
              <option value="EUR">EUR</option>
              <option value="USD">USD</option>
              <option value="GBP">GBP</option>
              <option value="CHF">CHF</option>
            </select>
          </label>
          <label>{{ t('leadDetail.testAccount.fields.country') }} <span class="req">*</span>
            <select [(ngModel)]="taForm.country" [style.border-color]="taSubmitAttempt&&!taForm.country?'#ef4444':''">
              <option value="">{{ t('leadDetail.testAccount.choose') }}</option>
              <option value="PL">{{ t('leadDetail.testAccount.countries.pl') }}</option>
              <option value="DE">{{ t('leadDetail.testAccount.countries.de') }}</option>
              <option value="FR">{{ t('leadDetail.testAccount.countries.fr') }}</option>
              <option value="GB">{{ t('leadDetail.testAccount.countries.gb') }}</option>
              <option value="CZ">{{ t('leadDetail.testAccount.countries.cz') }}</option>
              <option value="SK">{{ t('leadDetail.testAccount.countries.sk') }}</option>
              <option value="HU">{{ t('leadDetail.testAccount.countries.hu') }}</option>
              <option value="RO">{{ t('leadDetail.testAccount.countries.ro') }}</option>
              <option value="UA">{{ t('leadDetail.testAccount.countries.ua') }}</option>
              <option value="RU">{{ t('leadDetail.testAccount.countries.ru') }}</option>
            </select>
          </label>
        </div>
      </div>

      <!-- Sekcja B: Adres rozliczeniowy -->
      <div class="ta-section">
        <div class="ta-section-title">{{ t('leadDetail.testAccount.sections.billing') }}</div>
        <div class="ta-row">
          <label class="full">{{ t('leadDetail.testAccount.fields.street') }} <span class="req">*</span>
            <input [(ngModel)]="taForm.billing_address" [placeholder]="t('leadDetail.testAccount.placeholders.street')" [style.border-color]="taSubmitAttempt&&!taForm.billing_address?'#ef4444':''">
          </label>
        </div>
        <div class="ta-row">
          <label>{{ t('leadDetail.testAccount.fields.zip') }} <span class="req">*</span>
            <input [(ngModel)]="taForm.billing_zip" [placeholder]="t('leadDetail.testAccount.placeholders.zip')" [style.border-color]="taSubmitAttempt&&!taForm.billing_zip?'#ef4444':''">
          </label>
          <label>{{ t('leadDetail.testAccount.fields.city') }} <span class="req">*</span>
            <input [(ngModel)]="taForm.billing_city" [placeholder]="t('leadDetail.testAccount.placeholders.city')" [style.border-color]="taSubmitAttempt&&!taForm.billing_city?'#ef4444':''">
          </label>
        </div>
        <div class="ta-row">
          <label>{{ t('leadDetail.testAccount.fields.billingCountry') }} <span class="req">*</span>
            <select [(ngModel)]="taForm.billing_country" [style.border-color]="taSubmitAttempt&&!taForm.billing_country?'#ef4444':''">
              <option value="">{{ t('leadDetail.testAccount.choose') }}</option>
              <option value="PL">{{ t('leadDetail.testAccount.countries.pl') }}</option>
              <option value="DE">{{ t('leadDetail.testAccount.countries.de') }}</option>
              <option value="FR">{{ t('leadDetail.testAccount.countries.fr') }}</option>
              <option value="GB">{{ t('leadDetail.testAccount.countries.gb') }}</option>
              <option value="CZ">{{ t('leadDetail.testAccount.countries.cz') }}</option>
              <option value="SK">{{ t('leadDetail.testAccount.countries.sk') }}</option>
              <option value="HU">{{ t('leadDetail.testAccount.countries.hu') }}</option>
              <option value="RO">{{ t('leadDetail.testAccount.countries.ro') }}</option>
              <option value="UA">{{ t('leadDetail.testAccount.countries.ua') }}</option>
              <option value="RU">{{ t('leadDetail.testAccount.countries.ru') }}</option>
            </select>
          </label>
          <label>{{ t('leadDetail.testAccount.fields.billingEmail') }} <span class="req">*</span>
            <input [(ngModel)]="taForm.billing_email_address" type="email" [placeholder]="t('leadDetail.testAccount.placeholders.billingEmail')" [style.border-color]="taSubmitAttempt&&!taForm.billing_email_address?'#ef4444':''">
          </label>
        </div>
      </div>

      <!-- Sekcja C: Administrator konta -->
      <div class="ta-section">
        <div class="ta-section-title">{{ t('leadDetail.testAccount.sections.admin') }}</div>
        <div class="ta-row">
          <label>{{ t('leadDetail.testAccount.fields.firstName') }} <span class="req">*</span>
            <input [(ngModel)]="taForm.admin_first_name" [placeholder]="t('leadDetail.testAccount.placeholders.firstName')" [style.border-color]="taSubmitAttempt&&!taForm.admin_first_name?'#ef4444':''">
          </label>
          <label>{{ t('leadDetail.testAccount.fields.lastName') }} <span class="req">*</span>
            <input [(ngModel)]="taForm.admin_last_name" [placeholder]="t('leadDetail.testAccount.placeholders.lastName')" [style.border-color]="taSubmitAttempt&&!taForm.admin_last_name?'#ef4444':''">
          </label>
        </div>
        <div class="ta-row">
          <label class="full">{{ t('leadDetail.testAccount.fields.adminEmail') }} <span class="req">*</span>
            <input [(ngModel)]="taForm.admin_email" type="email" [placeholder]="t('leadDetail.testAccount.placeholders.adminEmail')" [style.border-color]="taSubmitAttempt&&!taForm.admin_email?'#ef4444':''">
          </label>
        </div>
      </div>

    </div>

    <div class="modal-footer">
      <button class="btn btn-g" (click)="closeTestAccountModal()">{{ 'actions.cancel' | transloco }}</button>
      <button class="btn btn-p" (click)="submitTestAccount()" [disabled]="submittingTestAccount" style="min-width:180px">
        <span *ngIf="!submittingTestAccount"><i class="ei ei-monitor"></i> {{testAccount?.status==='created' ? t('leadDetail.testAccount.retry') : t('leadDetail.testAccount.create')}}</span>
        <span *ngIf="submittingTestAccount"><i class="ei ei-hourglass"></i> {{ t('leadDetail.testAccount.creating') }}</span>
      </button>
    </div>
  </div>
</div>

<!-- Hold dialog -->
<div class="modal-overlay" *ngIf="showHoldModal" (click)="showHoldModal=false">
  <div class="modal" (click)="$event.stopPropagation()">
    <h3>⏸️ {{ lead?.hold_active ? t('leadDetail.hold.edit') : t('leadDetail.hold.set') }}</h3>
    <p style="margin-bottom:16px">{{ t('leadDetail.hold.introBefore') }} <strong>{{lead?.company}}</strong> {{ t('leadDetail.hold.introAfter') }}</p>
    <div style="display:flex;flex-direction:column;gap:12px;margin-bottom:8px">
      <label style="font-size:14px;color:var(--gray-700);display:flex;flex-direction:column;gap:4px">
        {{ t('leadDetail.hold.reason') }}
        <select [(ngModel)]="holdForm.reason" class="fsel"
                [style.border-color]="holdSubmitted && !holdForm.reason ? '#ef4444' : ''">
          <option value="" disabled>{{ t('leadDetail.edit.chooseReason') }}</option>
          <option *ngFor="let r of holdReasons" [value]="r">{{r | tenantLabel:'holdReasons'}}</option>
        </select>
        <span *ngIf="holdSubmitted && !holdForm.reason" style="font-size:12px;color:oklch(from #ef4444 max(l, var(--text-min-l)) c h)">{{ t('leadDetail.hold.reasonRequired') }}</span>
      </label>
      <label style="font-size:14px;color:var(--gray-700);display:flex;flex-direction:column;gap:4px">
        {{ t('leadDetail.hold.activeUntil') }}
        <input type="date" class="fi" [(ngModel)]="holdForm.until" [min]="todayStr"
               [style.border-color]="holdSubmitted && !holdForm.until ? '#ef4444' : ''">
        <span *ngIf="holdSubmitted && !holdForm.until" style="font-size:14px;color:oklch(from #ef4444 max(l, var(--text-min-l)) c h)">{{ t('leadDetail.hold.dateRequired') }}</span>
      </label>
    </div>
    <div *ngIf="holdError" style="font-size:12px;color:oklch(from #ef4444 max(l, var(--text-min-l)) c h);margin-bottom:8px">{{holdError}}</div>
    <div class="modal-actions" style="justify-content:space-between">
      <button *ngIf="lead?.hold_active" class="btn btn-d" (click)="cancelHold()" [disabled]="holdSaving">{{ t('leadDetail.hold.remove') }}</button>
      <span *ngIf="!lead?.hold_active"></span>
      <div style="display:flex;gap:8px">
        <button class="btn btn-g" (click)="showHoldModal=false">{{ 'actions.cancel' | transloco }}</button>
        <button class="btn btn-p" (click)="saveHold()" [disabled]="holdSaving">{{holdSaving ? '…' : (lead?.hold_active ? ('actions.save' | transloco) : '⏸️ ' + t('leadDetail.hold.set'))}}</button>
      </div>
    </div>
  </div>
</div>

<!-- Rozpocznij onboarding dialog -->
<div class="modal-overlay" *ngIf="showConvert" (click)="showConvert=false">
  <div class="modal" (click)="$event.stopPropagation()">
    <h3><i class="ei ei-play"></i> {{ t('leadDetail.onboarding.start') }}</h3>
    <p style="margin-bottom:16px">{{ t('leadDetail.onboarding.introBefore') }} <strong>{{lead?.company}}</strong> {{ t('leadDetail.onboarding.introAfter') }}</p>
    <div style="display:flex;flex-direction:column;gap:12px;margin-bottom:16px">
      <label style="font-size:14px;color:var(--gray-700);display:flex;flex-direction:column;gap:4px">
        {{ t('leadDetail.onboarding.contractValue') }}
        <input type="number" min="0" step="1000" class="fi"
               [(ngModel)]="convertForm.contract_value"
               [placeholder]="t('leadDetail.onboarding.contractValuePlaceholder')">
      </label>
      <label style="font-size:14px;color:var(--gray-700);display:flex;flex-direction:column;gap:4px">
        {{ t('leadDetail.onboarding.contractSigned') }}
        <input type="date" class="fi"
               [(ngModel)]="convertForm.contract_signed">
      </label>
    </div>
    <div class="modal-actions">
      <button class="btn btn-g" (click)="showConvert=false">{{ 'actions.cancel' | transloco }}</button>
      <button class="btn btn-p" (click)="convertLead()" [disabled]="converting">@if (!converting) {<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 15c-1.5 1.3-2 4-2 6 2 0 4.7-.5 6-2"/><path d="M9 18l-3-3c1-4 4-9 10-11 1 0 2 0 3 1 1 1 1 2 1 3-2 6-7 9-11 10z"/><circle cx="15" cy="9" r="1.6"/><path d="M8 12H4l2-3h4M12 16v4l3-2v-4"/></svg>}{{converting?'…':t('leadDetail.onboarding.start')}}</button>
    </div>
  </div>
</div>

<!-- �?�? MODAL SZCZEGÓ�?ÓW AKTYWNOŚCI (Lead) �?�? -->
<div *ngIf="selectedAct" style="position:fixed;inset:0;background:rgba(0,0,0,.35);z-index:400;display:flex;align-items:center;justify-content:center;padding:20px" (click)="closeActModal()">
  <div style="background:var(--surface);border-radius:12px;width:min(520px,100%);max-height:85vh;overflow-y:auto;box-shadow:var(--shadow-lg);display:flex;flex-direction:column" (click)="$event.stopPropagation()">
    <!-- Nagłówek -->
    <div style="padding:16px 24px;border-bottom:1px solid var(--gray-100);display:flex;align-items:center;gap:8px;position:sticky;top:0;background:var(--surface);z-index:1">
      <span style="font-size:12px;font-weight:600;color:var(--gray-500)">{{actTypeName(selectedAct.type)}}</span>
      <span class="act-status-badge act-status-{{selectedAct.status||'new'}}">{{actStatusLabel(selectedAct.status||'new')}}</span>
      <span style="flex:1"></span>
      <button *ngIf="!actModalEditMode && canEditActivity(selectedAct)" class="btn btn-g btn-sm" (click)="startEditActModal()"><i class="ei ei-pencil"></i> {{ t('activity.modal.edit') }}</button>
      <button class="close-btn" (click)="closeActModal()" [attr.aria-label]="'actions.close' | transloco">✕</button>
    </div>
    <!-- Widok -->
    <div *ngIf="!actModalEditMode" style="padding:20px 24px;display:flex;flex-direction:column;gap:12px">
      <div style="font-family:'Sora',sans-serif;font-size:16px;font-weight:700;color:var(--gray-800)">{{selectedAct.title}}</div>
      <div *ngIf="selectedAct.activity_at" style="display:flex;gap:12px;font-size:14px;align-items:flex-start">
        <span class="act-modal-lbl"><i class="ei ei-calendar"></i> {{ t('activity.modal.dateTime') }}</span>
        <span>{{selectedAct.activity_at | date:'d MMM y, HH:mm'}}</span>
      </div>
      <div *ngIf="selectedAct.assigned_to_name" style="display:flex;gap:12px;font-size:14px;align-items:flex-start">
        <span class="act-modal-lbl"><i class="ei ei-user"></i> {{ t('activity.modal.assignedTo') }}</span>
        <span>{{selectedAct.assigned_to_name}}</span>
      </div>
      <div *ngIf="selectedAct.created_by_name" style="display:flex;gap:12px;font-size:14px;align-items:flex-start">
        <span class="act-modal-lbl"><i class="ei ei-pencil"></i> {{ t('activity.modal.addedBy') }}</span>
        <span>{{selectedAct.created_by_name}}</span>
      </div>
      <div *ngIf="selectedAct.meeting_location" style="display:flex;gap:12px;font-size:14px">
        <span class="act-modal-lbl"><i class="ei ei-map-pin"></i> {{ t('meetings.location') }}</span>
        <span>{{selectedAct.meeting_location}}</span>
      </div>
      <div *ngIf="selectedAct.participants" style="display:flex;gap:12px;font-size:14px">
        <span class="act-modal-lbl"><i class="ei ei-users"></i> {{ t('meetings.participants') }}</span>
        <span style="word-break:break-all">{{selectedAct.participants}}</span>
      </div>
      <div *ngIf="selectedAct.body" style="display:flex;gap:12px;font-size:14px;align-items:flex-start">
        <span class="act-modal-lbl"><i class="ei ei-note"></i> {{ t('activity.modal.description') }}</span>
        <span style="white-space:pre-line">{{selectedAct.body}}</span>
      </div>
      <wt-entity-attachments *ngIf="selectedAct.type==='task' || selectedAct.type==='note'" sourceType="lead-activity" [sourceId]="selectedAct.id"></wt-entity-attachments>
      <div *ngIf="selectedAct.close_comment" style="display:flex;gap:12px;font-size:14px">
        <span class="act-modal-lbl"><i class="ei ei-message"></i> {{ t('activity.modal.comment') }}</span>
        <span style="font-style:italic">{{selectedAct.close_comment}}</span>
      </div>
      <!-- Zamknij — tylko dla zadań, bez komentarza -->
      <div *ngIf="selectedAct.type==='task' && selectedAct.status !== 'closed' && canEditActivity(selectedAct)" style="margin-top:4px;display:flex;justify-content:flex-end">
        <button class="btn btn-p" (click)="confirmCloseActModal()" [disabled]="savingActivity">{{savingActivity ? '…' : '✓ ' + t('activity.card.closeTask')}}</button>
      </div>
    </div>
    <!-- Edycja -->
    <div *ngIf="actModalEditMode" style="padding:20px 24px;display:flex;flex-direction:column;gap:12px">
      <div style="display:flex;flex-direction:column;gap:4px">
        <label style="font-size:12px;font-weight:600;color:var(--gray-700)">{{ t('activity.modal.type') }}</label>
        <select [(ngModel)]="actEditForm.type" class="act-sel">
          <option value="task">{{ t('labels.activityTypes.task') }}</option>
          <option value="call">{{ t('labels.activityTypes.call') }}</option>
          <option value="meeting">{{ t('labels.activityTypes.meeting') }}</option>
          <option value="note">{{ t('labels.activityTypes.note') }}</option>
          <option value="doc_sent">{{ t('labels.activityTypes.doc_sent') }}</option>
          <option value="training">{{ t('labels.activityTypes.training') }}</option>
          <option value="qbr">{{ t('labels.activityTypes.qbr') }}</option>
          <option value="opportunity">{{ t('labels.activityTypes.opportunity') }}</option>
        </select>
      </div>
      <div style="display:flex;flex-direction:column;gap:4px">
        <label style="font-size:12px;font-weight:600;color:var(--gray-700)">{{ t('activity.modal.title') }} <span class="req">*</span></label>
        <input [(ngModel)]="actEditForm.title" class="act-input" [class.fi-err]="actEditSubmitted && !actEditForm.title?.trim()">
        @if (actEditSubmitted && !actEditForm.title?.trim()) { <span class="ferr">{{ t('fieldErrors.title') }}</span> }
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
        <div style="display:flex;flex-direction:column;gap:4px">
          <label style="font-size:12px;font-weight:600;color:var(--gray-700)">{{ t('activity.form.dateTime') }}</label>
          <input type="datetime-local" [(ngModel)]="actEditForm.activity_at" class="act-input">
        </div>
        <div style="display:flex;flex-direction:column;gap:4px">
          <label style="font-size:12px;font-weight:600;color:var(--gray-700)">{{ t('activity.modal.assignToSalesperson') }}</label>
          <select [(ngModel)]="actEditForm.assigned_to" class="act-sel">
            <option value="">{{ t('activity.modal.unassigned') }}</option>
            <option *ngFor="let u of crmUsers" [value]="u.id">{{u.display_name}}</option>
          </select>
        </div>
      </div>
      <ng-container *ngIf="actEditForm.type === 'meeting'">
        <div style="display:flex;flex-direction:column;gap:4px">
          <label style="font-size:12px;font-weight:600;color:var(--gray-700)">{{ t('meetings.meetingLocation') }}</label>
          <input [(ngModel)]="actEditForm.meeting_location" class="act-input">
        </div>
        <div style="display:flex;flex-direction:column;gap:4px">
          <label style="font-size:12px;font-weight:600;color:var(--gray-700)">{{ t('meetings.participants') }}</label>
          <input [(ngModel)]="actEditForm.participants" class="act-input" [placeholder]="t('meetings.participantsHint')">
        </div>
      </ng-container>
      <div style="display:flex;flex-direction:column;gap:4px">
        <label style="font-size:12px;font-weight:600;color:var(--gray-700)">{{ t('activity.modal.descriptionNotes') }}</label>
        <textarea [(ngModel)]="actEditForm.body" rows="4" class="act-input" style="resize:vertical"></textarea>
      </div>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:4px">
        @if (actEditSubmitted) { <wt-form-error-summary [count]="actEditForm.title?.trim() ? 0 : 1" /> }
        <button class="btn btn-g" (click)="actModalEditMode=false">{{ 'actions.cancel' | transloco }}</button>
        <button class="btn btn-p" (click)="saveEditActivityModal()" [disabled]="savingActivity">{{savingActivity ? '…' : t('activity.modal.saveChanges')}}</button>
      </div>
    </div>
  </div>
</div>

<!-- Symulator połączenia telefonicznego (tryb szkoleniowy) -->
<wt-phone-call-simulator
  *ngIf="phoneSimulatorActive && lead"
  [leadId]="lead.id"
  [phoneNumber]="lead.phone || ''"
  [contactName]="lead.contact_name || ''"
  (closed)="onPhoneSimulatorClosed()">
</wt-phone-call-simulator>
</ng-container>
  `,
  styles: [`
    :host { display:flex; flex-direction:column; flex:1; overflow:hidden; height:100%; }
    @media (max-width:1279px) { :host { overflow-y:auto; overflow-x:hidden; } }
    .hdr-btn { position:relative; box-sizing:border-box; height:32px; padding:0 12px !important; font-size:12px !important; border-radius:10px !important; }
    .hdr-btn:has(> svg:first-child) { padding-left:10px !important; }
    .hdr-btn.btn-quiet { gap:6px !important; }
    .lead-card { background:var(--surface); border-radius:12px; box-shadow:var(--shadow-sm); overflow:hidden; }
    .side-box { background:var(--surface); border-radius:14px; box-shadow:var(--shadow-sm); padding:16px; flex-shrink:0; }
    .side-box-title { font-size:12px; font-weight:700; text-transform:uppercase; letter-spacing:.5px; color:var(--gray-800); margin-bottom:12px; display:flex; align-items:center; gap:6px; }
    .side-box-title svg { color:inherit; }
    .lead-form-box { background:var(--gray-50); border-radius:12px; padding:16px; display:flex; flex-direction:column; gap:12px; }
    .conv-card { background:var(--surface); border-radius:14px; box-shadow:var(--shadow-sm); overflow:hidden; flex-shrink:0; }
    .conv-ic { width:16px; height:16px; color:var(--gray-500); }
    .comm-ic { width:16px; height:16px; color: var(--orange-text); }
    .file-chip { display:inline-flex; align-items:center; gap:4px; background:color-mix(in srgb, #eff6ff var(--tint-mix), var(--surface)); color:oklch(from #1d4ed8 max(l, var(--text-min-l)) c h); border-radius:12px; padding:2px 8px; font-size:12px; border:var(--pill-border); }
    .file-chip button { background:none; border:none; cursor:pointer; color:var(--gray-400); font-size:12px; padding:0; }
    .file-chip button:hover { color:oklch(from #dc2626 max(l, var(--text-min-l)) c h); }
    button.info-icon-btn:not([data-n1]):not([data-n2]) { width:24px; height:24px; padding:0; margin-left:2px; border:none; border-radius:6px; background:none; box-shadow:none; color:var(--gray-500); cursor:pointer; display:inline-flex; align-items:center; justify-content:center; flex-shrink:0; }
    button.info-icon-btn:not([data-n1]):not([data-n2]):hover { background:var(--orange-pale); color:var(--orange-text); }
    button.info-icon-btn svg.ic { width:16px; height:16px; }
    .info-icon-btn { background:none; border:none; cursor:pointer; color:var(--gray-400); padding:0 4px; display:inline-flex; align-items:center; }
    .info-icon-btn:hover { color: var(--orange-text); }
    .act-modal-lbl { color:var(--gray-400); font-size:12px; min-width:100px; flex-shrink:0; display:inline-flex; align-items:center; gap:4px; }
    .ic-spin { animation:lead-spin 1s linear infinite; }
    @keyframes lead-spin { to { transform:rotate(360deg); } }
    .ta-badge-ok { background:#16a34a; color:white; border-radius:10px; font-size:10px; font-weight:700; padding:0 4px; line-height:15px; display:inline-block; margin-left:2px; border:var(--pill-border); }
    .ta-badge-err { background:#ef4444; color:white; border-radius:10px; font-size:10px; font-weight:700; padding:0 4px; line-height:15px; display:inline-block; margin-left:2px; border:var(--pill-border); }
    .ta-section { display:flex; flex-direction:column; gap:12px; }
    .ta-section-title { font-size:10px; font-weight:700; text-transform:uppercase; letter-spacing:.6px; color:var(--gray-400); padding-bottom:4px; border-bottom:1px solid var(--gray-100); }
    .ta-row { display:grid; grid-template-columns:1fr 1fr; gap:12px; }
    .ta-row label { display:flex; flex-direction:column; gap:4px; font-size:12px; font-weight:600; color:var(--gray-700); }
    .ta-row label.full { grid-column:1/-1; }
    .ta-row label input, .ta-row label select { border:1.5px solid var(--gray-200); border-radius:10px; padding:8px 12px; font-size:14px; outline:none; font-family:inherit; background:var(--surface); color:var(--gray-800); transition:border-color .15s; }
    .ta-row label input:focus, .ta-row label select:focus { border-color:var(--orange); box-shadow:var(--ring-field); }
    .ta-status-ok  { background:color-mix(in srgb, #f0fdf4 var(--tint-mix), var(--surface)); border-radius:12px; padding:12px 16px; display:flex; align-items:center; gap:12px; }
    .ta-status-err { background:color-mix(in srgb, #fef2f2 var(--tint-mix), var(--surface)); border-radius:12px; padding:12px 16px; display:flex; align-items:center; gap:12px; }
    .email-badge { background:color-mix(in srgb, #FEE2E2 var(--tint-mix), var(--surface)); color:oklch(from #B91C1C max(l, var(--text-min-l)) c h); border-radius:999px; font-size:12px; font-weight:600; min-width:20px; height:20px; padding:0 6px; line-height:1; display:inline-flex; align-items:center; justify-content:center; font-variant-numeric:tabular-nums; border:var(--pill-border); }
    .info-section { margin-bottom:16px; padding-bottom:14px; border-bottom:1px solid var(--gray-100); }
    .info-section:last-child { border-bottom:none; }
    .info-section-title { font-size:10px; font-weight:700; text-transform:uppercase; letter-spacing:.5px; color:var(--gray-400); margin-bottom:8px; display:flex; align-items:center; gap:4px; }
    .info-kv { font-size:12px; }
    .val { font-weight:500; font-variant-numeric:tabular-nums; }
    /* E-mail, phone and website stay on one line; a long one ends with … (full text on hover). */
    .val-line { display:flex; align-items:center; gap:4px; min-width:0; }
    .val-line .link { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .info-icon-btn { height:20px; }
    .info-icon-btn svg.ic { vertical-align:0; }
    .val.fw { font-weight:600; }
    .link { color: var(--orange-text); text-decoration:none; }
    .link:hover { text-decoration:underline; }
    .tabs > .tab-btn { flex:0 0 auto; padding:10px 12px; white-space:nowrap; display:inline-flex; align-items:center; gap:4px; }
    /* Kolory etapu idą inline z LeadStagesService — etapy są konfigurowalne,
       więc etap dodany przez tenanta nie miałby tu swojej klasy. */
    /* inline-block: w wąskiej kolumnie dwuwyrazowa nazwa etapu zawija się wewnątrz jednej pastylki,
       a nie rozpada na dwie osobne ramki. */
    .stage-badge { display:inline-block; padding:2px 8px; border-radius:10px; font-size:12px; font-weight:700; }
    .stage-btn { display:flex; align-items:center; gap:8px; padding:8px 12px; border:1px solid var(--gray-200); border-radius:10px; background:var(--surface); font-size:12px; cursor:pointer; transition:all .15s; text-align:left; width:100%; }
    .stage-btn:hover:not(:disabled) { background:var(--orange-pale); border-color:var(--orange); }
    .stage-btn.active { background:var(--orange-pale); border-color:var(--orange); color:var(--orange-dark); font-weight:600; }
    .stage-btn:disabled { cursor:default; }
    .stage-dot { width:8px; height:8px; border-radius:50%; flex-shrink:0; }
    .comm-btn { display:flex; align-items:center; gap:12px; padding:8px 12px; border:1px solid var(--gray-200); border-radius:10px; background:var(--surface); cursor:pointer; width:100%; transition:background .15s, border-color .15s; font-family:inherit; color:var(--gray-800); }
    .comm-btn:hover:not(:disabled) { background:var(--orange-pale); border-color:var(--orange); }
    .comm-btn:disabled { opacity:.5; cursor:not-allowed; }
    .act-item { display:flex; gap:12px; padding:12px 0; border-bottom:1px solid var(--gray-100); transition:background .1s; border-radius:8px; }
    .act-item:last-child { border-bottom:none; }
    .act-item:hover { background:color-mix(in srgb, #f0fdf4 var(--tint-mix), var(--surface)); }
    .act-item.act-closed { opacity:.6; }
    .act-item.act-overdue { border-left:3px solid #ef4444; padding-left:8px; }
    .act-item.act-today { border-left:3px solid var(--orange-strong); padding-left:8px; }
    /* Cienka obwódka: biały kafelek na białym panelu odcinał się samym cieniem i ginął w tle. */
    .act-card { background:var(--surface); border:1px solid var(--gray-200); border-radius:14px; box-shadow:var(--shadow-sm); padding:12px 16px; margin-bottom:12px; position:relative; transition:box-shadow .15s; flex-shrink:0; }
    .act-card:hover { box-shadow:0 7px 18px rgba(0,0,0,0.099); }
    .act-card.act-card-editable { cursor:pointer; }
    .act-card.act-card-closed { opacity:.65; }
    .act-card.act-card-overdue { border-left:3px solid #ef4444; }
    .act-card.act-card-today { border-left:3px solid var(--orange-strong); }
    .act-card-body { margin-top:4px; font-size:12px; color:var(--gray-500); overflow-wrap:break-word; }
    .act-body-clamp { display:-webkit-box; -webkit-line-clamp:7; -webkit-box-orient:vertical; overflow:hidden; }
    .act-expand-btn { background:none; border:none; cursor:pointer; font-size:10px; color:var(--orange-text); padding:2px 0; font-weight:600; display:inline-flex; align-items:center; gap:4px; }
    .act-type-name { font-size:12px; font-weight:600; color:var(--gray-700); }
    .act-card-controls { display:flex; gap:4px; margin-top:8px; opacity:0; transition:opacity .15s; }
    .act-card:hover .act-card-controls { opacity:1; }
    .act-status-badge { font-size:10px; font-weight:700; padding:1px 8px; border-radius:9px; white-space:nowrap; }
    .act-status-new { background:var(--gray-100); color:var(--gray-700); }
    .act-status-open { background:color-mix(in srgb, #dbeafe var(--tint-mix), var(--surface)); color:oklch(from #1e40af max(l, var(--text-min-l)) c h); }
    .act-status-closed { background:color-mix(in srgb, #dcfce7 var(--tint-mix), var(--surface)); color:oklch(from #166534 max(l, var(--text-min-l)) c h); }
    .priority-badge { font-size:10px; font-weight:700; padding:1px 6px; border-radius:4px; white-space:nowrap; text-transform:uppercase; }
    .priority-asap { background:color-mix(in srgb, #fee2e2 var(--tint-mix), var(--surface)); color:oklch(from #991b1b max(l, var(--text-min-l)) c h); }
    .priority-important { background:color-mix(in srgb, #ffedd5 var(--tint-mix), var(--surface)); color:oklch(from #c2410c max(l, var(--text-min-l)) c h); }
    .priority-medium { background:color-mix(in srgb, #fef9c3 var(--tint-mix), var(--surface)); color:oklch(from #854d0e max(l, var(--text-min-l)) c h); }
    .priority-low { background:color-mix(in srgb, #dbeafe var(--tint-mix), var(--surface)); color:oklch(from #1e40af max(l, var(--text-min-l)) c h); }
    .act-type-icon { font-size:18px; flex-shrink:0; }
    .act-body { flex:1; }
    .act-body strong { font-size:12px; }
    .act-meta { font-size:10px; color:var(--gray-400); margin-top:1px; }
    .act-text { font-size:12px; color:var(--gray-500); margin-top:2px; white-space:pre-line; }
    .act-edit-form { display:flex; flex-direction:column; gap:6px; }
    .act-controls { display:flex; gap:4px; align-self:flex-start; opacity:0; transition:opacity .15s; }
    .act-item:hover .act-controls { opacity:1; }
    .act-ctrl-btn { background:none; border:none; cursor:pointer; font-size:12px; padding:4px 8px; border-radius:8px; color:var(--gray-400); display:inline-flex; align-items:center; justify-content:center; font-family:inherit; }
    .act-ctrl-btn:hover { background:var(--gray-100); color:var(--gray-700); }
    .act-ctrl-btn.del { color:oklch(from #dc2626 max(l, var(--text-min-l)) c h); opacity:.7; }
    .act-ctrl-btn.del:hover { background:color-mix(in srgb, #fef2f2 var(--tint-mix), var(--surface)); color:oklch(from #dc2626 max(l, var(--text-min-l)) c h); opacity:1; }
    .task-actions-row { display:flex; gap:8px; margin-top:8px; }
    .act-sel, .act-input { border:1.5px solid var(--gray-200); border-radius:10px; padding:8px 12px; font-size:12px; font-family:inherit; outline:none; background:var(--surface); color:var(--gray-800); transition:border-color .15s; box-sizing:border-box; }
    .act-sel { cursor:pointer; }
    .act-input { resize:vertical; }
    .act-sel:focus, .act-input:focus { border-color:var(--orange); box-shadow:var(--ring-field); }
    .empty-act { color:var(--gray-400); font-size:12px; text-align:center; padding:24px 0; }
    .wa-body-clamp { display:-webkit-box; -webkit-line-clamp:5; -webkit-box-orient:vertical; overflow:hidden; }
    .wa-expand-btn { background:none; border:none; cursor:pointer; font-size:10px; color:var(--orange-text); padding:2px 0; font-weight:600; margin-top:4px; }
    .wa-mode-switch { display:inline-flex; align-self:flex-start; gap:6px; }
    .wa-window-hint { font-size:12px; color:oklch(from #92400e max(l, var(--text-min-l)) c h); background:color-mix(in srgb, #fffbeb var(--tint-mix), var(--surface)); border-radius:10px; padding:8px 12px; }
    .wa-window-note { font-size:12px; color:oklch(from #92400e max(l, var(--text-min-l)) c h); }
    .wa-failed { font-size:10px; font-weight:700; color:oklch(from #b91c1c max(l, var(--text-min-l)) c h); background:color-mix(in srgb, #fef2f2 var(--tint-mix), var(--surface)); border-radius:6px; padding:1px 6px; }
    .participant-input-wrap { position:relative; }
    .participant-chips { display:flex;flex-wrap:wrap;gap:4px;align-items:center;border:1.5px solid var(--gray-200);border-radius:10px;padding:4px 8px;min-height:36px;background:var(--surface);position:relative;box-sizing:border-box; }
    .participant-chips:focus-within { border-color:var(--orange); box-shadow:var(--ring-field); }
    .suggest-dropdown { position:absolute; top:100%; left:0; margin-top:4px; background:var(--surface); border:1px solid var(--gray-200); border-radius:12px; box-shadow:var(--shadow); z-index:100; min-width:240px; max-height:180px; overflow-y:auto; }
    .suggest-item { padding:8px 12px; font-size:12px; cursor:pointer; display:flex; align-items:center; gap:4px; }
    .suggest-item:hover { background:var(--gray-100); }
    .participant-chip { display:inline-flex;align-items:center;gap:4px;background:color-mix(in srgb, #eff6ff var(--tint-mix), var(--surface));color:oklch(from #1d4ed8 max(l, var(--text-min-l)) c h);border-radius:12px;padding:1px 8px;font-size:12px; border:var(--pill-border); }
    .participant-chip button { background:none;border:none;cursor:pointer;color:var(--gray-400);font-size:12px;padding:0;line-height:1; }
    .participant-input { border:none;outline:none;font-size:12px;min-width:100px;flex:1;font-family:inherit; }
    .suggestions-dropdown { position:absolute;top:100%;left:0;right:0;z-index:100;background:var(--surface);border:1px solid var(--gray-200);border-radius:12px;box-shadow:var(--shadow);max-height:160px;overflow-y:auto;margin-top:4px; }
    .suggestion-item { padding:8px 12px;font-size:12px;cursor:pointer; }
    .suggestion-item:hover { background:var(--gray-50); }
    .hist-item { display:flex; gap:10px; padding:10px 0; border-bottom:1px solid var(--gray-100); align-items:flex-start; }
    .hist-item:last-child { border-bottom:none; }
    .hist-dot { width:8px; height:8px; border-radius:50%; margin-top:4px; flex-shrink:0; }
    .modal-overlay { position:fixed; inset:0; background:rgba(0,0,0,.4); display:flex; align-items:center; justify-content:center; z-index:200; padding:16px; }
    .modal { background:var(--surface); border-radius:14px; padding:24px; width:380px; display:flex; flex-direction:column; gap:12px; }
    .modal h3 { margin:0; font-size:16px; font-weight:700; display:flex; align-items:center; gap:8px; }
    .modal h3 svg.ic { width:18px; height:18px; color: var(--orange-text); }
    .modal p { margin:0; font-size:12px; color:var(--gray-500); }
    .modal label { display:flex; flex-direction:column; gap:4px; font-size:12px; font-weight:600; }
    .modal input:not([type=checkbox]):not([type=file]) { border:1.5px solid var(--gray-200); border-radius:10px; padding:8px 12px; font-size:14px; outline:none; font-family:inherit; background:var(--surface); color:var(--gray-800); transition:border-color .15s; }
    .modal input:not([type=checkbox]):not([type=file]):focus { border-color:var(--orange); box-shadow:var(--ring-field); }
    .modal .participant-chips input.participant-input { border:none; padding:0; box-shadow:none; }
    .modal-actions { display:flex; gap:8px; justify-content:flex-end; margin-top:4px; }
    .modal-wide { width:min(700px,100%); max-height:86vh; overflow-y:auto; padding:0; gap:0; }
    .modal-header { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:20px 24px 16px; border-bottom:1px solid var(--gray-100); position:sticky; top:0; background:var(--surface); z-index:1; }
    .modal-header h3 { margin:0; font-size:16px; font-weight:700; }
    .close-btn { background:none; border:none; font-size:18px; line-height:1; padding:4px; color:var(--gray-400); cursor:pointer; border-radius:8px; }
    .close-btn:hover { color:var(--gray-700); background:var(--gray-100); }
    .modal-body { padding:20px 24px; display:flex; flex-direction:column; gap:16px; }
    .modal-footer { padding:16px 24px; border-top:1px solid var(--gray-100); display:flex; justify-content:flex-end; gap:8px; position:sticky; bottom:0; background:var(--surface); }
    .edit-section { display:flex; flex-direction:column; gap:12px; }
    .edit-section-title { font-size:12px; font-weight:700; text-transform:uppercase; letter-spacing:.6px; color:var(--gray-400); }
    .edit-row { display:grid; grid-template-columns:1fr 1fr; gap:12px; }
    .edit-row label { display:flex; flex-direction:column; gap:4px; font-size:12px; font-weight:600; color:var(--gray-700); }
    .edit-row label.full { grid-column:1/-1; }
    .edit-row label input:not([type=checkbox]), .edit-row label select { border:1.5px solid var(--gray-200); border-radius:10px; padding:8px 12px; font-size:14px; outline:none; font-family:inherit; background:var(--surface); color:var(--gray-800); transition:border-color .15s; }
    .edit-row label input:not([type=checkbox]):focus, .edit-row label select:focus { border-color:var(--orange); box-shadow:var(--ring-field); }
    .edit-textarea { width:100%; border:1.5px solid var(--gray-200); border-radius:10px; padding:8px 12px; font-size:14px; font-family:inherit; resize:vertical; outline:none; box-sizing:border-box; color:var(--gray-800); }
    .edit-textarea:focus { border-color:var(--orange); box-shadow:var(--ring-field); }
    .check-label { flex-direction:row !important; align-items:center; gap:8px !important; font-size:12px !important; font-weight:400 !important; cursor:pointer; }
    .check-label input { width:auto; }
    .hot-chip { height:36px !important; font-size:14px !important; padding:0 14px !important; justify-self:start; }
    .att-chip { position:relative; display:inline-flex; align-items:center; gap:4px; border-radius:8px; padding:2px 8px; font-size:10px; cursor:default; user-select:none; }
    .att-chip::after { content:''; position:absolute; top:100%; left:0; right:0; height:6px; }
    .att-chip-actions { display:none; position:absolute; top:calc(100% + 2px); left:0; background:var(--surface); border:1px solid var(--gray-200); border-radius:10px; box-shadow:var(--shadow); padding:4px; gap:4px; z-index:30; white-space:nowrap; align-items:center; min-width:max-content; }
    .att-chip:hover .att-chip-actions, .att-chip:focus-within .att-chip-actions { display:flex; }
    .att-chip-actions:hover { display:flex; }
    .att-action-btn { background:none; border:none; cursor:pointer; padding:4px 12px; border-radius:6px; font-size:12px; white-space:nowrap; font-family:inherit; }
    .att-action-btn:hover { background:var(--gray-100); }
    .att-action-btn.dl { color:oklch(from #1d4ed8 max(l, var(--text-min-l)) c h); }
    .att-action-btn.view { color:var(--gray-700); }
    .stepper-slot { height:18px; display:flex; align-items:center; justify-content:center; }
    .stepper-dot { box-sizing:border-box;width:14px;height:14px;border-radius:50%;background:var(--gray-300);border:2px solid var(--gray-300);transition:background .2s,border-color .2s,transform .2s;flex-shrink:0; }
    .stepper-label { display:block;min-height:28px;line-height:14px;font-size:10px;font-weight:500;color:var(--gray-400);text-align:center;white-space:normal;overflow-wrap:break-word;transition:color .2s; }
    /* Left panel collapse */
    .left-panel-hdr { display:flex; align-items:center; justify-content:space-between; gap:8px; padding:12px 16px; flex-shrink:0; border-bottom:1px solid var(--gray-100); }
    .left-panel-collapsed .left-panel-hdr { padding:12px 4px; justify-content:center; border-bottom:none; }
    .left-panel-title { font-size:12px; font-weight:700; text-transform:uppercase; letter-spacing:.5px; color:var(--gray-800); }
    .panel-collapse-btn { width:28px; height:28px; border-radius:8px; border:1px solid var(--gray-200); background:var(--surface); cursor:pointer; color:var(--gray-600); display:flex; align-items:center; justify-content:center; flex-shrink:0; transition:border-color .15s, color .15s; padding:0; box-shadow:0 3px 9px rgba(0,0,0,.072); }
    .panel-collapse-btn:hover { border-color:var(--orange); color:var(--orange-dark); }
    .left-panel-collapsed { overflow:hidden; }
  `],
})
export class CrmLeadDetailComponent implements OnInit, OnDestroy {
  private emailPollInterval: any = null;
  private smsPollInterval: any = null;
  private whatsappPollInterval: any = null;
  private emailOauthSub: Subscription | null = null;
  debugProcessing = false;
  showReplyDetails       = false;

  // Whichever provider's OAuth callback page reports back here is, by
  // construction, the tenant's active provider, so we just refresh the
  // unified status instead of tracking per-provider flags. If a "Nowy email"
  // click triggered the connect popup, resume opening compose once connected.
  private onEmailOauthResult(status: string): void {
    if (status === 'recheck') {
      // User came back to this tab after the OAuth popup. The popup's own signal
      // does not arrive when it finished on another subdomain (app.crmtree.pl vs
      // the tenant's), so ask the server instead of waiting for a page refresh.
      this.loadEmailStatus(() => {
        if (this.emailConnected) {
          this.emailOauthListener.disarm();
          this.onEmailOauthResult('connected');
        } else {
          this.connectingEmail = false;
        }
      });
      return;
    }
    this.connectingEmail = false;
    if (status !== 'connected') { this.pendingEmailComposeThreadId = null; return; }
    this.loadEmailStatus(() => {
      this.driveNeedsReauth = false;
      if (this.pendingEmailComposeThreadId !== null) {
        const threadId = this.pendingEmailComposeThreadId || undefined;
        this.pendingEmailComposeThreadId = null;
        this.openEmailCompose(threadId);
      }
    });
  }

  @Input() id!: string;
  private route    = inject(ActivatedRoute);
  private readonly confirmDialog = inject(ConfirmService);
  private zone     = inject(NgZone);
  private api      = inject(CrmApiService);
  private auth     = inject(AuthService);
  private router   = inject(Router);
  private cdr      = inject(ChangeDetectorRef);
  private sanitizer = inject(DomSanitizer);
  private emailOauthListener = inject(EmailOauthListenerService);
  protected settings = inject(AppSettingsService);
  private pbx = inject(PbxService);
  private transloco = inject(TranslocoService);
  private readonly tenantLabels = inject(TenantDefaultLabels);
  private attachmentsApi = inject(EntityAttachmentsApiService);
  private toast = inject(ToastService);
  pendingActivityFiles: File[] = [];
  private locale = inject(LocaleService);
  logoSasUrl       = '';

  // Etapy leada NIE są zwykłym słownikiem z app_settings — mają własną
  // konfigurację per tenant (LeadStagesService), bo niosą kolejność, kolor,
  // prawdopodobieństwo i zachowanie, nie samą listę kodów.
  readonly stages = inject(LeadStagesService);

  // Słowniki z app_settings
  get dictIndustries(): string[] { return this._dictArr('crm_industries', ['IT','Finance','Transport','Tourism','Healthcare','Retail','Manufacturing','Legal','Education','Other']); }
  get dictTitles():    string[] { return this._dictArr('crm_contact_titles', ['CEO','CFO','CTO','COO','VP','Director','Manager','Specialist','Owner','Other']); }

  private _dictArr(key: string, fallback: string[]): string[] {
    try {
      const v = this.settings.get(key);
      if (Array.isArray(v)) return v;
      if (typeof v === 'string') return JSON.parse(v);
    } catch(_) {}
    return fallback;
  }

  lead: Lead | null = null;
  /** Zmienione pola dodatkowe tenanta; puste, dopóki formularz ich nie dotknął. */
  customValues: Record<string, unknown> = {};
  loading      = false;
  loadError    = false;
  saving       = false;
  savingActivity = false;
  showNewActivity = false;
  showEdit     = false;
  showConvert  = false;
  converting   = false;

  editForm: any  = {};
  editNipError = '';
  editSubmitted = false;
  emailSubmitted = false;
  inlineReplySubmitted = false;
  msgReplySubmitted = false;
  whatsappSubmitted = false;
  enrichSubmitted = false;
  actEditSubmitted = false;
  actSubmitted = false;

  explainMissingContact(kind: 'phone' | 'email'): void {
    this.toast.info(this.transloco.translate(kind === 'phone' ? 'crm.leadDetail.missingContact.phone' : 'crm.leadDetail.missingContact.email'));
  }

  explainNoPermission(): void {
    this.toast.info(this.transloco.translate('crm.leadDetail.edit.noPermission'));
  }
  saveError = '';
  readonly amountError = amountError;

  // ── Dodatkowe kontakty ────────────────────────────────────────────────────
  extraContacts: LeadContact[] = [];

  addExtraContact(): void {
    this.extraContacts.push({ contact_name: null, contact_title: null, email: null, phone: null });
  }

  removeExtraContact(i: number): void {
    this.extraContacts.splice(i, 1);
  }

  private isContactEmpty(c: LeadContact): boolean {
    return !c.contact_name && !c.email && !c.phone;
  }

  // ── Wymagalność wg etapu ─────────────────────────────────────────────────
  // Pełne dane są wymagane od chwili, gdy lead wchodzi do lejka na serio —
  // czyli na każdym etapie poza wejściowym, aż do wygranej włącznie.
  get requiresFullFields(): boolean {
    const stage = this.editForm?.stage;
    if (!stage) return false;
    const seq = this.stageSeq;
    return seq.indexOf(stage) > 0;
  }

  editMissing(field: string): boolean {
    if (!this.editSubmitted) return false;
    const f = this.editForm;
    if (field === 'company') return !f.company;
    if (field === 'lostReason') return this.stages.isLost(f.stage) && !f.lost_reason;
    if (!this.requiresFullFields) return false;
    switch (field) {
      case 'website':      return !f.website;
      case 'contactName':  return !f.contact_name;
      case 'contactTitle': return !f.contact_title;
      case 'email':        return !f.email;
      case 'phone':        return !f.phone;
      case 'value':        return !f.value_pln && f.value_pln !== 0;
      case 'onlinePct':    return f.online_pct === '' || f.online_pct == null;
      case 'firstContact': return !f.first_contact_date;
      case 'closeDate':    return !f.close_date;
      case 'source':       return !f.source;
      case 'industry':     return !f.industry;
      case 'salesperson':  return !f.assigned_to;
      case 'probability':  return f.probability === '' || f.probability == null;
      default:             return false;
    }
  }

  get editErrors(): string[] {
    const f = this.editForm;
    const errs: string[] = [];
    const fieldName = (key: string) => this.transloco.translate('crm.leadDetail.fields.' + key);
    if (this.stages.isLost(f.stage) && !f.lost_reason) errs.push(fieldName('lostReason'));
    if (!this.requiresFullFields) return errs;
    if (!f.website)            errs.push(fieldName('website'));
    if (!f.contact_name)       errs.push(fieldName('fullName'));
    if (!f.contact_title)      errs.push(fieldName('contactTitle'));
    if (!f.email)              errs.push(fieldName('email'));
    if (!f.phone)              errs.push(fieldName('phone'));
    if (!f.value_pln && f.value_pln !== 0) errs.push(fieldName('annualTurnover'));
    if (f.online_pct === '' || f.online_pct == null) errs.push(fieldName('onlinePct'));
    if (!f.first_contact_date) errs.push(fieldName('firstContact'));
    if (!f.close_date)         errs.push(fieldName('closeDate'));
    if (!f.source)             errs.push(fieldName('source'));
    if (!f.industry)           errs.push(fieldName('industry'));
    if (!f.assigned_to)        errs.push(fieldName('salesperson'));
    if (f.probability === '' || f.probability == null) errs.push(fieldName('probabilityPct'));
    return errs;
  }

  validateEditNip(): void {
    const val = (this.editForm.nip || '').trim().toUpperCase();
    if (!val) { this.editNipError = this.transloco.translate('crm.leadDetail.nip.required'); return; }
    const cc = val.slice(0, 2);
    const digits = val.slice(2);
    if (!/^[A-Z]{2}$/.test(cc)) { this.editNipError = this.transloco.translate('crm.leadDetail.nip.countryCodeRequired'); return; }
    if (cc === 'PL' && !/^\d{10}$/.test(digits)) { this.editNipError = this.transloco.translate('crm.leadDetail.nip.plTenDigits'); return; }
    if (cc !== 'PL' && digits.length === 0) { this.editNipError = this.transloco.translate('crm.leadDetail.nip.numberRequired'); return; }
    this.editNipError = '';
  }
  detailEnriching   = false;
  detailEnrichDone  = false;
  actForm: any   = { type: 'note', title: '', body: '', activity_at: '', assigned_to: '', duration_min: null, meeting_location: '', participantList: [] as string[] };
  actEditForm: any = { type: 'note', title: '', body: '', activity_at: '', assigned_to: '', duration_min: null, meeting_location: '', participants: '' };
  editingActId: number | null = null;
  // Modal aktywności
  selectedAct: any = null;
  actModalEditMode = false;
  allSuggestions: { email: string; name: string }[] = [];
  filteredSuggestions: { email: string; name: string }[] = [];
  participantQuery = '';
  convertForm    = { contract_value: null as number | null, contract_signed: '' };

  crmUsers: CrmUser[] = [];

  /**
   * Sekwencja lejka: etapy 'open' tenanta w jego kolejności + wygrana na końcu.
   * Musi odpowiadać temu, co liczy backend (leadStageService.js) — inaczej UI
   * zaproponuje przejście, które API odrzuci jako niedozwolone.
   */
  private get stageSeq(): string[] {
    const won = this.stages.wonKey();
    return [...this.stages.funnel().map(s => s.key), ...(won ? [won] : [])];
  }

  /** Etap wejściowy lejka — jedyne wyjście z Przegranej i z Archiwum. */
  get entryStageKey(): string {
    return this.stages.funnel()[0]?.key ?? 'new';
  }

  private allowedNextStages(current: string): string[] {
    const seq = this.stageSeq;
    const entry = seq[0];
    const won = this.stages.wonKey();
    const lost = this.stages.lostKey();
    // Wyjście z archiwum i z przegranej prowadzi na początek lejka.
    if (current === 'archived' || (lost && current === lost)) return entry ? [entry] : [];
    if (won && current === won) return seq.length > 1 ? [seq[seq.length - 2]] : [];
    const idx = seq.indexOf(current);
    if (idx === -1) return [];
    const result: string[] = [];
    if (idx > 0) result.push(seq[idx - 1]);
    if (idx < seq.length - 1) result.push(seq[idx + 1]);
    if (lost) result.push(lost);
    return result;
  }

  isStageAllowed(targetStage: string): boolean {
    const current = this.lead?.stage;
    if (!current || current === targetStage) return false;
    return this.allowedNextStages(current).includes(targetStage);
  }

  // Wszystkie etapy, które user może wybrać — do wizualnego paska postępu
  get stageOptions() {
    return this.stages.selectable().map(s => ({ key: s.key, label: this.stages.label(s.key) }));
  }

  // Etapy w kolejności głównego lejka (bez przegranej)
  get orderedStageOptions() {
    return this.stageSeq.map(key => ({ key, label: this.stages.label(key) }));
  }

  prevStage(): LeadStage | null {
    const cur = this.lead?.stage;
    if (!cur) return null;
    const seq = this.stageSeq;
    if (this.stages.isLost(cur)) return seq[0] ?? null;
    if (this.stages.isWon(cur))  return seq.length > 1 ? seq[seq.length - 2] : null;
    const idx = seq.indexOf(cur);
    return idx > 0 ? seq[idx - 1] : null;
  }

  nextStage(): LeadStage | null {
    const cur = this.lead?.stage;
    if (!cur || this.stages.isClosed(cur)) return null;
    const seq = this.stageSeq;
    const idx = seq.indexOf(cur);
    return (idx >= 0 && idx < seq.length - 1) ? seq[idx + 1] : null;
  }

  isStageCompleted(key: string): boolean {
    const cur = this.lead?.stage;
    if (!cur) return false;
    const seq = this.stageSeq;
    return seq.indexOf(key) < seq.indexOf(cur);
  }

  stepperDotStyle(key: string): Record<string, string> {
    const cur = this.lead?.stage;
    if (key === cur) {
      const color = this.stages.isWon(key) ? '#22c55e' : 'var(--orange-strong)';
      return { background: color, borderColor: color, transform: 'scale(1.3)' };
    }
    if (this.isStageCompleted(key)) return { background: '#22c55e', borderColor: '#22c55e' };
    return {};
  }

  stepperLabelStyle(key: string): Record<string, string> {
    const cur = this.lead?.stage;
    if (key === cur) return { color: this.stages.isWon(key) ? '#15803d' : 'var(--orange-text)', fontWeight: '700' };
    if (this.isStageCompleted(key)) return { color: '#15803d' };
    return {};
  }

  // Tylko dozwolone przejścia — do dropdownu w formularzu edycji
  get allowedStageOptions() {
    const current = this.lead?.stage;
    if (!current) return this.stageOptions;
    // Lead na Holdzie — etap zablokowany do zmiany, dopóki Hold nie zostanie zdjęty.
    if (this.lead?.hold_active) {
      return [{ key: current, label: this.stages.label(current) }];
    }
    const allowed = new Set([current, ...this.allowedNextStages(current)]);
    return [...allowed].map(key => ({ key, label: this.stages.label(key) }));
  }
  leadSources: LeadSource[] = LEAD_SOURCES;

  sourcesWithoutGroup(): LeadSource[] { return this.leadSources.filter(s => !s.group); }
  sourceGroups(): string[] { return [...new Set(this.leadSources.filter(s => s.group).map(s => s.group!))]; }
  sourcesInGroup(g: string): LeadSource[] { return this.leadSources.filter(s => s.group === g); }
  sourceOptionLabel(source: LeadSource): string {
    const key = leadSourceLabelKey(source.value);
    return key ? this.transloco.translate('crm.' + key) : source.label;
  }

  get lostReasons(): string[] {
    try { return JSON.parse(String(this.settings.settings()['crm_lost_reasons'] || '[]')); }
    catch { return []; }
  }

  get holdReasons(): string[] {
    try { return JSON.parse(String(this.settings.settings()['crm_hold_reasons'] || '[]')); }
    catch { return []; }
  }

  /** Hold ma sens na każdym etapie lejka poza wejściowym — jak w backendzie (holdKeys). */
  isHoldEligibleStage(stage: string): boolean {
    return this.stages.funnel().slice(1).some(s => s.key === stage);
  }

  readonly todayStr = new Date().toISOString().slice(0, 10);
  showHoldModal = false;
  holdSubmitted = false;
  holdSaving    = false;
  holdError     = '';
  holdForm: { reason: string; until: string } = { reason: '', until: '' };

  openHoldModal(): void {
    if (!this.lead) return;
    this.holdForm = {
      reason: this.lead.hold_active ? (this.lead.hold_reason || '') : '',
      until:  this.lead.hold_active ? (this.lead.hold_until  || '') : '',
    };
    this.holdSubmitted = false;
    this.holdError     = '';
    this.showHoldModal = true;
  }

  saveHold(): void {
    if (!this.lead) return;
    this.holdSubmitted = true;
    if (!this.holdForm.reason || !this.holdForm.until) return;
    this.holdSaving = true;
    this.holdError  = '';
    this.api.setLeadHold(this.lead.id, { reason: this.holdForm.reason, until: this.holdForm.until }).subscribe({
      next: updated => this.zone.run(() => {
        this.lead = { ...this.lead!, ...updated };
        this.holdSaving    = false;
        this.showHoldModal = false;
        this.cdr.markForCheck();
      }),
      error: (err: any) => this.zone.run(() => {
        this.holdSaving = false;
        this.holdError  = localizedApiErrorMessage(err?.error?.error, this.transloco) || this.transloco.translate('crm.leadDetail.hold.saveFailed');
        this.cdr.markForCheck();
      }),
    });
  }

  cancelHold(): void {
    if (!this.lead) return;
    this.holdSaving = true;
    this.holdError  = '';
    this.api.cancelLeadHold(this.lead.id).subscribe({
      next: updated => this.zone.run(() => {
        this.lead = { ...this.lead!, ...updated };
        this.holdSaving    = false;
        this.showHoldModal = false;
        this.cdr.markForCheck();
      }),
      error: (err: any) => this.zone.run(() => {
        this.holdSaving = false;
        this.holdError  = localizedApiErrorMessage(err?.error?.error, this.transloco) || this.transloco.translate('crm.leadDetail.hold.removeFailed');
        this.cdr.markForCheck();
      }),
    });
  }

  archiveLead(): void {
    if (!this.lead) return;
    this.confirmDialog.ask(this.transloco.translate('crm.leadDetail.archive.confirm', { company: this.lead.company }), { danger: true }).then(ok => {
      if (!ok || !this.lead) return;
      this.api.archiveLead(this.lead.id).subscribe({
        next: updated => this.zone.run(() => {
          this.lead = { ...this.lead!, ...updated };
          this.cdr.markForCheck();
        }),
        error: (err: any) => this.zone.run(() => {
          this.toast.error(localizedApiErrorMessage(err?.error?.error, this.transloco) || this.transloco.translate('crm.leadDetail.archive.failed'));
        }),
      });
    });
  }

  // Powiązane dokumenty
  linkedDocs: LinkedDocument[]  = [];
  showDocPicker = false;
  linkDocError  = '';
  docSearch     = '';
  docResults: any[] = [];
  docSearching  = false;
  private docSearchTimer: any;

  // Zgody marketingowe
  consents:        ConsentValue[] = [];
  consentDraft:    Record<string, string> = {};
  expandedConsent: string | null = null;
  consentLoading   = false;
  savingConsents   = false;

  readonly consentOptions = [
    { val: 'no_data', labelKey: 'consents.values.noData',  bg: '#9ca3af' },
    { val: 'granted', labelKey: 'consents.values.granted', bg: '#22c55e' },
    { val: 'denied',  labelKey: 'consents.values.denied',  bg: '#ef4444' },
  ];

  get canEditConsents(): boolean { return !!this.lead && this.lead.can_edit !== false; }
  get consentsDirty(): boolean {
    return this.consents.some(c => this.consentDraft[c.consent_key] !== c.value);
  }

  // ── Tabs & activity cards ────────────────────────────────────────────────
  expandedActIds = new Set<number>();
  inlineEditActId: number | null = null;
  inlineEditForm: any = { title: '', body: '', activity_at: '', assigned_to: '', reminder_type: '' };

  // New activity form — presets
  actDueDatePreset = '';
  actDueDateHour   = '09:00';
  actDueDateOpen   = false;
  actReminderType  = '';
  actReminderAt    = '';

  readonly reminderOptions = [
    { value: '',           labelKey: 'activity.reminders.none'             },
    { value: '30m_before', labelKey: 'activity.reminders.minutes30Before'  },
    { value: '1h_before',  labelKey: 'activity.reminders.hour1Before'      },
    { value: 'at_due',     labelKey: 'activity.reminders.atDue'            },
    { value: '1d_before',  labelKey: 'activity.reminders.day1Before'       },
    { value: '2d_before',  labelKey: 'activity.reminders.days2Before'      },
    { value: '3d_before',  labelKey: 'activity.reminders.days3Before'      },
    { value: 'custom',     labelKey: 'activity.customDate'                 },
  ];

  readonly quillModules = {
    toolbar: [['bold', 'italic', 'underline'], ['clean']],
  };

  readonly actTypeOptions = [
    { value: 'note',     icon: '📝', labelKey: 'labels.activityTypes.note'     },
    { value: 'task',     icon: '✅', labelKey: 'labels.activityTypes.task'     },
    { value: 'call',     icon: '📞', labelKey: 'labels.activityTypes.call'     },
    { value: 'meeting',  icon: '🤝', labelKey: 'labels.activityTypes.meeting'  },
    { value: 'doc_sent', icon: '📄', labelKey: 'labels.activityTypes.doc_sent' },
  ];

  calendarEntryOf(activity: any): CalendarEntry | null {
    if (!this.lead) return null;
    return activityCalendarEntry({
      ...activity, source_type: 'lead', source_id: this.lead.id, source_name: this.lead.company,
    });
  }

  get filteredActivities(): any[] {
    const all = (this.lead?.activities || [])
      .filter((a: any) => a.type !== 'email')
      .sort((a: any, b: any) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
    switch (this.midTab) {
      case 'notes':    return all.filter((a: any) => a.type === 'note');
      case 'tasks':    return all.filter((a: any) => a.type === 'task');
      case 'calls':    return all.filter((a: any) => a.type === 'call');
      case 'meetings': return all.filter((a: any) => a.type === 'meeting');
      default:         return all;
    }
  }

  get filteredHistory(): any[] {
    const q = (this.historySearch || '').toLowerCase();
    if (!q) return this.history;
    return this.history.filter(h => {
      const label = this.histLabel(h).toLowerCase();
      const user  = (h.user_name || h.user_email || '').toLowerCase();
      return label.includes(q) || user.includes(q);
    });
  }

  get computedDueDatePresets(): { value: string; label: string; date: Date }[] {
    const today = new Date();
    const addBizDays = (d: Date, n: number): Date => {
      const r = new Date(d);
      let added = 0;
      while (added < n) { r.setDate(r.getDate() + 1); if (r.getDay() !== 0 && r.getDay() !== 6) added++; }
      return r;
    };
    const locale    = this.locale.activeLocale();
    const weekday   = (d: Date) => new Intl.DateTimeFormat(locale, { weekday: 'long' }).format(d);
    const fmtDate   = (d: Date) => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(d);
    const preset    = (key: string, params?: Record<string, string>) => this.transloco.translate('crm.activity.dueDate.' + key, params);
    const tom  = new Date(today); tom.setDate(today.getDate() + 1);
    const biz2 = addBizDays(today, 2);
    const biz3 = addBizDays(today, 3);
    const wk1  = new Date(today); wk1.setDate(today.getDate() + 7);
    const wk2  = new Date(today); wk2.setDate(today.getDate() + 14);
    return [
      { value: 'today',    label: preset('today'),                                       date: today },
      { value: 'tomorrow', label: preset('tomorrow'),                                    date: tom   },
      { value: 'biz2',     label: preset('inTwoBusinessDays', { weekday: weekday(biz2) }),   date: biz2  },
      { value: 'biz3',     label: preset('inThreeBusinessDays', { weekday: weekday(biz3) }), date: biz3  },
      { value: 'week1',    label: preset('inOneWeek', { date: fmtDate(wk1) }),           date: wk1   },
      { value: 'week2',    label: preset('inTwoWeeks', { date: fmtDate(wk2) }),          date: wk2   },
    ];
  }

  get actDueDateSelectedLabel(): string {
    if (!this.actDueDatePreset || this.actDueDatePreset === 'custom') return '';
    return this.computedDueDatePresets.find(p => p.value === this.actDueDatePreset)?.label || '';
  }

  isActExpanded(id: number): boolean { return this.expandedActIds.has(id); }
  toggleActExpand(id: number): void {
    if (this.expandedActIds.has(id)) this.expandedActIds.delete(id);
    else this.expandedActIds.add(id);
    this.cdr.markForCheck();
  }

  startInlineEdit(a: any): void {
    this.inlineEditActId = a.id;
    this.inlineEditForm = {
      title:         a.title         || '',
      body:          a.body          || '',
      activity_at:   a.activity_at ? this.toLocalDT(a.activity_at) : '',
      assigned_to:   a.assigned_to   || '',
      reminder_type: a.reminder_type || '',
    };
    if (!this.crmUsers.length) {
      this.api.getCrmUsers().subscribe({
        next: u => { this.zone.run(() => { this.crmUsers = u; this.cdr.markForCheck(); }); },
        error: () => {},
      });
    }
    this.cdr.markForCheck();
  }

  cancelInlineEdit(): void { this.inlineEditActId = null; this.cdr.markForCheck(); }

  saveInlineEdit(a: any): void {
    if (!this.lead) return;
    this.savingActivity = true;
    const payload: any = {
      title:         this.inlineEditForm.title || a.title,
      body:          this.inlineEditForm.body || null,
      activity_at:   this.toUtcISO(this.inlineEditForm.activity_at),
      assigned_to:   this.inlineEditForm.assigned_to || null,
      reminder_type: this.inlineEditForm.reminder_type || null,
    };
    this.api.updateLeadActivity(this.lead.id, a.id, payload).subscribe({
      next: (updated: any) => this.zone.run(() => {
        if (this.lead) {
          this.lead = {
            ...this.lead,
            activities: (this.lead.activities || []).map((x: any) => x.id === a.id ? { ...x, ...updated } : x),
          };
        }
        this.inlineEditActId = null;
        this.savingActivity  = false;
        this.cdr.markForCheck();
      }),
      error: () => this.zone.run(() => { this.savingActivity = false; this.cdr.markForCheck(); }),
    });
  }

  closeActivity(a: any): void {
    if (!this.lead || this.savingActivity) return;
    this.savingActivity = true;
    this.cdr.markForCheck();
    this.api.updateLeadActivity(this.lead.id, a.id, { status: 'closed' }).subscribe({
      next: updated => this.zone.run(() => {
        if (this.lead) {
          this.lead = {
            ...this.lead,
            activities: (this.lead.activities || []).map(x => x.id === a.id ? { ...x, ...updated } : x),
          };
        }
        this.savingActivity = false;
        this.cdr.markForCheck();
      }),
      error: () => this.zone.run(() => { this.savingActivity = false; this.cdr.markForCheck(); }),
    });
  }

  reopenActivity(a: any): void {
    if (!this.lead || this.savingActivity) return;
    this.savingActivity = true;
    this.cdr.markForCheck();
    this.api.updateLeadActivity(this.lead.id, a.id, { status: 'new' }).subscribe({
      next: updated => this.zone.run(() => {
        if (this.lead) {
          this.lead = {
            ...this.lead,
            activities: (this.lead.activities || []).map(x => x.id === a.id ? { ...x, ...updated } : x),
          };
        }
        this.savingActivity = false;
        this.cdr.markForCheck();
      }),
      error: () => this.zone.run(() => { this.savingActivity = false; this.cdr.markForCheck(); }),
    });
  }

  selectDueDatePreset(value: string): void {
    this.actDueDateOpen   = false;
    this.actDueDatePreset = value;
    if (value === 'custom') { this.cdr.markForCheck(); return; }
    this.applyDueDatePreset();
  }

  private applyDueDatePreset(): void {
    const found = this.computedDueDatePresets.find(p => p.value === this.actDueDatePreset);
    if (!found) return;
    const d = new Date(found.date);
    const [hh, mm] = this.actDueDateHour.split(':').map(Number);
    d.setHours(hh, mm, 0, 0);
    const pad = (n: number) => String(n).padStart(2, '0');
    this.actForm.activity_at = `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    this.cdr.markForCheck();
  }

  setActDueDateHour(h: string): void {
    this.actDueDateHour = h;
    this.applyDueDatePreset();
  }

  clearDueDate(): void {
    this.actDueDatePreset    = '';
    this.actForm.activity_at = '';
    this.cdr.markForCheck();
  }

  // Zgody marketingowe
  loadConsents(leadId: number): void {
    this.consentLoading = true;
    this.cdr.markForCheck();
    this.api.getLeadConsents(leadId).subscribe({
      next: cv => {
        this.zone.run(() => {
          this.consents     = cv;
          this.consentDraft = Object.fromEntries(cv.map(c => [c.consent_key, c.value]));
          this.consentLoading = false;
          this.cdr.markForCheck();
        });
      },
      error: () => { this.zone.run(() => { this.consentLoading = false; this.cdr.markForCheck(); }); },
    });
  }

  toggleConsentExpand(key: string): void {
    this.expandedConsent = this.expandedConsent === key ? null : key;
    this.cdr.markForCheck();
  }

  setConsentDraft(key: string, value: string): void {
    this.consentDraft = { ...this.consentDraft, [key]: value };
    this.cdr.markForCheck();
  }

  saveConsents(): void {
    if (!this.lead || this.savingConsents || !this.consentsDirty) return;
    this.savingConsents = true;
    this.cdr.markForCheck();
    const items = Object.entries(this.consentDraft).map(([key, value]) => ({ key, value }));
    this.api.saveLeadConsents(this.lead.id, items).subscribe({
      next: cv => {
        this.zone.run(() => {
          this.consents     = cv;
          this.consentDraft = Object.fromEntries(cv.map(c => [c.consent_key, c.value]));
          this.savingConsents = false;
          this.historyLoaded  = false;
          this.cdr.markForCheck();
        });
      },
      error: () => { this.zone.run(() => { this.savingConsents = false; this.cdr.markForCheck(); }); },
    });
  }

  // Layout
  leftCollapsed = false;
  toggleLeftPanel(): void { this.leftCollapsed = !this.leftCollapsed; this.cdr.markForCheck(); }

  // Historia
  openAttachmentSource(file: EntityAttachment): void {
    this.midTab = file.source_category === 'note' ? 'notes' : 'tasks';
    setTimeout(() => document.getElementById('crm-activity-' + file.source_id)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  }

  midTab: 'attachments' | 'all' | 'tasks' | 'notes' | 'emails' | 'whatsapp' | 'sms' | 'calls' | 'meetings' = this.route.snapshot.queryParamMap.keys.some(key => key.startsWith('attachments_')) ? 'attachments' : 'all';

  // ── SMS — same PBX account/PAT as telephony. Local log, synced on demand
  // (no webhook from ip-pbx.eu for incoming SMS) — grouped into one
  // conversation per known number, like WhatsApp's groupWhatsappConversations().
  get hasPbxFeature(): boolean { return this.auth.hasFeature('pbx'); }
  formatPhoneDisplay = formatPhoneDisplay;
  smsConversations: SmsConversation[] = [];
  smsLoading = false;
  smsThreadError: string | null = null;
  private smsConvState = new Map<string, { expanded: boolean; replyMessage: string; sending: boolean; error: string | null }>();

  openSmsTab(): void {
    this.midTab = 'sms';
    this.loadSmsThread();
    // No live push from ip-pbx.eu for incoming SMS — poll while this lead is
    // open so an active conversation doesn't require a manual refresh.
    if (!this.smsPollInterval) this.smsPollInterval = setInterval(() => this.loadSmsThread(), 30_000);
  }

  loadSmsThread(): void {
    if (!this.lead) return;
    this.smsLoading = true;
    this.smsThreadError = null;
    this.api.getSmsThreadLead(this.lead.id).subscribe({
      next: r => this.zone.run(() => {
        this.smsConversations = r.conversations;
        this.smsLoading = false;
        this.cdr.markForCheck();
      }),
      error: (err: any) => this.zone.run(() => {
        this.smsLoading = false;
        this.smsThreadError = localizedApiErrorMessage(err?.error?.error, this.transloco) || this.transloco.translate('crm.sms.loadFailed');
        this.cdr.markForCheck();
      }),
    });
  }

  getSmsConvState(number: string) {
    let s = this.smsConvState.get(number);
    if (!s) { s = { expanded: false, replyMessage: '', sending: false, error: null }; this.smsConvState.set(number, s); }
    return s;
  }

  toggleSmsConvExpanded(number: string): void {
    const s = this.getSmsConvState(number);
    s.expanded = !s.expanded;
    if (s.expanded) setTimeout(() => this.scrollSmsToBottom('lead', number), 0);
    this.cdr.markForCheck();
  }

  setSmsConvReplyMessage(number: string, val: string): void {
    this.getSmsConvState(number).replyMessage = val;
  }

  smsStatusLabel(status: string): string {
    const keys: Record<string, string> = { sent: 'sent', delivered: 'delivered', received: 'received', failed: 'failed', error: 'failed' };
    return keys[status] ? this.transloco.translate('crm.sms.statuses.' + keys[status]) : status;
  }

  smsDomId(number: string): string {
    return number.replace(/[^0-9]/g, '');
  }

  private scrollSmsToBottom(entity: 'lead' | 'partner', number: string): void {
    const el = document.getElementById(`sms-scroll-${entity}-${this.smsDomId(number)}`);
    if (el) el.scrollTop = el.scrollHeight;
  }

  sendSmsToConv(conv: SmsConversation): void {
    const state = this.getSmsConvState(conv.number);
    if (!this.lead || state.sending) return;
    if (!this.canEdit || !state.replyMessage.trim()) {
      state.error = this.transloco.translate(this.canEdit ? 'crm.fieldErrors.message' : 'crm.leadDetail.edit.noPermission');
      this.cdr.markForCheck();
      return;
    }
    state.sending = true;
    state.error = null;
    this.cdr.markForCheck();
    this.api.sendLeadSms(this.lead.id, state.replyMessage.trim(), conv.number).subscribe({
      next: msg => this.zone.run(() => {
        conv.messages.push(msg);
        state.replyMessage = '';
        state.sending = false;
        this.cdr.markForCheck();
        setTimeout(() => this.scrollSmsToBottom('lead', conv.number), 0);
      }),
      error: (err: any) => this.zone.run(() => {
        state.sending = false;
        state.error = localizedApiErrorMessage(err?.error?.error, this.transloco) || this.transloco.translate('crm.sms.sendFailed');
        this.cdr.markForCheck();
      }),
    });
  }

  // WhatsApp tab — status reflects the tenant's one shared WhatsApp Business
  // number (tenant_whatsapp_config), configured by a super admin. Same value
  // for every user in the tenant.
  whatsappConfigured: boolean | null = null;
  whatsappDisplayNumber: string | null = null;
  whatsappToPhone = '';
  whatsappMessage = '';
  whatsappSending = false;
  whatsappError: string | null = null;
  whatsappSuccess = false;
  // Template is the default: a new conversation is usually a first contact,
  // and Meta delivers only an approved template to a customer who hasn't
  // written in the last 24h. Free text stays available for an open window.
  whatsappMode: 'template' | 'text' = 'template';
  whatsappTemplateSelection: WhatsappTemplateSelection | null = null;
  @ViewChild(WhatsappTemplatePickerComponent) private whatsappTemplatePicker?: WhatsappTemplatePickerComponent;
  // Real conversation history (whatsapp_messages table), not an activity log —
  // grouped by counterpart phone number: each number is its own conversation,
  // never merged. A new conversation is only ever started via "Nowa wiadomość
  // WhatsApp" above; there is no "add participant to this thread" action.
  whatsappConversations: WhatsappConversation[] = [];
  whatsappHistoryLoading = false;
  private whatsappConvState = new Map<string, WhatsappConvUiState>();

  get whatsappFromDisplay(): string {
    return this.whatsappDisplayNumber ? formatPhoneDisplay(this.whatsappDisplayNumber) : this.transloco.translate('crm.whatsapp.configuredNumber');
  }

  // No country is ever assumed (CRMtree is multi-country) — the user must
  // type a full international number. Doesn't block typing, only sending.
  get whatsappToPhoneMissingCountryCode(): boolean {
    return requiresCountryCode(this.whatsappToPhone);
  }

  get canSendWhatsappContent(): boolean {
    return this.whatsappMode === 'text' ? !!this.whatsappMessage.trim() : !!this.whatsappTemplateSelection?.isComplete;
  }

  isWhatsappWindowOpen(phone: string): boolean {
    return isWhatsappWindowOpen(this.whatsappConversations.flatMap(conv => conv.messages), phone);
  }

  // A closed conversation can only be reopened with a template — reuses the
  // "new message" form above instead of a second template picker per thread.
  startWhatsappTemplateTo(phone: string): void {
    this.whatsappToPhone = formatPhoneDisplay(phone);
    this.whatsappMode    = 'template';
    this.whatsappError   = null;
    this.whatsappSuccess = false;
    document.getElementById('wa-new-message')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  formatWhatsappHistoryPhone(raw: string | null): string {
    return raw ? formatPhoneDisplay(raw) : '—';
  }

  // Per-message expand/collapse for long WhatsApp bodies, same "clamp + Rozwiń/Zwiń"
  // interaction as the generic activity cards — kept as its own Set (ids are
  // whatsapp_messages UUIDs, not the numeric activity ids expandedActIds holds).
  whatsappExpandedIds = new Set<string>();
  isWhatsappExpanded(id: string): boolean { return this.whatsappExpandedIds.has(id); }
  toggleWhatsappExpand(id: string): void {
    if (this.whatsappExpandedIds.has(id)) this.whatsappExpandedIds.delete(id);
    else this.whatsappExpandedIds.add(id);
    this.cdr.markForCheck();
  }

  // Per-conversation UI state (expand/collapse, inline reply), keyed by the
  // counterpart phone number's DIGITS ONLY, not the raw string — the same
  // number can be stored differently between an outgoing send ("+48 739 210
  // 704", user-typed) and an incoming webhook payload ("+48739210704", from
  // Meta), and the state must stay stable regardless of which formatting a
  // given conversation's representative phone happens to carry. Entries are
  // created once, in groupWhatsappConversations(), for every phone the
  // history contains — the getter below only ever reads, never lazily
  // creates, so it stays safe to call from the template.
  getWhatsappConvState(phone: string): WhatsappConvUiState {
    return this.whatsappConvState.get(normalizePhoneDigits(phone))!;
  }

  toggleWhatsappConvExpanded(phone: string): void {
    this.getWhatsappConvState(phone).expanded = !this.getWhatsappConvState(phone).expanded;
    this.cdr.markForCheck();
  }

  setWhatsappConvReplyMessage(phone: string, value: string): void {
    this.getWhatsappConvState(phone).replyMessage = value;
  }

  startWhatsappConvReply(phone: string): void {
    const s = this.getWhatsappConvState(phone);
    s.replyMessage = '';
    s.replyError   = null;
    s.replyOpen    = true;
  }

  cancelWhatsappConvReply(phone: string): void {
    const s = this.getWhatsappConvState(phone);
    s.replyOpen    = false;
    s.replyMessage = '';
    s.replyError   = null;
  }

  sendWhatsappConvReply(phone: string): void {
    if (!this.lead) return;
    const s = this.getWhatsappConvState(phone);
    if (!s.replyMessage.trim()) {
      s.replyError = this.transloco.translate('crm.fieldErrors.message');
      this.cdr.markForCheck();
      return;
    }
    s.replySending = true;
    s.replyError   = null;
    this.cdr.markForCheck();
    this.api.sendLeadWhatsapp(this.lead.id, s.replyMessage.trim(), phone).subscribe({
      next: () => this.zone.run(() => {
        s.replySending = false;
        s.replyMessage = '';
        s.replyOpen    = false;
        this.cdr.markForCheck();
        this.loadWhatsappHistory();
      }),
      error: (err: any) => this.zone.run(() => {
        s.replySending = false;
        s.replyError   = localizedApiErrorMessage(err?.error?.error, this.transloco) || this.transloco.translate('crm.whatsapp.sendFailed');
        this.cdr.markForCheck();
      }),
    });
  }

  // Splits the flat history into one conversation per counterpart phone
  // number, most recently active first. Grouped by digits-only, not the raw
  // stored string — outgoing sends store the user-typed format ("+48 739 210
  // 704") while incoming webhook messages store Meta's digit-only format
  // ("+48739210704"); grouping by the raw string treated those as two
  // different numbers and split one real conversation into two cards. Ensures
  // UI state exists for every phone found; on the very first load (state map
  // still empty) expands only the most recent conversation, matching the old
  // single-thread default of opening the one thing this section exists to show.
  private groupWhatsappConversations(history: WhatsappHistoryEntry[]): WhatsappConversation[] {
    const order: string[] = []; // digits-only keys, in first-seen order
    const byDigits = new Map<string, WhatsappConversation>();
    for (const h of history) {
      const rawPhone = h.direction === 'outgoing' ? h.to_phone : h.from_phone;
      const digits   = normalizePhoneDigits(rawPhone);
      let conv = byDigits.get(digits);
      if (!conv) { conv = { phone: rawPhone, messages: [] }; byDigits.set(digits, conv); order.push(digits); }
      conv.phone = rawPhone; // keep the most recent message's formatting as the representative
      conv.messages.push(h);
    }
    order.sort((a, b) => {
      const aMsgs = byDigits.get(a)!.messages, bMsgs = byDigits.get(b)!.messages;
      return new Date(bMsgs[bMsgs.length - 1].created_at).getTime() - new Date(aMsgs[aMsgs.length - 1].created_at).getTime();
    });

    const isFirstLoad = this.whatsappConvState.size === 0;
    const conversations = order.map(digits => byDigits.get(digits)!);
    for (const digits of order) {
      if (!this.whatsappConvState.has(digits)) {
        this.whatsappConvState.set(digits, { expanded: false, replyOpen: false, replyMessage: '', replySending: false, replyError: null });
      }
    }
    if (isFirstLoad && order.length) {
      this.whatsappConvState.get(order[0])!.expanded = true;
    }
    return conversations;
  }

  history: LeadHistoryEntry[] = [];
  historyLoading = false;
  showHistoryModal = false;
  historySearch = '';
  private historyLoaded = false;

  // Symulator (tryb szkoleniowy)
  phoneSimulatorActive = false;

  // ── Email — tenant chooses the active provider; each user connects their
  // OWN mailbox for it, triggered inline from "Nowy email" below.
  emailStatus: EmailStatus | null = null;
  emailAddress = '';
  connectingEmail = false;
  // '' = new email pending connect, a threadId = reply pending connect, null = no pending intent
  private pendingEmailComposeThreadId: string | null = null;

  get emailProviderKey(): EmailProviderKey | null { return this.emailStatus?.provider ?? null; }
  get emailConnected(): boolean { return !!this.emailStatus?.connected; }
  get emailProviderLabel(): string { return this.emailProviderKey ? EMAIL_PROVIDERS[this.emailProviderKey].label : ''; }
  get emailProviderColor(): string { return this.emailProviderKey ? EMAIL_PROVIDERS[this.emailProviderKey].color : '#9ca3af'; }
  get emailProviderBg(): string    { return this.emailProviderKey ? EMAIL_PROVIDERS[this.emailProviderKey].bg    : '#f9fafb'; }

  // A stored activity can carry an email_provider from a provider the tenant
  // no longer has active (e.g. after a super admin switch) — replying must
  // stay on the currently active, connected provider only.
  canReplyToActivity(a: any): boolean {
    return this.emailConnected && (a.email_provider || 'gmail') === this.emailProviderKey;
  }

  showEmailModal  = false;  // kept for backward compat but unused
  showEmailCompose = false;
  expandedEmailId: number | null = null;
  showReplyInline  = false;
  inlineReplyForm: any = { subject: '', body: '', recipientList: [] as string[], ccList: [] as string[], threadId: '', inReplyTo: '', references: '' };
  inlineReplyRecipientQuery = '';
  inlineReplyCcQuery        = '';
  inlineReplySending        = false;
  inlineReplyError          = '';
  inlineReplyAttachments: File[] = [];
  sendingEmail    = false;
  emailError      = '';
  emailForm: any  = { recipientList: [] as string[], ccList: [] as string[], subject: '', body: '', threadId: '', inReplyTo: '', references: '' };
  recipientQuery  = '';
  ccQuery         = '';
  emailAttachments: File[] = [];
  emailTemplates: any[] = [];
  downloadingAttachment: string = '';
  drivePickerLoading  = false;
  driveNeedsReauth    = false;

  // Email recipient autocomplete
  recipientSuggestions: { email: string; name: string }[] = [];
  ccSuggestions:        { email: string; name: string }[] = [];
  showRecipientSug      = false;
  showCcSug             = false;

  // Message detail modal
  showMsgModal    = false;
  msgModalMsg: any = null;
  msgModalReply   = false;
  msgModalForm: any = { subject: '', body: '', recipientList: [] as string[], ccList: [] as string[], threadId: '', inReplyTo: '', references: '' };
  msgModalRecipientQuery = '';
  msgModalCcQuery        = '';
  msgModalSending        = false;
  msgModalError          = '';
  msgModalAttachments: File[] = [];

  // Thread viewer
  showThreadModal = false;
  loadingThread   = false;
  threadMessages: any[] = [];
  // Whether the CURRENT user owns the open thread's mailbox (only the owner
  // can reply in-thread — Gmail threads live in one Google account). Defaults
  // true so training mode / non-Gmail providers (still shared in Phase 1) work
  // as before.
  threadCanReply = true;
  threadOwnerEmail: string | null = null;
  threadUnavailableReason: string | null = null;
  openThreadId    = '';
  private currentThreadActivity: any = null;
  selectedEmailActivity: any = null;
  panelThreadMessages: any[] = [];
  panelLoadingThread = false;

  // ── Konto testowe ─────────────────────────────────────────────────────────
  showTestAccount       = false;
  testAccount: any      = null;       // dane z GET /api/crm/leads/:id/test-account
  submittingTestAccount = false;
  testAccountError      = '';
  taSubmitAttempt       = false;
  taForm: any = {
    subdomain: '', language: '', partner_currency: '', country: '',
    billing_address: '', billing_zip: '', billing_city: '', billing_country: '', billing_email_address: '',
    admin_first_name: '', admin_last_name: '', admin_email: '',
  };

  get emailActivities(): any[] {
    const all = (this.lead?.activities || [])
      .filter((a: any) => a.type === 'email')
      .sort((a: any, b: any) => (b.id || 0) - (a.id || 0));
    const byThread = new Map<string, any>();
    const noThread: any[] = [];
    for (const a of all) {
      if (!a.gmail_thread_id) {
        noThread.push({ ...a, safeBody: this.safeHtml(a.body || '') });
        continue;
      }
      if (!byThread.has(a.gmail_thread_id)) {
        byThread.set(a.gmail_thread_id, { ...a, safeBody: this.safeHtml(a.body || '') });
      } else {
        if (!a.is_read) byThread.get(a.gmail_thread_id).is_read = false;
      }
    }
    return [...byThread.values(), ...noThread];
  }

  trackEmailActivity(_: number, a: any): any { return a.gmail_thread_id || a.id; }
  trackActivity(_: number, a: any): number { return a.id; }

  private markActivityRead(activityId: number): void {
    const act = (this.lead?.activities || []).find((a: any) => a.id === activityId);
    if (act && !act.is_read) { act.is_read = true; this.cdr.markForCheck(); }
  }

  private markThreadRead(threadId: string): void {
    let changed = false;
    for (const act of (this.lead?.activities || [])) {
      if (act.type === 'email' && act.gmail_thread_id === threadId && !act.is_read) {
        act.is_read = true;
        changed = true;
      }
    }
    if (changed) this.cdr.markForCheck();
  }

  private _safeHtmlCache = new Map<string, SafeHtml>();
  safeHtml(html: string): SafeHtml {
    const key = html || '';
    if (!this._safeHtmlCache.has(key)) {
      this._safeHtmlCache.set(key, this.sanitizer.bypassSecurityTrustHtml(sanitizeEmailHtml(key)));
    }
    return this._safeHtmlCache.get(key)!;
  }

  get emailActivityCount(): number {
    return this.newEmailCount;
  }


  get attachmentsFolderUrl(): string { return this.settings.get('lead_attachments_folder_url') as string || ''; }

  get isManager() {
    const u = this.auth.user();
    return u?.is_admin || u?.crm_role === 'sales_manager';
  }

  get canEdit(): boolean {
    if (!this.lead) return false;
    if (this.lead.stage === 'onboarded' || this.lead.stage === 'onboarding') return false;
    return this.lead.can_edit !== false;
  }

  ngOnInit() {
    const rawId = this.id || this.route.snapshot.paramMap.get('id') || '';
    const numId = parseInt(rawId, 10);
    if (!numId || isNaN(numId)) { this.loadError = true; return; }
    this.loadLead(numId);
    this.loadLinkedDocs(numId);
    this.loadTestAccount(numId);
    this.loadConsents(numId);
    this.api.getContactSuggestions(numId).subscribe({
      next: s => { this.allSuggestions = s; },
      error: () => {},
    });
    this.api.getCrmUsers().subscribe({
      next: u => { this.zone.run(() => { this.crmUsers = u; this.cdr.markForCheck(); }); },
      error: () => {},
    });
    this.api.getLeadSources().subscribe({
      next: sources => { this.zone.run(() => { this.leadSources = sources; this.cdr.markForCheck(); }); },
      error: () => {},
    });
    // Tenant's active email provider is resolved server-side; each user's own
    // mailbox connection is triggered inline from "Nowy email" (openEmailCompose).
    this.loadEmailStatus();
    this.emailOauthSub = this.emailOauthListener.result$.subscribe(status => this.onEmailOauthResult(status));
  }

  loadEmailStatus(onDone?: () => void): void {
    this.api.getEmailStatus().subscribe({
      next: s => this.zone.run(() => {
        this.emailStatus  = s;
        this.emailAddress = s.email || '';
        onDone?.();
        this.cdr.markForCheck();
      }),
      error: () => {},
    });
  }

  ngOnDestroy(): void {
    this.emailOauthSub?.unsubscribe();
    if (this.emailPollInterval)    { clearInterval(this.emailPollInterval);    this.emailPollInterval = null; }
    if (this.smsPollInterval)      { clearInterval(this.smsPollInterval);      this.smsPollInterval = null; }
    if (this.whatsappPollInterval) { clearInterval(this.whatsappPollInterval); this.whatsappPollInterval = null; }
  }

  loadLead(numId?: number) {
    const id = numId ?? parseInt(this.id, 10);
    if (!id || isNaN(id)) return;
    this.loading = true;
    this.loadError = false;
    this.lead = null;
    if (this.emailPollInterval)    { clearInterval(this.emailPollInterval);    this.emailPollInterval = null; }
    if (this.smsPollInterval)      { clearInterval(this.smsPollInterval);      this.smsPollInterval = null; }
    if (this.whatsappPollInterval) { clearInterval(this.whatsappPollInterval); this.whatsappPollInterval = null; }
    this.api.getLead(id).pipe(
      finalize(() => { this.zone.run(() => { this.loading = false; this.cdr.markForCheck(); }); })
    ).subscribe({
      next: l  => {
        this.zone.run(() => {
          this.lead = l;
          this.historyLoaded = false;
          this.loadLogoSas();
          this.loadHistory();
          this.cdr.markForCheck();
          // Poll for new incoming emails every 30 s
          this.emailPollInterval = setInterval(() => this.refreshEmailActivities(), 30_000);
        });
      },
      error: () => { this.zone.run(() => { this.loadError = true; this.cdr.markForCheck(); }); },
    });
  }

  refreshEmailActivities(): void {
    if (!this.lead) return;
    if (this.inlineEditActId !== null || this.showNewActivity) return;
    this.api.getLead(this.lead.id).subscribe({
      next: (fresh: any) => this.zone.run(() => {
        if (!this.lead) return;
        this.lead = { ...this.lead, activities: fresh.activities || [] };
        this.cdr.markForCheck();
      }),
      error: () => {},
    });
  }

  openWhatsappTab(): void {
    this.midTab = 'whatsapp';
    this.whatsappConvState.forEach(s => { s.replyOpen = false; });
    if (this.whatsappConfigured === null) {
      // Always starts empty — the example number is shown only via the
      // input's placeholder, never prefilled as an editable value, even
      // when the lead has a real phone on file.
      this.whatsappToPhone = '';
      this.api.getWhatsappStatus().subscribe({
        next: status => this.zone.run(() => {
          this.whatsappConfigured      = status.configured && status.enabled;
          this.whatsappDisplayNumber   = status.display_phone_number;
          this.cdr.markForCheck();
        }),
        error: () => this.zone.run(() => {
          this.whatsappConfigured = false;
          this.cdr.markForCheck();
        }),
      });
    }
    this.loadWhatsappHistory();
    // Webhook delivery isn't guaranteed instant — poll while this lead is
    // open so an active conversation doesn't require a manual refresh.
    if (!this.whatsappPollInterval) this.whatsappPollInterval = setInterval(() => this.loadWhatsappHistory(), 30_000);
  }

  loadWhatsappHistory(): void {
    if (!this.lead) return;
    this.whatsappHistoryLoading = true;
    this.api.getLeadWhatsappHistory(this.lead.id).subscribe({
      next: history => this.zone.run(() => {
        this.whatsappConversations  = this.groupWhatsappConversations(history);
        this.whatsappHistoryLoading = false;
        this.cdr.markForCheck();
      }),
      error: () => this.zone.run(() => {
        this.whatsappHistoryLoading = false;
        this.cdr.markForCheck();
      }),
    });
  }

  // Reformats on blur, not on every keystroke, so typing/pasting doesn't
  // fight the cursor position. Purely a display convenience — the value
  // is still only used for this one send, never saved to the lead.
  onWhatsappToPhoneBlur(): void {
    this.whatsappToPhone = formatPhoneDisplay(this.whatsappToPhone);
  }

  whatsappErrorCount(): number {
    return (this.whatsappToPhone.trim() && !this.whatsappToPhoneMissingCountryCode ? 0 : 1) + (this.canSendWhatsappContent ? 0 : 1);
  }

  sendWhatsapp(): void {
    if (!this.lead) return;
    if (!this.canEdit) { this.explainNoPermission(); return; }
    if (this.whatsappErrorCount() > 0) {
      this.whatsappSubmitted = true;
      this.cdr.markForCheck();
      return;
    }
    this.whatsappSubmitted = false;
    this.whatsappSending = true;
    this.whatsappError   = null;
    this.whatsappSuccess = false;
    this.cdr.markForCheck();
    const toPhone = this.whatsappToPhone.trim();
    const request = this.whatsappMode === 'template'
      ? this.api.sendLeadWhatsappTemplate(this.lead.id, this.whatsappTemplateSelection!, toPhone)
      : this.api.sendLeadWhatsapp(this.lead.id, this.whatsappMessage.trim(), toPhone);
    request.subscribe({
      next: () => this.zone.run(() => {
        this.whatsappSending = false;
        this.whatsappSuccess = true;
        this.whatsappMessage = '';
        this.whatsappTemplatePicker?.reset();
        this.cdr.markForCheck();
        this.loadWhatsappHistory();
      }),
      error: (err: any) => this.zone.run(() => {
        this.whatsappSending = false;
        this.whatsappError   = err?.error?.code === 'WHATSAPP_TOKEN_INVALID'
          ? this.transloco.translate('crm.whatsapp.tokenInvalid')
          : localizedApiErrorMessage(err?.error?.error, this.transloco) || this.transloco.translate('crm.whatsapp.sendFailed');
        this.cdr.markForCheck();
      }),
    });
  }

  debugProcessEmail(): void {
    this.debugProcessing = true;
    this.cdr.markForCheck();
    this.api.debugProcessEmail().subscribe({
      next: (result: any) => this.zone.run(() => {
        this.debugProcessing = false;
        console.log('[Debug] processEmail result:', result);
        this.toast.info(this.transloco.translate('crm.email.debug.newMessages', { count: result.newMessages_found ?? 0 }));
        this.refreshEmailActivities();
        this.cdr.markForCheck();
      }),
      error: (e: any) => this.zone.run(() => {
        this.debugProcessing = false;
        this.toast.error(this.transloco.translate('crm.email.debug.error', { message: e.error?.error || e.message }));
        this.cdr.markForCheck();
      }),
    });
  }

  openEmailCompose(prefillThreadId?: string): void {
    this.emailSubmitted = false;
    const training_mode = this.settings.settings().crm_training_mode;
    if (!this.emailConnected && !training_mode) {
      if (!this.emailProviderKey) {
        // No provider configured for this tenant at all — nothing to connect to.
        this.emailForm = { recipientList: [], ccList: [], subject: '', body: '', threadId: prefillThreadId || '', inReplyTo: '', references: '' };
        this.showEmailCompose = true;
        return;
      }
      this.pendingEmailComposeThreadId = prefillThreadId ?? '';
      this.connectingEmail = true;
      this.api.getMyEmailOauthUrl().subscribe({
        next: ({ url }) => { this.emailOauthListener.arm(); window.open(url, 'mailbox-oauth', 'width=520,height=650'); },
        error: () => this.zone.run(() => {
          this.connectingEmail = false;
          this.pendingEmailComposeThreadId = null;
          this.cdr.markForCheck();
        }),
      });
      return;
    }
    this.emailForm = {
      recipientList: this.lead?.email ? [this.lead.email] : [],
      ccList: [],
      subject: '',
      body: '',
      threadId: prefillThreadId || '',
      inReplyTo: '',
      references: '',
    };
    this.recipientQuery   = '';
    this.ccQuery          = '';
    this.emailAttachments = [];
    this.emailError       = '';
    this.showEmailCompose = true;
    this.midTab = 'emails';
    this.loadEmailTemplates();
    this.cdr.markForCheck();
  }

  openEmailModal(prefillThreadId?: string): void { this.openEmailCompose(prefillThreadId); }

  disconnectEmail(): void {
    this.confirmDialog.ask(this.transloco.translate('crm.email.disconnectConfirm'), { danger: true }).then(ok => {
      if (!ok) return;
      this.api.disconnectMyEmail().subscribe({
        next: () => this.zone.run(() => {
          this.emailStatus     = null;
          this.emailAddress    = '';
          this.showEmailCompose = false;
          this.loadEmailStatus();
          this.cdr.markForCheck();
        }),
        error: () => {},
      });
    });
  }

  loadEmailTemplates(): void {
    this.api.getEmailTemplates().subscribe({
      next: t => { this.emailTemplates = t; this.cdr.markForCheck(); },
      error: () => {},
    });
  }

  applyEmailTemplate(t: any): void {
    if (!t) return;
    this.emailForm.subject = t.name;
    this.emailForm.body    = t.body;
    this.cdr.markForCheck();
  }

  downloadAttachment(att: { filename: string; mimeType: string; attachmentId: string }, messageId: string): void {
    if (this.downloadingAttachment === att.attachmentId) return;
    this.downloadingAttachment = att.attachmentId;
    this.api.downloadGmailAttachment(messageId, att.attachmentId, att.filename, att.mimeType || 'application/octet-stream').subscribe({
      next: blob => {
        const url = URL.createObjectURL(blob);
        const a   = document.createElement('a');
        a.href     = url;
        a.download = att.filename;
        a.click();
        URL.revokeObjectURL(url);
        this.zone.run(() => { this.downloadingAttachment = ''; this.cdr.markForCheck(); });
      },
      error: () => this.zone.run(() => { this.downloadingAttachment = ''; this.cdr.markForCheck(); }),
    });
  }

  addRecipient(): void {
    const { added, rest } = takeTypedAddresses(this.recipientQuery);
    if (!added.length) return;
    for (const v of added) if (!this.emailForm.recipientList.includes(v)) this.emailForm.recipientList.push(v);
    this.recipientQuery = rest;
    this.showRecipientSug = false;
    this.cdr.markForCheck();
  }

  onRecipientInput(): void {
    const q = this.recipientQuery.toLowerCase();
    if (q.length < 2) { this.showRecipientSug = false; return; }
    this.recipientSuggestions = this.allSuggestions.filter(
      s => (s.email.toLowerCase().includes(q) || (s.name||'').toLowerCase().includes(q))
        && !this.emailForm.recipientList.includes(s.email)
    ).slice(0, 6);
    this.showRecipientSug = this.recipientSuggestions.length > 0;
    this.cdr.markForCheck();
  }

  pickRecipientSug(s: { email: string; name: string }): void {
    if (!this.emailForm.recipientList.includes(s.email)) {
      this.emailForm.recipientList.push(s.email);
    }
    this.recipientQuery   = '';
    this.showRecipientSug = false;
    this.cdr.markForCheck();
  }

  addCc(): void {
    const { added, rest } = takeTypedAddresses(this.ccQuery);
    if (!added.length) return;
    for (const v of added) if (!this.emailForm.ccList.includes(v)) this.emailForm.ccList.push(v);
    this.ccQuery = rest;
    this.showCcSug = false;
    this.cdr.markForCheck();
  }

  onCcInput(): void {
    const q = this.ccQuery.toLowerCase();
    if (q.length < 2) { this.showCcSug = false; return; }
    this.ccSuggestions = this.allSuggestions.filter(
      s => (s.email.toLowerCase().includes(q) || (s.name||'').toLowerCase().includes(q))
        && !this.emailForm.ccList.includes(s.email)
    ).slice(0, 6);
    this.showCcSug = this.ccSuggestions.length > 0;
    this.cdr.markForCheck();
  }

  pickCcSug(s: { email: string; name: string }): void {
    if (!this.emailForm.ccList.includes(s.email)) {
      this.emailForm.ccList.push(s.email);
    }
    this.ccQuery  = '';
    this.showCcSug = false;
    this.cdr.markForCheck();
  }

  /** Parsuje "Name <email>, email2" → ['email1', 'email2'] */
  parseAddressList(header: string): string[] {
    if (!header) return [];
    return decodeAddressEntities(header).split(',').map((s: string) => {
      const m = s.trim().match(/<([^>]+)>/);
      return m ? m[1].trim().toLowerCase() : s.trim().toLowerCase();
    }).filter((s: string) => s.includes('@'));
  }

  firstAddressDisplay(addrStr: string): string {
    return formatAddressDisplay(addrStr);
  }

  extraAddressCount(addrStr: string): number {
    return countExtraAddresses(addrStr);
  }

  decodeAddress(addrStr: string): string {
    return formatAddressListDisplay(addrStr);
  }

  onAttachmentChange(event: Event): void {
    const files = (event.target as HTMLInputElement).files;
    if (files) {
      this.emailAttachments = [...this.emailAttachments, ...Array.from(files)];
    }
    this.cdr.markForCheck();
  }

  removeAttachment(idx: number): void {
    this.emailAttachments.splice(idx, 1);
    this.cdr.markForCheck();
  }

  openDrivePicker(target: 'compose' | 'reply' = 'compose'): void {
    this.drivePickerLoading = true;
    this.driveNeedsReauth   = false;
    this.cdr.markForCheck();

    // Pobierz config i token równolegle
    Promise.all([
      this.api.getDrivePickerConfig().toPromise(),
      this.api.getDriveToken().toPromise(),
    ]).then(([cfg, tok]) => {
      if (!cfg || !tok) { this.drivePickerLoading = false; this.cdr.markForCheck(); return; }

      // Backend wykrył brak scope drive.readonly — skrzynkę firmową musi ponownie połączyć administrator
      if ((tok as any).needsReauth) {
        this.drivePickerLoading = false;
        this.driveNeedsReauth   = true;
        this.cdr.markForCheck();
        return;
      }

      const loadPicker = () => {
        const gapi = (window as any).gapi;
        gapi.load('picker', () => {
          const google = (window as any).google;
          const folderUrl = this.attachmentsFolderUrl;

          // Wyciągnij folder ID z URL (format: .../folders/FOLDER_ID)
          const folderMatch = folderUrl.match(/\/folders\/([a-zA-Z0-9_-]+)/);
          const folderId    = folderMatch ? folderMatch[1] : null;

          let view: any;
          if (folderId) {
            view = new google.picker.DocsView()
              .setParent(folderId)
              .setIncludeFolders(true);
          } else {
            // "shared-with-me" lub inny URL — pokaż wszystkie pliki
            view = new google.picker.DocsView()
              .setIncludeFolders(true)
              .setOwnedByMe(false);
          }

          const picker = new google.picker.PickerBuilder()
            .addView(view)
            .setOAuthToken(tok!.access_token)
            .setDeveloperKey(cfg!.apiKey)
            .setAppId(cfg!.appId)
            .setTitle(this.transloco.translate('crm.email.drivePickerTitle'))
            .enableFeature(google.picker.Feature.MULTISELECT_ENABLED)
            .setCallback((data: any) => {
              if (data.action !== google.picker.Action.PICKED) return;
              const docs: any[] = data.docs || [];
              docs.forEach(doc => this.downloadDriveFileAsAttachment(doc, target));
            })
            .build();

          this.drivePickerLoading = false;
          this.cdr.markForCheck();
          picker.setVisible(true);
        });
      };

      // Załaduj GAPI jeśli jeszcze nie jest załadowany
      if ((window as any).gapi) {
        loadPicker();
      } else {
        const script = document.createElement('script');
        script.src = 'https://apis.google.com/js/api.js';
        script.onload = loadPicker;
        script.onerror = () => { this.drivePickerLoading = false; this.cdr.markForCheck(); };
        document.head.appendChild(script);
      }
    }).catch(() => {
      this.drivePickerLoading = false;
      this.cdr.markForCheck();
    });
  }

  private downloadDriveFileAsAttachment(
    doc: { id: string; name: string; mimeType: string },
    target: 'compose' | 'reply' = 'compose',
  ): void {
    this.api.downloadDriveFile(doc.id).subscribe({
      next: blob => {
        const file = new File([blob], doc.name, { type: blob.type || doc.mimeType || 'application/octet-stream' });
        if (target === 'reply') {
          this.msgModalAttachments = [...this.msgModalAttachments, file];
        } else {
          this.emailAttachments = [...this.emailAttachments, file];
        }
        this.cdr.markForCheck();
      },
      error: (err) => {
        const msg = localizedApiErrorMessage(err?.error?.error, this.transloco) || this.transloco.translate<string>('crm.email.driveDownloadFailed');
        if (target === 'reply') {
          this.msgModalError = msg;
        } else {
          this.emailError = msg;
        }
        this.cdr.markForCheck();
      },
    });
  }

  emailErrorCount(): number {
    return (this.emailForm.recipientList?.length ? 0 : 1) + (this.emailForm.subject?.trim() ? 0 : 1);
  }

  sendEmail(): void {
    this.addRecipient();
    this.addCc();
    if (!this.lead) return;
    if (this.emailErrorCount() > 0) {
      this.emailSubmitted = true;
      this.cdr.markForCheck();
      return;
    }
    this.emailSubmitted = false;
    this.sendingEmail = true;
    this.emailError   = '';

    // Provider is whatever the tenant has active — never chosen in this form.
    const provider = this.emailProviderKey || 'gmail';

    const onSuccess = (result: GmailSendResult) => {
      this.zone.run(() => {
        const wasReply      = !!this.emailForm.threadId;
        const replyThreadId = this.emailForm.threadId;
        if (!wasReply && this.lead) {
          const newAct: any = {
            id: result.activityId,
            type: 'email',
            title: this.emailForm.subject,
            body: this.emailForm.body,
            gmail_thread_id:  result.threadId,
            gmail_message_id: result.messageId,
            email_provider:   provider,
            activity_at: new Date().toISOString(),
            created_by: this.auth.user()?.id || null,
            created_by_name: this.auth.user()?.display_name || null,
            is_read: true,
          };
          this.lead = { ...this.lead, activities: [newAct, ...(this.lead.activities || [])] };
        } else if (replyThreadId && this.lead) {
          this.getLeadThreadObs(replyThreadId).subscribe({
            next: res => this.zone.run(() => {
              this.threadMessages  = res.messages;
              this.threadCanReply  = res.canReply;
              this.threadOwnerEmail = res.ownerEmail;
              this.openThreadId    = replyThreadId;
              // Keep the card expanded under the newly-created activity's id —
              // emailActivities groups by gmail_thread_id and always shows the
              // highest-id row as the card's representative, so once
              // lead.activities refreshes (poller, tab switch, "Sprawdź nowe")
              // the card would otherwise collapse under the stale old id.
              this.expandedEmailId = result.activityId;
              this.cdr.markForCheck();
            }),
            error: () => {},
          });
        }
        this.sendingEmail          = false;
        this.showEmailCompose      = false;
        this.midTab                = 'emails';
        if (this.lead) {
          this.api.getLead(this.lead.id).subscribe({
            next: (fresh: any) => this.zone.run(() => {
              if (this.lead) {
                (this.lead as any).extra_contacts = fresh.extra_contacts || [];
                this.cdr.markForCheck();
              }
            }),
            error: () => {},
          });
        }
        if (this.settings.settings().crm_training_mode) {
          setTimeout(() => this.refreshEmailActivities(), 47_000);
        }
        this.cdr.markForCheck();
      });
    };

    const onError = (err: any) => {
      this.zone.run(() => {
        this.emailError   = localizedApiErrorMessage(err?.error?.error, this.transloco) || this.transloco.translate('crm.email.sendFailed');
        this.sendingEmail = false;
        this.cdr.markForCheck();
      });
    };

    const fd = new FormData();
    fd.append('to', this.emailForm.recipientList.join(','));
    if (this.emailForm.ccList?.length) fd.append('cc', this.emailForm.ccList.join(','));
    fd.append('subject', this.emailForm.subject);
    fd.append('body', trimEdgeEmptyHtml(this.emailForm.body || ''));
    if (this.emailForm.threadId)   fd.append('threadId',   this.emailForm.threadId);
    if (this.emailForm.inReplyTo)  fd.append('inReplyTo',  this.emailForm.inReplyTo);
    if (this.emailForm.references) fd.append('references', this.emailForm.references);
    this.emailAttachments.forEach(f => fd.append('attachments', f, f.name));
    this.api.sendLeadEmailUnified(this.lead.id, fd).subscribe({ next: onSuccess, error: onError });
  }

  // Normalizes to GmailThreadResponse regardless of provider. All three
  // providers are per-user (same ownership model as Gmail) — every
  // provider's endpoint returns the wrapper shape natively.
  private getLeadThreadObs(threadId: string) {
    const act = (this.lead?.activities || []).find((a: any) => a.gmail_thread_id === threadId && a.type === 'email');
    if (act?.email_provider === 'outlook') {
      return this.api.getLeadEmailThreadOutlook(this.lead!.id, threadId);
    }
    if (act?.email_provider === 'zoho') {
      return this.api.getLeadEmailThreadZoho(this.lead!.id, threadId);
    }
    return this.api.getLeadEmailThread(this.lead!.id, threadId);
  }

  openThread(threadId: string): void {
    if (!this.lead) return;
    if (this.openThreadId === threadId) {
      this.openThreadId = '';
      this.threadMessages = [];
      this.cdr.markForCheck();
      return;
    }
    this.openThreadId = threadId;
    this.loadingThread = true;
    this.getLeadThreadObs(threadId).subscribe({
      next: res => this.zone.run(() => {
        if (this.openThreadId !== threadId) return;
        this.threadMessages = res.messages;
        this.threadCanReply = res.canReply;
        this.threadOwnerEmail = res.ownerEmail;
        this.threadUnavailableReason = res.unavailable ? (res.reason || null) : null;
        this.loadingThread = false;
        this.markThreadRead(threadId);
        this.cdr.markForCheck();
      }),
      error: () => this.zone.run(() => {
        if (this.openThreadId !== threadId) return;
        this.loadingThread = false;
        this.cdr.markForCheck();
      }),
    });
  }

  showThread(threadId: string): void {
    if (!this.lead) return;
    this.showThreadModal = true;
    this.loadingThread   = true;
    this.threadMessages  = [];
    this.cdr.markForCheck();
    this.getLeadThreadObs(threadId).subscribe({
      next: res => this.zone.run(() => {
        this.threadMessages = res.messages;
        this.threadCanReply = res.canReply;
        this.threadOwnerEmail = res.ownerEmail;
        this.threadUnavailableReason = res.unavailable ? (res.reason || null) : null;
        this.loadingThread = false;
        this.cdr.markForCheck();
      }),
      error: () => this.zone.run(() => { this.loadingThread = false; this.cdr.markForCheck(); }),
    });
  }

  replyToThread(a: any): void {
    if (this.openThreadId === a.gmail_thread_id && this.threadMessages.length > 0) {
      this._applyThreadReply(a.gmail_thread_id);
    } else {
      if (!this.lead) return;
      this.openThreadId = a.gmail_thread_id;
      this.getLeadThreadObs(a.gmail_thread_id).subscribe({
        next: res => this.zone.run(() => {
          this.threadMessages = res.messages;
          this.threadCanReply = res.canReply;
          this.threadOwnerEmail = res.ownerEmail;
          this.cdr.markForCheck();
          this._applyThreadReply(a.gmail_thread_id);
        }),
        error: () => this.zone.run(() => this._applyThreadReply(a.gmail_thread_id)),
      });
    }
  }

  private _applyThreadReply(threadId: string): void {
    // Not the thread's owner — open compose prefilled with the same
    // recipient, but as a brand-new email from the current user's own
    // account (no threadId/inReplyTo/references tying it to a thread they
    // don't own; Gmail threads live in one Google account).
    const canReplyInThread = this.threadCanReply;
    const m = this.threadMessages[this.threadMessages.length - 1];
    this.openEmailModal(canReplyInThread ? threadId : undefined);
    if (!canReplyInThread) {
      this.emailError = this.threadOwnerEmail
        ? this.transloco.translate('crm.email.thread.notOwnerCompose', { owner: this.threadOwnerEmail })
        : this.transloco.translate('crm.email.thread.notOwnerComposeUnknown');
    }
    if (m) {
      if (!this.emailForm.subject)
        this.emailForm.subject = m.subject?.startsWith('Re:') ? m.subject : `Re: ${m.subject || ''}`;
      const fromAddrs    = this.parseAddressList(m.from);
      const toAddrs      = this.parseAddressList(m.to);
      const activeEmail  = this.emailAddress;
      const isReceived   = fromAddrs.length > 0 && !isSameMailboxAddress(fromAddrs[0], activeEmail);
      this.emailForm.recipientList = isReceived ? fromAddrs : toAddrs;
      if (m.cc) this.emailForm.ccList = this.parseAddressList(m.cc);
      if (canReplyInThread) {
        this.emailForm.inReplyTo  = m.messageIdHeader || '';
        this.emailForm.references = this.buildReferences(this.threadMessages);
      }
      this.emailForm.body = '';
      this.focusEmailBodyTop();
    }
    this.cdr.markForCheck();
  }

  replyToCurrentThread(): void {
    this.showThreadModal = false;
    const m = this.threadMessages[this.threadMessages.length - 1];
    this._applyThreadReply(m?.threadId || '');
  }

  openMsgModal(m: any): void {
    this.msgModalMsg    = m;
    this.msgModalReply  = false;
    this.msgModalError  = '';
    this.msgModalSending = false;
    this.showMsgModal   = true;
    this.markMsgRead(m);
    this.cdr.markForCheck();
  }

  toggleEmailExpand(a: any): void {
    if (!this.lead) return;
    if (this.expandedEmailId === a.id) {
      this.expandedEmailId = null;
      this.showReplyInline = false;
      this.openThreadId   = '';
      this.threadMessages = [];
      this.loadingThread  = false;
      this.cdr.markForCheck();
      return;
    }
    this.expandedEmailId = a.id;
    this.showReplyInline = false;
    this.openThreadId    = '';
    this.threadMessages  = [];
    this.loadingThread   = false;
    this.cdr.markForCheck();
    if (!a.is_read && !a.gmail_thread_id) {
      this.markActivityRead(a.id);
      this.api.patchLeadActivityRead(this.lead.id, a.id, true).subscribe({ error: () => {} });
    }
    if (a.gmail_thread_id && !this.settings.settings().crm_training_mode) {
      this.openThread(a.gmail_thread_id);
    }
  }

  startInlineReply(a: any): void {
    if (!this.lead) return;
    this.inlineReplySubmitted = false;
    const activeEmail = this.emailAddress;

    // Determine recipient and inReplyTo from last thread message if available
    const lastMsg = this.threadMessages.length > 0
      ? this.threadMessages[this.threadMessages.length - 1]
      : null;

    let replyRecipients: string[];
    let replySubject: string;
    let replyInReplyTo = '';

    if (lastMsg) {
      const fromAddrs = this.parseAddressList(lastMsg.from || '');
      const toAddrs   = this.parseAddressList(lastMsg.to   || '');
      // Incoming when the sender is not the CRM user's mailbox
      const isIncoming = fromAddrs.length > 0 && !isSameMailboxAddress(fromAddrs[0], activeEmail);
      replyRecipients  = isIncoming ? fromAddrs : toAddrs;
      replySubject     = lastMsg.subject?.startsWith('Re:') ? lastMsg.subject : `Re: ${lastMsg.subject || a.title || ''}`;
      replyInReplyTo   = lastMsg.messageIdHeader || '';
    } else {
      const subj      = a.title || '';
      replySubject    = subj.startsWith('Re:') ? subj : `Re: ${subj}`;
      replyRecipients = this.lead.email ? [this.lead.email] : [];
    }

    // Not the thread's owner — this must go out as a brand-new email from the
    // current user's own account, not a reply tied to a thread they don't own
    // (Gmail threads live in one Google account).
    const canReplyInThread = this.threadCanReply;

    this.inlineReplyForm = {
      subject:       replySubject,
      body:          '',
      recipientList: replyRecipients,
      ccList:        [],
      threadId:      canReplyInThread ? (a.gmail_thread_id || '') : '',
      inReplyTo:     canReplyInThread ? replyInReplyTo : '',
      references:    canReplyInThread && lastMsg ? this.buildReferences(this.threadMessages) : '',
      emailProvider: a.email_provider || 'gmail',
    };
    this.inlineReplyRecipientQuery = '';
    this.inlineReplyCcQuery        = '';
    this.inlineReplySending        = false;
    this.inlineReplyError          = canReplyInThread ? '' : (this.threadOwnerEmail
      ? this.transloco.translate('crm.email.thread.notOwnerReply', { owner: this.threadOwnerEmail })
      : this.transloco.translate('crm.email.thread.notOwnerReplyUnknown'));
    this.inlineReplyAttachments    = [];
    // Recipient/CC/subject must be immediately visible and editable on reply
    // — not hidden behind the "Szczegóły" toggle.
    this.showReplyDetails          = true;
    this.showReplyInline           = true;
    this.cdr.markForCheck();
  }

  cancelInlineReply(): void {
    this.showReplyInline      = false;
    this.showReplyDetails     = false;
    this.inlineReplyForm      = { subject: '', body: '', recipientList: [], ccList: [], threadId: '', inReplyTo: '', references: '' };
    this.cdr.markForCheck();
  }

  addInlineReplyRecipient(): void {
    const { added, rest } = takeTypedAddresses(this.inlineReplyRecipientQuery);
    if (!added.length) return;
    for (const v of added) if (!this.inlineReplyForm.recipientList.includes(v)) this.inlineReplyForm.recipientList.push(v);
    this.inlineReplyRecipientQuery = rest;
    this.cdr.markForCheck();
  }

  addInlineReplyCc(): void {
    const { added, rest } = takeTypedAddresses(this.inlineReplyCcQuery);
    if (!added.length) return;
    for (const v of added) if (!this.inlineReplyForm.ccList.includes(v)) this.inlineReplyForm.ccList.push(v);
    this.inlineReplyCcQuery = rest;
    this.cdr.markForCheck();
  }

  onInlineReplyAttachmentChange(event: Event): void {
    const files = (event.target as HTMLInputElement).files;
    if (files) this.inlineReplyAttachments = [...this.inlineReplyAttachments, ...Array.from(files)];
    this.cdr.markForCheck();
  }

  removeInlineReplyAttachment(i: number): void {
    this.inlineReplyAttachments.splice(i, 1);
    this.cdr.markForCheck();
  }

  inlineReplyErrorCount(): number {
    const form = this.inlineReplyForm;
    return (form.recipientList?.length ? 0 : 1) + (form.subject?.trim() ? 0 : 1) + (form.body?.trim() ? 0 : 1);
  }

  sendInlineReply(): void {
    this.addInlineReplyRecipient();
    this.addInlineReplyCc();
    if (!this.lead) return;
    if (this.inlineReplyErrorCount() > 0) {
      this.inlineReplySubmitted = true;
      // Recipient and subject sit in the collapsed details — open them so their errors are visible.
      if (!this.inlineReplyForm.recipientList?.length || !this.inlineReplyForm.subject?.trim()) this.showReplyDetails = true;
      this.cdr.markForCheck();
      return;
    }
    this.inlineReplySubmitted = false;
    this.inlineReplySending = true;
    this.inlineReplyError   = '';
    this.cdr.markForCheck();

    const onSuccess = (result: GmailSendResult) => this.zone.run(() => {
      const replyThreadId = this.inlineReplyForm.threadId;
      this.inlineReplySending  = false;
      this.showReplyInline     = false;
      this.showReplyDetails    = false;
      if (replyThreadId && this.lead) {
        this.getLeadThreadObs(replyThreadId).subscribe({
          next: res => this.zone.run(() => {
            this.threadMessages   = res.messages;
            this.threadCanReply   = res.canReply;
            this.threadOwnerEmail = res.ownerEmail;
            this.openThreadId     = replyThreadId;
            // See sendEmail()'s reply branch — keeps the card expanded under
            // the new activity's id instead of the now-stale previous one.
            this.expandedEmailId  = result.activityId;
            this.cdr.markForCheck();
          }),
          error: () => {},
        });
      }
      this.cdr.markForCheck();
    });
    const onError = (err: any) => this.zone.run(() => {
      this.inlineReplyError   = localizedApiErrorMessage(err?.error?.error, this.transloco) || this.transloco.translate('crm.email.reply.sendFailed');
      this.inlineReplySending = false;
      this.cdr.markForCheck();
    });

    const fd = new FormData();
    fd.append('to', this.inlineReplyForm.recipientList.join(','));
    if (this.inlineReplyForm.ccList?.length) fd.append('cc', this.inlineReplyForm.ccList.join(','));
    fd.append('subject', this.inlineReplyForm.subject);
    fd.append('body', trimEdgeEmptyHtml(this.inlineReplyForm.body || ''));
    if (this.inlineReplyForm.threadId)   fd.append('threadId',   this.inlineReplyForm.threadId);
    if (this.inlineReplyForm.inReplyTo)  fd.append('inReplyTo',  this.inlineReplyForm.inReplyTo);
    if (this.inlineReplyForm.references) fd.append('references', this.inlineReplyForm.references);
    this.inlineReplyAttachments.forEach(f => fd.append('attachments', f, f.name));

    this.api.sendLeadEmailUnified(this.lead.id, fd).subscribe({ next: onSuccess, error: onError });
  }

  selectEmailForPanel(a: any): void { this.toggleEmailExpand(a); }

  isMessageRead(m: any): boolean {
    return m.is_read !== false;
  }

  hasUnreadInActivity(a: any): boolean {
    return !a.is_read;
  }

  markMsgRead(m: any): void {
    if (!this.lead || m.is_read !== false || m.created_by !== null) return;
    m.is_read = true;
    this.cdr.markForCheck();
    this.api.patchEmailMessageRead(m.id, true).subscribe({ error: () => {} });
  }

  toggleMsgRead(m: any): void {
    if (!this.lead || m.created_by !== null) return;
    const newVal = !m.is_read;
    m.is_read = newVal;
    this.cdr.markForCheck();
    this.api.patchEmailMessageRead(m.id, newVal).subscribe({ error: () => {} });
  }

  closeMsgModal(): void {
    this.showMsgModal        = false;
    this.msgModalMsg         = null;
    this.msgModalReply       = false;
    this.msgModalAttachments = [];
    this.cdr.markForCheck();
  }

  startMsgReply(): void {
    const m = this.msgModalMsg;
    if (!m) return;
    this.msgReplySubmitted = false;
    const activeEmail = this.emailAddress;
    const fromAddrs   = this.parseAddressList(m.from);
    const toAddrs     = this.parseAddressList(m.to);
    const isReceived  = fromAddrs.length > 0 && !isSameMailboxAddress(fromAddrs[0], activeEmail);
    // Not the thread's owner — send as a brand-new email from the current
    // user's own account, not a reply tied to a thread they don't own.
    const canReplyInThread = this.threadCanReply;
    this.msgModalForm = {
      subject:       m.subject?.startsWith('Re:') ? m.subject : `Re: ${m.subject || ''}`,
      body:          '',
      threadId:      canReplyInThread ? m.threadId : '',
      inReplyTo:     canReplyInThread ? (m.messageIdHeader || '') : '',
      references:    canReplyInThread ? this.buildReferences(this.threadMessages) : '',
      recipientList: isReceived ? fromAddrs : toAddrs,
      ccList:        m.cc ? this.parseAddressList(m.cc) : [],
    };
    this.msgModalRecipientQuery = '';
    this.msgModalCcQuery        = '';
    this.msgModalAttachments    = [];
    this.msgModalReply = true;
    this.msgModalError = canReplyInThread ? '' : (this.threadOwnerEmail
      ? this.transloco.translate('crm.email.thread.notOwnerReply', { owner: this.threadOwnerEmail })
      : this.transloco.translate('crm.email.thread.notOwnerReplyUnknown'));
    this.cdr.markForCheck();
    this.focusEmailBodyTop('msg-reply-textarea');
  }

  onMsgReplyAttachmentChange(event: Event): void {
    const files = (event.target as HTMLInputElement).files;
    if (files) this.msgModalAttachments = [...this.msgModalAttachments, ...Array.from(files)];
    this.cdr.markForCheck();
  }

  removeMsgReplyAttachment(i: number): void {
    this.msgModalAttachments = this.msgModalAttachments.filter((_, idx) => idx !== i);
    this.cdr.markForCheck();
  }

  msgReplyErrorCount(): number {
    return (this.msgModalForm.recipientList?.length ? 0 : 1) + (this.msgModalForm.subject?.trim() ? 0 : 1);
  }

  sendMsgReply(): void {
    // flush raw inputs
    this.pushMsgRecipient();
    this.pushMsgCc();
    if (!this.lead) return;
    if (this.msgReplyErrorCount() > 0) {
      this.msgReplySubmitted = true;
      this.cdr.markForCheck();
      return;
    }
    this.msgReplySubmitted = false;
    this.msgModalSending = true;
    this.msgModalError   = '';

    const onSuccess = (result: GmailSendResult) => this.zone.run(() => {
      const replyThreadId = this.msgModalForm.threadId || this.msgModalMsg?.threadId;
      this.msgModalSending = false;
      this.msgModalReply   = false;
      this.closeMsgModal();
      if (replyThreadId && this.lead) {
        this.getLeadThreadObs(replyThreadId).subscribe({
          next: res => this.zone.run(() => {
            this.threadMessages  = res.messages;
            this.threadCanReply  = res.canReply;
            this.threadOwnerEmail = res.ownerEmail;
            this.openThreadId    = replyThreadId;
            // See sendEmail()'s reply branch — keeps the card expanded under
            // the new activity's id instead of the now-stale previous one.
            this.expandedEmailId = result.activityId;
            this.cdr.markForCheck();
          }),
          error: () => {},
        });
      }
      if (this.lead) {
        this.api.getLead(this.lead.id).subscribe({
          next: (fresh: any) => this.zone.run(() => {
            if (this.lead) {
              (this.lead as any).extra_contacts = fresh.extra_contacts || [];
              this.cdr.markForCheck();
            }
          }),
          error: () => {},
        });
      }
      this.cdr.markForCheck();
    });
    const onError = (err: any) => this.zone.run(() => {
      this.msgModalError   = localizedApiErrorMessage(err?.error?.error, this.transloco) || this.transloco.translate('crm.email.reply.sendFailed');
      this.msgModalSending = false;
      this.cdr.markForCheck();
    });

    const fd = new FormData();
    fd.append('to', this.msgModalForm.recipientList.join(','));
    if (this.msgModalForm.ccList?.length) fd.append('cc', this.msgModalForm.ccList.join(','));
    fd.append('subject', this.msgModalForm.subject);
    fd.append('body',    (this.msgModalForm.body || ''));
    if (this.msgModalForm.threadId)   fd.append('threadId',   this.msgModalForm.threadId);
    if (this.msgModalForm.inReplyTo)  fd.append('inReplyTo',  this.msgModalForm.inReplyTo);
    if (this.msgModalForm.references) fd.append('references', this.msgModalForm.references);
    this.msgModalAttachments.forEach(f => fd.append('attachments', f, f.name));
    this.api.sendLeadEmailUnified(this.lead.id, fd).subscribe({ next: onSuccess, error: onError });
  }

  viewAttachment(att: any, msgId: string): void {
    const base = `/api/crm/${this.emailProviderKey || 'gmail'}`;
    let url = '';
    if (att.attachmentId) {
      url = `${base}/attachment/${msgId}/${att.attachmentId}?filename=${encodeURIComponent(att.filename)}&mime=${encodeURIComponent(att.mimeType||'')}`;
    } else if (att.blobPath !== undefined) {
      url = `${base}/sent-attachment/${msgId}?filename=${encodeURIComponent(att.filename)}&mime=${encodeURIComponent(att.mimeType||'')}`;
    }
    if (url) window.open(url, '_blank');
  }

  async downloadAtt(att: any, msgId: string): Promise<void> {
    const base = `/api/crm/${this.emailProviderKey || 'gmail'}`;
    let url = '';
    if (att.attachmentId) {
      url = `${base}/attachment/${msgId}/${att.attachmentId}?filename=${encodeURIComponent(att.filename)}&mime=${encodeURIComponent(att.mimeType||'')}`;
    } else if (att.blobPath !== undefined) {
      url = `${base}/sent-attachment/${msgId}?filename=${encodeURIComponent(att.filename)}&mime=${encodeURIComponent(att.mimeType||'')}`;
    }
    if (!url) return;
    try {
      const resp = await fetch(url, { credentials: 'include' });
      const blob = await resp.blob();
      const a    = document.createElement('a');
      a.href     = URL.createObjectURL(blob);
      a.download = att.filename || 'attachment';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    } catch (e) { console.error('[downloadAtt]', e); }
  }

  markEmailsRead(): void {}


  private buildReferences(messages: any[]): string {
    return (messages || []).map((m: any) => m.messageIdHeader).filter(Boolean).join(' ');
  }

  stripHtml(html: string): string {
    if (!html) return '';
    return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  }

  private focusEmailBodyTop(textareaId: string = 'email-body-textarea'): void {
    // Przesuń kursor na początek pola treści (przed cytowaną korespondencją)
    setTimeout(() => {
      const el = document.getElementById(textareaId) as HTMLTextAreaElement | null;
      if (el) { el.focus(); el.setSelectionRange(0, 0); el.scrollTop = 0; }
    }, 50);
  }

  get newEmailCount(): number {
    if (!this.lead) return 0;
    return (this.lead.activities || []).filter(
      (a: any) => a.type === 'email' && !a.is_read
    ).length;
  }

  pushMsgRecipient(): void {
    const { added, rest } = takeTypedAddresses(this.msgModalRecipientQuery);
    for (const v of added) if (!this.msgModalForm.recipientList.includes(v)) this.msgModalForm.recipientList.push(v);
    this.msgModalRecipientQuery = rest;
    this.cdr.markForCheck();
  }

  pushMsgCc(): void {
    const { added, rest } = takeTypedAddresses(this.msgModalCcQuery);
    for (const v of added) if (!this.msgModalForm.ccList.includes(v)) this.msgModalForm.ccList.push(v);
    this.msgModalCcQuery = rest;
    this.cdr.markForCheck();
  }

  // ── Reszta metod (bez zmian) ─────────────────────────────────────────────────

  openEdit() {
    if (!this.lead) return;
    this.editForm = {
      company:      this.lead.company,
      stage:        this.lead.stage,
      hot:          this.lead.hot,
      contact_name: this.lead.contact_name || '',
      contact_title:this.lead.contact_title || '',
      email:        this.lead.email || '',
      phone:        this.lead.phone || '',
      nip:          (this.lead as any).nip || '',
      value_pln:                this.lead.value_pln ?? null,
      annual_turnover_currency: this.lead.annual_turnover_currency || 'PLN',
      online_pct:           this.lead.online_pct != null ? String(this.lead.online_pct) : '',
      probability:  this.lead.probability ?? null,
      close_date:         this.isoToDateInput(this.lead.close_date),
      first_contact_date: this.isoToDateInput(this.lead.first_contact_date),
      source:       this.lead.source || '',
      industry:     this.lead.industry || '',
      assigned_to:  this.lead.assigned_to || '',
      tagsStr:      (this.lead.tags || []).join(', '),
      notes:        this.lead.notes || '',
      agent_name:   (this.lead as any).agent_name || '',
      agent_email:  (this.lead as any).agent_email || '',
      agent_phone:  (this.lead as any).agent_phone || '',
      website:      (this.lead as any).website || '',
      lost_reason:  this.lead.lost_reason || '',
    };
    this.editNipError = '';
    this.editSubmitted = false;
    this.saveError = '';
    this.detailEnrichDone = false;
    // Zawsze inicjalizuj extraContacts z aktualnych danych leada przy otwarciu formularza
    this.extraContacts = ((this.lead as any).extra_contacts || []).map((ec: any) => ({
      id:            ec.id,
      contact_name:  ec.contact_name  || null,
      contact_title: ec.contact_title || null,
      email:         ec.email         || null,
      phone:         ec.phone         || null,
    }));
    if (this.extraContacts.length === 0) this.addExtraContact();
    if (!this.crmUsers.length) {
      this.api.getCrmUsers().subscribe({
        next: u => { this.zone.run(() => { this.crmUsers = u; this.cdr.markForCheck(); }); },
        error: () => {},
      });
    }
    this.customValues = {};
    this.showEdit = true;
  }

  saveLead() {
    if (!this.lead) return;
    this.editSubmitted = true;
    this.saveError = '';
    this.validateEditNip();
    if (!this.editForm.company || this.editNipError || this.editErrors.length > 0 || amountError(this.editForm.value_pln)) {
      scrollToFirstFieldError();
      return;
    }
    this.saving = true;
    const payload: Partial<Lead> = {
      company:       this.editForm.company,
      stage:         this.editForm.stage,
      hot:           this.editForm.hot,
      contact_name:  this.editForm.contact_name || null,
      contact_title: this.editForm.contact_title || null,
      email:         this.editForm.email || null,
      phone:         this.editForm.phone || null,
      nip:           this.editForm.nip ? this.editForm.nip.trim().toUpperCase() : null,
      value_pln:                this.editForm.value_pln != null && this.editForm.value_pln !== '' ? +this.editForm.value_pln : null,
      annual_turnover_currency: this.editForm.annual_turnover_currency || 'PLN',
      online_pct:               this.editForm.online_pct !== '' && this.editForm.online_pct != null ? +this.editForm.online_pct : null,
      probability:   this.editForm.probability != null && this.editForm.probability !== '' ? +this.editForm.probability : null,
      close_date:    this.editForm.close_date || null,
      first_contact_date: this.editForm.first_contact_date || null,
      source:        this.editForm.source || null,
      industry:      this.editForm.industry || null,
      assigned_to:   this.editForm.assigned_to || null,
      tags:          this.editForm.tagsStr ? this.editForm.tagsStr.split(',').map((t: string) => t.trim()).filter(Boolean) : [],
      notes:         this.editForm.notes || null,
      lost_reason:   this.stages.isLost(this.editForm.stage) ? (this.editForm.lost_reason || null) : null,
      agent_name:    this.editForm.source === 'agent' ? (this.editForm.agent_name || null) : null,
      agent_email:   this.editForm.source === 'agent' ? (this.editForm.agent_email || null) : null,
      agent_phone:   this.editForm.source === 'agent' ? (this.editForm.agent_phone || null) : null,
      website:       (this.editForm.website || null) as any,
      logo_url:      ((this.editForm as any).logo_url || null) as any,
      // Puste = formularz nie dotknął pól dodatkowych; backend pomija wtedy kolumnę.
      ...(Object.keys(this.customValues).length ? { custom_values: this.customValues } : {}),
    } as any;
    this.api.updateLead(this.lead.id, payload, { showsOwnError: true }).subscribe({
      next: updated => {
        this.zone.run(() => {
          this.lead = { ...this.lead!, ...updated, activities: this.lead!.activities };
          this.customValues = {};
          if (this.editForm.assigned_to) {
            const u = this.crmUsers.find(x => x.id === this.editForm.assigned_to);
            if (u) this.lead!.assigned_to_name = u.display_name;
          } else {
            this.lead!.assigned_to_name = null;
          }
          // Zapisz dodatkowe kontakty (pomiń puste)
          const nonEmpty = this.extraContacts.filter(ec => !this.isContactEmpty(ec));
          // Optymistycznie ustaw widok — bez czekania na odpowiedź backendu
          (this.lead as any).extra_contacts = nonEmpty;
          this.saving = false;
          this.showEdit = false;
          this.historyLoaded = false;
          this.loadHistory();
          if (updated.logo_url && !this.logoSasUrl) this.loadLogoSas();
          this.cdr.markForCheck();
          // Zapis do bazy — po odpowiedzi podmień na rekordy z ID z bazy
          this.api.saveLeadContacts(this.lead!.id, nonEmpty).subscribe({
            next: contacts => { (this.lead as any).extra_contacts = contacts; this.cdr.markForCheck(); },
            error: () => {},
          });
        });
      },
      error: (err: any) => { this.zone.run(() => {
        this.saving = false;
        if (err?.status === 409) { this.editNipError = this.transloco.translate('crm.leadDetail.nip.duplicate'); scrollToFirstFieldError(); }
        else this.saveError = describeHttpError(err, this.transloco);
        this.cdr.markForCheck();
      }); },
    });
  }

  runDetailEnrich() {
    const domain = (this.editForm.website || '').trim();
    if (!domain) {
      this.enrichSubmitted = true;
      this.cdr.markForCheck();
      return;
    }
    this.enrichSubmitted = false;
    this.detailEnriching  = true;
    this.editNipError = '';
    this.detailEnrichDone = false;
    this.cdr.markForCheck();
    this.api.enrichDomain(domain).subscribe({
      next: (r: any) => this.zone.run(() => {
        this.detailEnriching  = false;
        this.detailEnrichDone = true;
        if (r.company && !this.editForm.company)  this.editForm.company = r.company;
        if (r.email   && !this.editForm.email)    this.editForm.email   = r.email;
        if (r.phone   && !this.editForm.phone)    this.editForm.phone   = r.phone;
        if (r.logo_blob_path) {
          (this.editForm as any).logo_url = r.logo_blob_path;
          (this.lead as any).logo_url     = r.logo_blob_path;
          this.loadLogoSas();
        }
        this.cdr.markForCheck();
      }),
      error: () => this.zone.run(() => { this.detailEnriching = false; this.cdr.markForCheck(); }),
    });
  }

  loadLogoSas(): void {
    if (!this.lead?.logo_url) return;
    this.api.getLeadLogoImg(this.lead.id).subscribe({
      next: blobUrl => this.zone.run(() => { this.logoSasUrl = `url('${blobUrl}')`; this.cdr.markForCheck(); }),
      error: () => {},
    });
  }

  priorityLabel(p: string): string {
    const known = ['asap', 'important', 'medium', 'low'];
    return known.includes(p) ? this.transloco.translate('crm.labels.priorities.' + p) : p;
  }

  // ── Modal aktywności ────────────────────────────────────────────────────────
  actTypeName(type: string): string {
    const known = ['task', 'call', 'email', 'meeting', 'note', 'training', 'qbr', 'doc_sent', 'opportunity', 'marketing_email'];
    return known.includes(type) ? this.transloco.translate('crm.labels.activityTypes.' + type) : type;
  }

  actStatusLabel(s: string): string {
    const status = s === 'closed' || s === 'open' ? s : 'new';
    return this.transloco.translate('crm.labels.activityStatuses.' + status);
  }

  isActOverdue(activityAt: string): boolean {
    return new Date(activityAt) < new Date(new Date().toDateString());
  }

  isActToday(activityAt: string): boolean {
    const d = new Date(activityAt);
    const now = new Date();
    return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  }

  private toLocalDT(iso: string): string {
    const d = new Date(iso);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  private toUtcISO(localDT: string | null | undefined): string | null {
    if (!localDT) return null;
    return new Date(localDT).toISOString();
  }

  openActModal(a: any): void {
    this.selectedAct          = a;
    this.actModalEditMode     = false;
    if (!this.crmUsers.length) {
      this.api.getCrmUsers().subscribe({
        next: u => { this.zone.run(() => { this.crmUsers = u; this.cdr.markForCheck(); }); },
        error: () => {},
      });
    }
    this.cdr.markForCheck();
  }

  closeActModal(): void {
    this.selectedAct      = null;
    this.actModalEditMode = false;
    this.cdr.markForCheck();
  }

  startEditActModal(): void {
    const a = this.selectedAct;
    if (!a) return;
    this.actEditForm = {
      type:             a.type,
      title:            a.title,
      body:             a.body || '',
      activity_at:      a.activity_at ? this.toLocalDT(a.activity_at) : '',
      assigned_to:      a.assigned_to || '',
      duration_min:     a.duration_min ?? '',
      meeting_location: a.meeting_location || '',
      participants:     a.participants || '',
    };
    this.actModalEditMode = true;
    this.cdr.markForCheck();
  }

  confirmCloseActModal(): void {
    const a = this.selectedAct;
    if (!a || !this.lead) return;
    this.savingActivity = true;
    this.api.updateLeadActivity(this.lead.id, a.id, { status: 'closed' }).subscribe({
      next: updated => {
        this.zone.run(() => {
          if (this.lead) {
            this.lead = {
              ...this.lead,
              activities: (this.lead.activities || []).map(x => x.id === a.id ? { ...x, ...updated } : x),
            };
          }
          this.selectedAct     = { ...a, ...updated };
          this.savingActivity  = false;
          this.cdr.markForCheck();
        });
      },
      error: () => { this.zone.run(() => { this.savingActivity = false; this.cdr.markForCheck(); }); },
    });
  }

  saveEditActivityModal(): void {
    const a = this.selectedAct;
    if (!a || !this.lead) return;
    if (!this.actEditForm.title?.trim()) {
      this.actEditSubmitted = true;
      this.cdr.markForCheck();
      return;
    }
    this.actEditSubmitted = false;
    this.savingActivity = true;
    const payload: any = {
      type:        this.actEditForm.type,
      title:       this.actEditForm.title,
      body:        this.actEditForm.body || null,
      activity_at: this.toUtcISO(this.actEditForm.activity_at),
      assigned_to: this.actEditForm.assigned_to || null,
    };
    if (this.actEditForm.type === 'meeting') {
      if (this.actEditForm.duration_min !== '') payload.duration_min = +this.actEditForm.duration_min;
      payload.meeting_location = this.actEditForm.meeting_location || null;
      payload.participants     = this.actEditForm.participants || null;
    }
    this.api.updateLeadActivity(this.lead.id, a.id, payload).subscribe({
      next: updated => {
        this.zone.run(() => {
          if (this.lead) {
            this.lead = {
              ...this.lead,
              activities: (this.lead.activities || []).map(x => x.id === a.id ? { ...x, ...updated } : x),
            };
          }
          this.selectedAct      = { ...a, ...updated };
          this.actModalEditMode = false;
          this.savingActivity   = false;
          this.cdr.markForCheck();
        });
      },
      error: () => { this.zone.run(() => { this.savingActivity = false; this.cdr.markForCheck(); }); },
    });
  }

  canEditActivity(a: any): boolean {
    const u = this.auth.user();
    return u?.is_admin || u?.crm_role === 'sales_manager' || a.created_by === u?.id || a.assigned_to === u?.id;
  }

  startEditActivity(a: any): void {
    this.editingActId = a.id;
    this.actEditForm  = {
      type:             a.type,
      title:            a.title,
      body:             a.body || '',
      activity_at:      a.activity_at ? this.toLocalDT(a.activity_at) : '',
      assigned_to:      a.assigned_to || '',
      duration_min:     a.duration_min ?? '',
      meeting_location: a.meeting_location || '',
      participants:     a.participants || '',
    };
    if (!this.crmUsers.length) {
      this.api.getCrmUsers().subscribe({
        next: u => { this.zone.run(() => { this.crmUsers = u; this.cdr.markForCheck(); }); },
        error: () => {},
      });
    }
  }

  cancelEditActivity(): void { this.editingActId = null; }

  saveEditActivity(a: any): void {
    if (!this.actEditForm.title || !this.lead) return;
    this.savingActivity = true;
    const payload: any = {
      type:        this.actEditForm.type,
      title:       this.actEditForm.title,
      body:        this.actEditForm.body || null,
      activity_at: this.toUtcISO(this.actEditForm.activity_at),
      assigned_to: this.actEditForm.assigned_to || null,
    };
    if (this.actEditForm.type === 'meeting') {
      if (this.actEditForm.duration_min !== '') payload.duration_min = +this.actEditForm.duration_min;
      payload.meeting_location = this.actEditForm.meeting_location || null;
      payload.participants     = this.actEditForm.participants || null;
    }
    this.api.updateLeadActivity(this.lead.id, a.id, payload).subscribe({
      next: updated => {
        this.zone.run(() => {
          if (this.lead) {
            this.lead = {
              ...this.lead,
              activities: (this.lead.activities || []).map(x => x.id === a.id ? { ...x, ...updated } : x),
            };
          }
          this.editingActId   = null;
          this.savingActivity = false;
          this.cdr.markForCheck();
        });
      },
      error: () => { this.zone.run(() => { this.savingActivity = false; this.cdr.markForCheck(); }); },
    });
  }

  deleteActivity(a: any): void {
    if (!this.lead) return;
    this.confirmDialog.ask(this.transloco.translate('crm.activity.deleteConfirm', { title: a.title }), { danger: true }).then(ok => {
      if (!ok || !this.lead) return;
      this.api.deleteLeadActivity(this.lead.id, a.id).subscribe({
        next: () => {
          this.zone.run(() => {
            if (this.lead) {
              this.lead = {
                ...this.lead,
                activities: (this.lead.activities || []).filter(x => x.id !== a.id),
              };
            }
            this.cdr.markForCheck();
          });
        },
        error: () => {},
      });
    });
  }

  onActTypeChange(): void {
    if (this.actForm.type !== 'meeting') {
      this.actForm.participantList = [];
      this.participantQuery = '';
    }
    if (this.actForm.type === 'note' && !this.actDueDatePreset) {
      this.actDueDatePreset = 'today';
      const now = new Date();
      this.actDueDateHour = `${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}`;
    }
    this.cdr.markForCheck();
  }

  filterSuggestions(): void {
    const q = this.participantQuery.toLowerCase();
    if (!q) { this.filteredSuggestions = []; this.cdr.markForCheck(); return; }
    if (!this.allSuggestions.length && this.lead?.id) {
      this.api.getContactSuggestions(this.lead.id).subscribe({
        next: s => { this.allSuggestions = s; this._applyFilter(q); },
        error: () => {},
      });
      return;
    }
    this._applyFilter(q);
  }

  private _applyFilter(q: string): void {
    const existing = new Set((this.actForm.participantList || []) as string[]);
    this.filteredSuggestions = this.allSuggestions.filter(
      s => !existing.has(s.email) && (s.email.toLowerCase().includes(q) || s.name.toLowerCase().includes(q))
    ).slice(0, 8);
    this.cdr.markForCheck();
  }

  pickSuggestion(form: any, s: { email: string; name: string }): void {
    if (!form.participantList) form.participantList = [];
    if (!form.participantList.includes(s.email)) form.participantList.push(s.email);
    this.participantQuery = '';
    this.filteredSuggestions = [];
    this.cdr.markForCheck();
  }

  addParticipantFromInput(form: any): void {
    const val = this.participantQuery.trim().replace(/,\s*$/, '');
    if (!val) return;
    if (!form.participantList) form.participantList = [];
    const emails = val.split(/[,;\s]+/).map((e: string) => e.trim()).filter(Boolean);
    emails.forEach((e: string) => { if (!form.participantList.includes(e)) form.participantList.push(e); });
    this.participantQuery = '';
    this.filteredSuggestions = [];
    this.cdr.markForCheck();
  }

  removeParticipant(form: any, idx: number): void {
    form.participantList.splice(idx, 1);
    this.cdr.markForCheck();
  }

  openNewActivityForm(): void {
    if (this.showNewActivity) { this.showNewActivity = false; return; }
    const currentUserId = this.auth.user()?.id || '';
    const typeMap: Record<string, string> = {
      all: 'task', tasks: 'task', notes: 'note',
      calls: 'call', meetings: 'meeting', emails: 'note',
    };
    const actType = typeMap[this.midTab] ?? 'task';
    // Tytuł jest edytowalny tylko dla Spotkania (i Maila, obsługiwanego osobnym
    // formularzem) — dla pozostałych typów generujemy go automatycznie z nazwy typu.
    this.actForm = {
      type: actType, title: actType === 'meeting' ? '' : this.actTypeName(actType), body: '',
      activity_at: '', assigned_to: currentUserId,
      duration_min: null, meeting_location: '', participantList: [] as string[],
      priority: '',
    };
    const now = new Date();
    this.actDueDateHour   = `${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}`;
    this.actDueDateOpen   = false;
    this.actReminderType  = '';
    this.actReminderAt    = '';
    this.participantQuery = '';
    if (actType === 'task' || actType === 'note') {
      // Zadanie: tylko data, bez konkretnej godziny (ukryta w szablonie dla 'task').
      // Notatka: domyślnie aktualna godzina (ustawiona wyżej), nie sztywne 09:00.
      this.actDueDatePreset = 'today';
      this.applyDueDatePreset();
    } else {
      this.actDueDatePreset = '';
    }
    if (!this.crmUsers.length) {
      this.api.getCrmUsers().subscribe({
        next: u => { this.zone.run(() => { this.crmUsers = u; this.cdr.markForCheck(); }); },
        error: () => {},
      });
    }
    this.showNewActivity = true;
    this.actSubmitted = false;
  }

  /** Files picked in the new-activity form are uploaded once the activity exists. */
  private uploadPendingActivityFiles(activity: LeadActivity): void {
    const files = this.pendingActivityFiles;
    this.pendingActivityFiles = [];
    if (activity.type !== 'note' && (activity.type as string) !== 'task') return;
    activity.attachment_count = 0;
    if (!files.length) return;
    this.attachmentsApi.uploadAll('lead-activity', activity.id, files).subscribe(failedNames => {
      this.zone.run(() => {
        failedNames.forEach(name => this.toast.error(this.transloco.translate('attachments.uploadFailed', { name })));
        activity.attachment_count = files.length - failedNames.length;
        if (this.lead) this.lead = { ...this.lead, activities: [...(this.lead.activities || [])] };
        this.cdr.markForCheck();
      });
    });
  }

  addActivity() {
    if (!this.lead) return;
    if (!this.actForm.title?.trim()) {
      this.actSubmitted = true;
      this.cdr.markForCheck();
      return;
    }
    this.actSubmitted = false;
    this.savingActivity = true;
    const payload: any = {
      type:        this.actForm.type,
      title:       this.actForm.title.trim(),
      body:        this.actForm.body || null,
      activity_at: this.toUtcISO(this.actForm.activity_at),
      assigned_to: this.actForm.assigned_to || null,
    };
    if (this.actForm.type === 'task' && this.actForm.priority) payload.priority = this.actForm.priority;
    if (this.actReminderType) {
      payload.reminder_type = this.actReminderType;
      if (this.actReminderType === 'custom' && this.actReminderAt) {
        payload.reminder_at = new Date(this.actReminderAt).toISOString();
      }
    }
    if (this.actForm.type === 'meeting') {
      if (this.actForm.duration_min) payload.duration_min = +this.actForm.duration_min;
      payload.meeting_location = this.actForm.meeting_location || null;
      payload.participants = (this.actForm.participantList || []).join(', ') || null;
    }
    // Snapshot przed resetem formularza
    const meetingSnap = this.actForm.type === 'meeting' ? { ...payload } : null;
    this.api.createLeadActivity(this.lead.id, payload).subscribe({
      next: newAct => {
        this.uploadPendingActivityFiles(newAct);
        this.zone.run(() => {
          if (this.lead) {
            this.lead = { ...this.lead, activities: [newAct, ...(this.lead.activities || [])] };
          }
          this.actForm = { type: 'note', title: '', body: '', activity_at: '', assigned_to: '', duration_min: null, meeting_location: '', participantList: [], priority: '' };
          this.actReminderType = '';
          this.actReminderAt   = '';
          this.participantQuery = '';
          this.showNewActivity  = false;
          this.savingActivity   = false;
          this.cdr.markForCheck();
          if (meetingSnap) this.openGoogleCalendarForMeeting(meetingSnap);
        });
      },
      error: () => { this.zone.run(() => { this.savingActivity = false; this.cdr.markForCheck(); }); },
    });
  }

  openGoogleCalendarForMeeting(data: { title: string; activity_at?: string | null; duration_min?: number | null; body?: string | null; meeting_location?: string | null; participants?: string | null }): void {
    if (!data.activity_at) return;
    const pad   = (n: number) => String(n).padStart(2, '0');
    const toGCal = (d: Date)  => `${d.getFullYear()}${pad(d.getMonth()+1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
    const start  = new Date(data.activity_at);
    const end    = new Date(start.getTime() + (data.duration_min || 60) * 60_000);
    const params = new URLSearchParams({ action: 'TEMPLATE', text: data.title, dates: `${toGCal(start)}/${toGCal(end)}` });
    if (data.body)             params.set('details',  data.body);
    if (data.meeting_location) params.set('location', data.meeting_location);
    if (data.participants)     params.set('add',      data.participants);
    window.open(`https://calendar.google.com/calendar/render?${params.toString()}`, '_blank');
  }

  convertLead() {
    if (!this.lead) return;
    this.converting = true;
    this.api.convertLead(this.lead.id, this.convertForm).subscribe({
      next: () => {
        this.converting = false;
        this.showConvert = false;
        this.lead = {
          ...this.lead!,
          stage: 'onboarding' as any,
          converted_at: new Date().toISOString(),
        };
        this.cdr.markForCheck();
      },
      error: () => { this.zone.run(() => { this.converting = false; this.cdr.markForCheck(); }); },
    });
  }

  loadHistory(): void {
    if (this.historyLoaded || !this.lead) return;
    this.historyLoading = true;
    this.cdr.markForCheck();
    this.api.getLeadHistory(this.lead.id).subscribe({
      next: rows => this.zone.run(() => {
        this.history = rows;
        this.historyLoading = false;
        this.historyLoaded = true;
        this.cdr.markForCheck();
      }),
      error: () => this.zone.run(() => { this.historyLoading = false; this.cdr.markForCheck(); }),
    });
  }

  histLabel(h: LeadHistoryEntry): string {
    const a = h.action;
    const after  = h.after_state  || {};
    const before = h.before_state || {};
    if (a === 'crm_lead_create')    return this.transloco.translate('crm.leadDetail.history.created');
    if (a === 'crm_lead_delete')    return this.transloco.translate('crm.leadDetail.history.deleted');
    if (a === 'crm_lead_converted') return this.transloco.translate('crm.leadDetail.history.converted');
    if (a === 'crm_lead_hold_set') {
      const date = after.hold_until ? new Date(after.hold_until).toLocaleDateString(this.locale.activeLocale(), { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—';
      const label = this.transloco.translate('crm.leadDetail.history.holdSet', { date });
      return after.hold_reason ? `${label} · ${this.tenantLabels.label('holdReasons', after.hold_reason)}` : label;
    }
    if (a === 'crm_lead_hold_cancel')  return this.transloco.translate('crm.leadDetail.history.holdCancelled');
    if (a === 'crm_lead_archived')     return this.transloco.translate('crm.leadDetail.history.archived');
    if (a === 'crm_lead_test_account') return this.transloco.translate('crm.leadDetail.history.testAccount');
    if (a === 'crm_lead_migrated')     return this.transloco.translate('crm.leadDetail.history.migrated');
    if (a === 'crm_lead_consent_update') {
      const m = (h as any).metadata || {};
      const lbl = this.tenantLabels.label('consentLabels', m.consent_label) || after.consent_key || '';
      return '✅ ' + this.transloco.translate('crm.history.consentChanged', {
        label: lbl, from: before.label || before.value || '—', to: after.label || after.value || '—',
      });
    }
    if (a === 'crm_activity_create') return this.transloco.translate('crm.history.activityAdded', { title: after.title || '' });
    if (a === 'crm_activity_close')  return this.transloco.translate('crm.history.activityClosed', { title: after.title || '' });
    if (a === 'crm_activity_update') return this.transloco.translate('crm.history.activityUpdated', { title: after.title || '' });
    if (a === 'crm_lead_update') {
      if (after.activity_action === 'created') return this.transloco.translate('crm.history.activityAdded', { title: after.title || '' });
      if (after.activity_action === 'deleted') return this.transloco.translate('crm.history.activityDeleted', { title: before.title || '' });
      if (after.document_action === 'linked')  return this.transloco.translate('crm.history.documentLinked');
      if (before.stage && after.stage && before.stage !== after.stage) {
        return this.transloco.translate('crm.history.stageChanged', { from: this.stageLabel(before.stage), to: this.stageLabel(after.stage) });
      }
      const changed = Object.keys(after).filter(k => k !== 'updated_at' && JSON.stringify(before[k]) !== JSON.stringify(after[k]));
      if (changed.length > 0) {
        const changes = changed.map(k => `${this.fieldLabel(k)} → ${this._formatHistVal(k, after[k])}`).join('; ');
        return this.transloco.translate('crm.history.changed', { changes });
      }
      return this.transloco.translate('crm.leadDetail.history.updated');
    }
    return this.transloco.translate('crm.leadDetail.history.updated');
  }

  private fieldLabel(key: string): string {
    const KEYS: Record<string, string> = {
      company: 'company', stage: 'stage', hot: 'hot', contact_name: 'contactName',
      email: 'email', phone: 'phone', value_pln: 'valuePln', source: 'source',
      assigned_to: 'assignedTo', close_date: 'closeDate', notes: 'notes',
      probability: 'probability', industry: 'industry', lost_reason: 'lostReason',
      agent_name: 'agentName', annual_turnover_currency: 'annualTurnoverCurrency', tags: 'tags',
      contact_title: 'contactTitle', nip: 'nip', website: 'website',
      online_pct: 'onlinePct', first_contact_date: 'firstContactDate',
    };
    return KEYS[key] ? this.transloco.translate('crm.history.fields.' + KEYS[key]) : key;
  }

  /** Konwertuje ISO timestamp do YYYY-MM-DD w lokalnej strefie czasowej (browser = Warsaw).
   *  Używane w openEdit() dla pól <input type="date"> — zapobiega błędowi UTC vs lokalny. */
  private isoToDateInput(iso: string | null | undefined): string {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  private _formatHistVal(key: string, val: any): string {
    const emptyValue = this.transloco.translate('crm.history.emptyValue');
    if (val === null || val === undefined || val === '') return emptyValue;
    if (typeof val === 'boolean') return this.transloco.translate(val ? 'crm.history.yes' : 'crm.history.no');
    if (Array.isArray(val)) return val.length ? val.join(', ') : emptyValue;
    if (key === 'stage') return this.stageLabel(val);
    if (typeof val === 'string' && val.length > 60) return val.substring(0, 57) + '…';
    return String(val);
  }

  histDetail(h: LeadHistoryEntry): string {
    const after = h.after_state || {};
    const before = h.before_state || {};
    if (h.action === 'crm_lead_update' && before.stage && after.stage && before.stage !== after.stage) {
      if (after.lost_reason) return this.transloco.translate('crm.history.lostReason', { reason: this.tenantLabels.label('lostReasons', after.lost_reason) });
    }
    return '';
  }

  histColor(action: string): string {
    if (action === 'crm_lead_create') return '#22c55e';
    if (action === 'crm_lead_delete') return '#ef4444';
    if (action === 'crm_lead_converted') return '#f97316';
    if (action === 'crm_lead_consent_update') return '#6366f1';
    return '#94a3b8';
  }

  mockCall(): void {
    if (!this.lead?.phone) return;
    if (this.settings.settings().crm_training_mode) {
      this.phoneSimulatorActive = true;
      this.cdr.markForCheck();
      return;
    }
    const phones: { label: string; number: string }[] = [];
    if (this.lead.phone) phones.push({ label: this.transloco.translate('crm.calls.mainNumber', { phone: formatPhoneDisplay(this.lead.phone) }), number: this.lead.phone });
    this.lead.extra_contacts?.forEach(ec => {
      if (ec.phone) phones.push({ label: `${ec.contact_name || this.transloco.translate('crm.calls.contactFallback')}: ${formatPhoneDisplay(ec.phone)}`, number: ec.phone });
    });
    if (!phones.length) return;
    this.pbx.initiate(phones[0].number, {
      entityType:  'lead',
      entityId:    this.lead.id,
      nip:         this.lead.nip ?? null,
      companyName: this.lead.company ?? null,
      city:        null,
    }, phones.length > 1 ? phones : undefined);
  }

  onPhoneSimulatorClosed(): void {
    this.phoneSimulatorActive = false;
    this.refreshEmailActivities();
    this.cdr.markForCheck();
  }

  quickChangeStage(stage: LeadStage): void {
    if (!this.lead || this.lead.stage === stage) return;
    // Przegrana wymaga powodu, więc nie da się jej ustawić jednym kliknięciem —
    // otwieramy edycję z już wybranym etapem.
    if (this.stages.isLost(stage)) {
      this.openEdit();
      this.editForm.stage = stage;
      return;
    }
    this.api.updateLead(this.lead.id, { stage } as any).subscribe({
      next: updated => this.zone.run(() => {
        this.lead = { ...this.lead!, ...updated, activities: this.lead!.activities };
        this.historyLoaded = false;
        this.cdr.markForCheck();
      }),
      error: () => {},
    });
  }

  onSourceChange(): void {
    if (this.editForm.source !== 'agent') {
      this.editForm.agent_name = '';
      this.editForm.agent_email = '';
      this.editForm.agent_phone = '';
    }
  }

  loadLinkedDocs(id: number): void {
    this.api.getLeadDocuments(id).subscribe({
      next: docs => this.zone.run(() => { this.linkedDocs = docs; this.cdr.markForCheck(); }),
      error: () => {},
    });
  }

  isLinked(docId: string): boolean {
    return this.linkedDocs.some(d => d.document_id === docId);
  }

  toggleLinkDoc(doc: any): void {
    if (!this.lead) return;
    if (doc._access === 'read') return;
    this.linkDocError = '';
    if (this.isLinked(doc.id)) {
      this.api.unlinkLeadDocument(this.lead.id, doc.id).subscribe({
        next: () => this.zone.run(() => {
          this.linkedDocs = this.linkedDocs.filter(d => d.document_id !== doc.id);
          this.cdr.markForCheck();
        }),
        error: (err: any) => this.zone.run(() => {
          this.linkDocError = localizedApiErrorMessage(err?.error?.message, this.transloco) || err?.error?.detail || this.transloco.translate('crm.documents.unlinkFailed');
          this.cdr.markForCheck();
        }),
      });
    } else {
      this.api.linkLeadDocument(this.lead.id, doc.id).subscribe({
        next: linked => this.zone.run(() => {
          this.linkedDocs = [...this.linkedDocs, { ...linked, document_title: doc.name, doc_number: doc.doc_number, doc_type: doc.doc_type }];
          this.cdr.markForCheck();
        }),
        error: (err: any) => this.zone.run(() => {
          this.linkDocError = localizedApiErrorMessage(err?.error?.message, this.transloco) || err?.error?.detail || this.transloco.translate('crm.documents.linkFailed');
          this.cdr.markForCheck();
        }),
      });
    }
  }

  unlinkDoc(d: LinkedDocument): void {
    if (!this.lead) return;
    this.confirmDialog.ask(this.transloco.translate('crm.documents.unlinkConfirm'), { danger: true }).then(ok => {
      if (!ok || !this.lead) return;
      this.api.unlinkLeadDocument(this.lead.id, d.document_id).subscribe({
        next: () => this.zone.run(() => {
          this.linkedDocs = this.linkedDocs.filter(x => x.document_id !== d.document_id);
          this.cdr.markForCheck();
        }),
        error: () => {},
      });
    });
  }

  openDocument(d: LinkedDocument): void {
    this.router.navigate(['/documents'], { queryParams: { open: d.document_id } });
  }

  onDocSearch(): void {
    this.linkDocError = '';
    clearTimeout(this.docSearchTimer);
    if (this.docSearch.length < 2) { this.docResults = []; this.cdr.markForCheck(); return; }
    this.docSearchTimer = setTimeout(() => {
      this.docSearching = true;
      this.cdr.markForCheck();
      this.api.searchDocuments(this.docSearch).subscribe({
        next: res => this.zone.run(() => {
          this.docResults = res.data || [];
          this.docSearching = false;
          this.cdr.markForCheck();
        }),
        error: () => this.zone.run(() => { this.docSearching = false; this.cdr.markForCheck(); }),
      });
    }, 350);
  }

  sourceLabel(val: string | null): string {
    if (!val) return '';
    const key = leadSourceLabelKey(val);
    if (key) return this.transloco.translate('crm.' + key);
    return this.leadSources.find(s => s.value === val)?.label ?? val;
  }

  stageLabel(s: string): string { return this.stages.label(s); }
  readonly softenNbsp = softenNonBreakingSpaces;
  actIcon(type: string) {
    return { task:'check-circle', call:'phone', email:'mail', meeting:'handshake', note:'note', doc_sent:'file', marketing_email:'mail' }[type] || 'message';
  }

  // ── Konto testowe ────────────────────────────────────────────────────────────

  loadTestAccount(leadId?: number): void {
    const id = leadId ?? (this.lead?.id);
    if (!id) return;
    this.api.getLeadTestAccount(id).subscribe({
      next: rec => this.zone.run(() => {
        this.testAccount = rec;
        // Wstępnie wypełnij formularz zapisanymi danymi
        if (rec) {
          this.taForm = {
            subdomain:             rec.subdomain             || '',
            language:              rec.language              || '',
            partner_currency:      rec.partner_currency      || '',
            country:               rec.country               || '',
            billing_address:       rec.billing_address       || '',
            billing_zip:           rec.billing_zip           || '',
            billing_city:          rec.billing_city          || '',
            billing_country:       rec.billing_country       || '',
            billing_email_address: rec.billing_email_address || '',
            admin_first_name:      rec.admin_first_name      || '',
            admin_last_name:       rec.admin_last_name       || '',
            admin_email:           rec.admin_email           || '',
          };
        }
        this.cdr.markForCheck();
      }),
      error: () => {},
    });
  }

  openTestAccountModal(): void {
    this.testAccountError = '';
    this.taSubmitAttempt  = false;
    this.showTestAccount  = true;
    this.cdr.markForCheck();
  }

  closeTestAccountModal(): void {
    if (this.submittingTestAccount) return;
    this.showTestAccount = false;
    this.cdr.markForCheck();
  }

  submitTestAccount(): void {
    this.taSubmitAttempt = true;
    const f = this.taForm;
    // Walidacja
    const required = [
      'subdomain','language','partner_currency','country',
      'billing_address','billing_zip','billing_city','billing_country','billing_email_address',
      'admin_first_name','admin_last_name','admin_email',
    ];
    if (required.some(k => !f[k]?.trim())) return;
    if (!this.lead) return;

    this.submittingTestAccount = true;
    this.testAccountError      = '';
    this.cdr.markForCheck();

    this.api.createLeadTestAccount(this.lead.id, { ...f }).subscribe({
      next: result => this.zone.run(() => {
        this.testAccount        = result.record;
        this.submittingTestAccount = false;
        // Po sukcesie modal zostaje otwarty — widać nr konta
        this.cdr.markForCheck();
      }),
      error: (err: any) => this.zone.run(() => {
        // HTTP 422: dane zapisane, ale zewnętrzne API odmówiło
        if (err?.status === 422 && err?.error?.record) {
          this.testAccount = err.error.record;
        }
        this.testAccountError      = localizedApiErrorMessage(err?.error?.error, this.transloco) || this.transloco.translate('crm.leadDetail.testAccount.apiError');
        this.submittingTestAccount = false;
        this.cdr.markForCheck();
      }),
    });
  }
}
