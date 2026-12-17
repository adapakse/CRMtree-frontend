// src/app/pages/crm/partners/crm-partner-detail.component.ts
import { Component, OnInit, OnDestroy, inject, Input, ChangeDetectorRef, NgZone, ViewChild } from '@angular/core';
import { PhoneInputComponent } from '../../../shared/components/phone-input/phone-input.component';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { sanitizeEmailHtml } from '../../../shared/utils/email-html.util';
import { CommonModule } from '@angular/common';
import { RouterModule, ActivatedRoute, Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { finalize, catchError, switchMap } from 'rxjs/operators';
import { forkJoin, of, Subscription } from 'rxjs';
import { CrmApiService, Partner, PartnerActivity, OnboardingTask, PARTNER_STATUS_LABELS, PartnerStatus, CrmUser, PartnerGroup, LeadContact, LinkedDocument, GmailSendResult, EmailStatus, ChurnPartner, ConsentValue, ConsentType, GmailThreadResponse, WhatsappHistoryEntry, WhatsappTemplateSelection, SmsConversation } from '../../../core/services/crm-api.service';
import { AuthService } from '../../../core/auth/auth.service';
import { AppSettingsService } from '../../../core/services/app-settings.service';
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
import { formatAddressDisplay, formatAddressListDisplay, countExtraAddresses, isSameMailboxAddress, decodeAddressEntities, takeTypedAddresses } from '../../../shared/utils/email-address.util';
import { trimEdgeEmptyHtml, softenNonBreakingSpaces } from '../../../shared/utils/email-body.util';
import { ActTypeIconComponent } from '../leads/act-type-icon.component';
import { ContactBlockComponent } from '../../../shared/components/contact-block/contact-block.component';
import { formatPhoneDisplay, requiresCountryCode, normalizePhoneDigits, PhonePipe } from '../../../shared/utils/phone-format.util';
import { isWhatsappWindowOpen } from '../../../shared/utils/whatsapp-window.util';
import { WhatsappTemplatePickerComponent } from '../../../shared/components/whatsapp-template-picker/whatsapp-template-picker.component';
import { EMAIL_PROVIDERS, EmailProviderKey } from '../../../core/config/email-providers.config';
import { EmailOauthListenerService } from '../../../core/services/email-oauth-listener.service';
import { PbxService } from '../../../core/services/pbx.service';
import { QuillModule } from 'ngx-quill';
import { PersonConsentsComponent } from '../../../shared/components/person-consents/person-consents.component';
import { TranslocoDirective, TranslocoPipe, TranslocoService, provideTranslocoScope } from '@jsverse/transloco';
import { FormErrorSummaryComponent } from '../../../shared/forms/form-error-summary.component';
import { LocaleService } from '../../../core/i18n/locale.service';
import { localizedApiErrorMessage } from '../../../core/services/api-error.util';
import { LeadStagesService } from '../../../core/services/lead-stages.service';
import { withdrawOnboardingErrorMessage } from '../onboarding/withdraw-onboarding-error.util';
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

function getMonthRange(preset: string): { from: string; to: string } {
  const now = new Date();
  const cur = now.toISOString().substring(0, 7);
  const shift = (n: number) => { const d = new Date(now.getFullYear(), now.getMonth() + n, 1); return d.toISOString().substring(0, 7); };
  switch (preset) {
    case '1m':  return { from: cur, to: cur };
    case '3m':  return { from: shift(-3), to: cur };
    case '6m':  return { from: shift(-6), to: cur };
    case 'ytd': return { from: `${now.getFullYear()}-01`, to: cur };
    default:    return { from: shift(-11), to: cur };
  }
}

@Component({
  selector: 'wt-crm-partner-detail',
  standalone: true,
  imports: [ActivateDirective, PhonePipe, CommonModule, RouterModule, FormsModule, PhoneInputComponent, ActivityCountBadgeComponent, ActTypeIconComponent, ContactBlockComponent, QuillModule,
            AddToCalendarComponent, LinkedProjectTasksComponent, EntityAttachmentsComponent, PendingAttachmentsComponent, CustomFieldsComponent, WhatsappTemplatePickerComponent, TranslocoDirective, TranslocoPipe, FormErrorSummaryComponent, PersonConsentsComponent, TenantDefaultLabelPipe],
  providers: [EmailOauthListenerService, provideTranslocoScope('crm')],
  template: `
<ng-container *transloco="let t; prefix: 'crm'">
<div class="detail-page card-page" *ngIf="partner">
  <div class="detail-header card-hdr">
    <button type="button" class="back-link" routerLink="/crm/partners"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>{{ t('partnerDetail.header.backToPartners') }}</button>
    <!-- Like the prospect header: one line, a long name is cut and shown whole on hover -->
    <div class="card-hdr-name">
      <h1 [title]="headerName">{{headerName}}</h1>
    </div>
    <span *ngIf="partner.switched_to_prod_at" style="font-size:12px;color:var(--gray-500);margin-left:8px;align-self:center">
      {{ t('partnerDetail.header.activeSince', { date: (partner.switched_to_prod_at | date:'d MMM y') }) }}
    </span>
    <span class="pbadge pbadge-{{partner.status}}">{{statusLabel(partner.status)}}</span>
    <span class="group-badge" *ngIf="partner.group_name"><i class="ei ei-building"></i> {{partner.group_name}}</span>
    <span *ngIf="partner.churn_risk && partner.churn_risk !== 'none'"
          class="churn-hdr-badge churn-hdr-{{partner.churn_risk}}"
          [title]="churnBadgeTitle(partner)">
      <i class="ei ei-flame"></i> {{ t('partnerDetail.header.churn', { level: churnLabel(partner.churn_risk) }) }}
    </span>
    <div class="card-hdr-actions">
    <button class="btn btn-quiet btn-sm hdr-btn" *ngIf="partner.phone || partner.billing_phone || partner.agent_phone"
            (click)="makePartnerCall()" [title]="t('calls.call')" [attr.aria-label]="t('calls.call')"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8.1 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"/></svg></button>
    <button class="btn btn-quiet btn-sm hdr-btn" (click)="canEdit ? openEdit() : explainNoPermission()" [title]="canEdit ? t('partnerDetail.edit.title') : t('partnerDetail.header.noEditPermission')"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>{{ t('partnerDetail.header.edit') }}</button>
    </div>
  </div>

  <!-- Onboarding stepper + zadania -->
  <div class="onboarding-panel" *ngIf="partner.status === 'onboarding'">

    <!-- Pasek etapów -->
    <div class="onboarding-steps stepper-scroll">
      <div *ngFor="let s of onboardingSteps; let i = index"
           class="step" [class.done]="partner.onboarding_step > i"
           [class.current]="activeStep === i"
           (click)="selectStep(i)" style="cursor:pointer">
        <div class="step-circle">
          <span *ngIf="partner.onboarding_step <= i">{{i + 1}}</span>
          <span *ngIf="partner.onboarding_step > i">✓</span>
        </div>
        <div class="step-label">{{ t(s) }}</div>
        <div class="step-tasks-count" *ngIf="tasksByStep[i]?.length">
          <span [class.all-done]="allTasksDone(i)">{{doneCount(i)}}/{{tasksByStep[i].length}}</span>
        </div>
      </div>
    </div>

    <!-- Withdraw from onboarding back to a funnel stage (managers only) -->
    <div *ngIf="isManager && partner.lead_id" style="margin:10px 16px">
      <button class="btn btn-sm btn-d" *ngIf="!showWithdrawForm" (click)="showWithdrawForm = true">
        <i class="ei ei-refresh"></i> {{ t('onboardingBoard.withdraw.detailButton') }}
      </button>
      <div *ngIf="showWithdrawForm" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
        <span style="font-size:12px;color:var(--gray-400)">{{ t('onboardingBoard.withdraw.detailStagePrompt') }}</span>
        <select [(ngModel)]="withdrawTargetStage" class="tf-sel" [class.fi-err]="withdrawSubmitted && !withdrawTargetStage">
          <option value="">{{ t('onboardingBoard.withdraw.stagePlaceholder') }}</option>
          <option *ngFor="let s of leadStages.selectable()" [value]="s.key">{{ leadStages.label(s.key) }}</option>
        </select>
        <button class="btn btn-sm btn-d" [disabled]="withdrawingOnboarding" (click)="withdrawOnboarding()">
          {{ withdrawingOnboarding ? t('onboardingBoard.withdraw.inProgress') : t('onboardingBoard.withdraw.confirm') }}
        </button>
        <button class="btn btn-sm btn-g" (click)="cancelWithdrawForm()">{{ 'actions.cancel' | transloco }}</button>
        <span *ngIf="withdrawSubmitted && !withdrawTargetStage" class="ferr" style="flex-basis:100%">{{ t('onboardingBoard.withdraw.stageRequired') }}</span>
        <div style="flex-basis:100%;font-size:11px;color:var(--gray-400)">{{ t('onboardingBoard.withdraw.detailHint') }}</div>
      </div>
    </div>

    <!-- Panel zadań aktywnego etapu -->
    <div class="step-tasks-panel">
      <div class="step-tasks-header">
        <span class="step-tasks-title"><i class="ei ei-clipboard"></i> {{ t('partnerDetail.onboarding.tasksFor') }} <strong>{{ t(onboardingSteps[activeStep]) }}</strong></span>
        <button class="btn btn-g btn-sm" *ngIf="canEdit" (click)="openAddTask()"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg> {{ t('partnerDetail.onboarding.addTask') }}</button>
        <button class="btn btn-p btn-sm"
                *ngIf="partner.onboarding_step === activeStep && isManager && allTasksDone(activeStep) && activeStep < 3"
                (click)="advanceStep(activeStep + 1)">
          {{ t('partnerDetail.onboarding.nextStep') }} →
        </button>
        <button class="btn btn-p btn-sm"
                *ngIf="partner.onboarding_step === activeStep && isManager && allTasksDone(activeStep) && activeStep === 3"
                (click)="finishOnboarding()">
          {{ t('partnerDetail.onboarding.finish') }} ✓
        </button>
      </div>

      <!-- Formularz nowego zadania -->
      <div class="task-form" *ngIf="showTaskForm && activeStep === taskFormStep">
        <div class="task-form-row">
          <select [(ngModel)]="taskForm.type" class="tf-sel">
            <option value="task">{{ t('labels.activityTypes.task') }}</option>
            <option value="call">{{ t('labels.activityTypes.call') }}</option>
            <option value="email">{{ t('labels.activityTypes.email') }}</option>
            <option value="meeting">{{ t('labels.activityTypes.meeting') }}</option>
            <option value="doc_sent">{{ t('labels.activityTypes.doc_sent') }}</option>
            <option value="training">{{ t('labels.activityTypes.training') }}</option>
          </select>
          <input [(ngModel)]="taskForm.title" [placeholder]="t('partnerDetail.onboarding.taskTitlePlaceholder')" class="tf-input" style="flex:1"
                 [class.fi-err]="taskSubmitted && !taskForm.title?.trim()">
        </div>
        @if (taskSubmitted && !taskForm.title?.trim()) { <span class="ferr">{{ t('fieldErrors.title') }}</span> }
        <div class="task-form-row">
          <select [(ngModel)]="taskForm.assigned_to" class="tf-sel" style="flex:1">
            <option value="">{{ t('partnerDetail.onboarding.responsiblePerson') }}</option>
            <option *ngFor="let u of crmUsers" [value]="u.id">{{u.display_name}}</option>
          </select>
          <label style="font-size:12px;color:var(--gray-400);display:flex;align-items:center;gap:4px;white-space:nowrap">
            {{ t('activity.form.dueDate') }}: <input type="date" [(ngModel)]="taskForm.due_date" class="tf-input" style="width:140px">
          </label>
        </div>
        <textarea [(ngModel)]="taskForm.body" [placeholder]="t('partnerDetail.onboarding.descriptionOptionalPlaceholder')" rows="2" class="tf-input tf-textarea"></textarea>
        <div class="task-form-actions">
          @if (taskSubmitted) { <wt-form-error-summary [count]="taskForm.title?.trim() ? 0 : 1" /> }
          <button class="btn btn-g btn-sm" (click)="cancelTaskForm()">{{ 'actions.cancel' | transloco }}</button>
          <button class="btn btn-p btn-sm" (click)="saveTask()" [disabled]="savingTask">
            {{savingTask ? '…' : ('actions.save' | transloco)}}
          </button>
        </div>
      </div>

      <!-- Lista zadań -->
      <div class="task-list" *ngIf="tasksByStep[activeStep]?.length; else noTasks">
        <div *ngFor="let task of tasksByStep[activeStep]" class="task-item" [class.task-done]="task.done">
          <button class="task-check" (click)="toggleTask(task)">{{task.done ? '✓' : '○'}}</button>
          <div class="task-body" *ngIf="editingTaskId !== task.id">
            <div class="task-title">
              <span class="task-type-icon"><i class="ei ei-{{ taskIcon(task.type) }}"></i></span> {{task.title}}
            </div>
            <div class="task-meta">
              <span *ngIf="task.assigned_to_name"><i class="ei ei-user"></i> {{task.assigned_to_name}}</span>
              <span *ngIf="task.due_date" [class.overdue]="isOverdue(task)">
                <i class="ei ei-calendar"></i> {{task.due_date | date:'d MMM y'}}
                <span *ngIf="isOverdue(task)" class="overdue-badge">{{ t('partnerDetail.onboarding.overdue') }}</span>
              </span>
              <span *ngIf="task.done && task.done_by_name" style="color:oklch(from #22c55e max(l, var(--text-min-l)) c h)">✓ {{task.done_by_name}}</span>
            </div>
            <div class="task-desc" *ngIf="task.body">{{task.body}}</div>
          </div>
          <div class="task-body task-edit" *ngIf="editingTaskId === task.id">
            <div class="task-form-row">
              <select [(ngModel)]="taskEditForm.type" class="tf-sel">
                <option value="task">{{ t('labels.activityTypes.task') }}</option>
                <option value="call">{{ t('labels.activityTypes.call') }}</option>
                <option value="email">{{ t('labels.activityTypes.email') }}</option>
                <option value="meeting">{{ t('labels.activityTypes.meeting') }}</option>
                <option value="doc_sent">{{ t('labels.activityTypes.doc_sent') }}</option>
                <option value="training">{{ t('labels.activityTypes.training') }}</option>
              </select>
              <input [(ngModel)]="taskEditForm.title" class="tf-input" style="flex:1">
            </div>
            <div class="task-form-row">
              <select [(ngModel)]="taskEditForm.assigned_to" class="tf-sel" style="flex:1">
                <option value="">{{ t('activity.form.none') }}</option>
                <option *ngFor="let u of crmUsers" [value]="u.id">{{u.display_name}}</option>
              </select>
              <input type="date" [(ngModel)]="taskEditForm.due_date" class="tf-input" style="width:140px">
            </div>
            <textarea [(ngModel)]="taskEditForm.body" rows="2" class="tf-input tf-textarea" [placeholder]="t('partnerDetail.onboarding.descriptionPlaceholder')"></textarea>
            <div class="task-form-actions">
              <button class="btn btn-g btn-sm" (click)="cancelEditTask()">{{ 'actions.cancel' | transloco }}</button>
              <button class="btn btn-p btn-sm" (click)="saveEditTask(task)" [disabled]="savingTask">{{savingTask ? '…' : ('actions.save' | transloco)}}</button>
            </div>
          </div>
          <div class="task-actions" *ngIf="editingTaskId !== task.id">
            <button class="task-act-btn" (click)="startEditTask(task)"><i class="ei ei-pencil"></i></button>
            <button class="task-act-btn del" (click)="deleteTask(task)"><i class="ei ei-trash"></i></button>
          </div>
        </div>
      </div>
      <ng-template #noTasks>
        <div class="task-empty">{{ t('partnerDetail.onboarding.empty') }}</div>
      </ng-template>
    </div>
  </div>

  <div class="detail-body card-body" [class.left-collapsed]="leftCollapsed">
    <div class="info-card card-col-left" [class.is-collapsed]="leftCollapsed">
      <div class="left-panel-hdr">
        <span *ngIf="!leftCollapsed" class="left-panel-title">{{ t('partnerDetail.info.title') }}</span>
        <button type="button" class="panel-collapse-btn" (click)="toggleLeftPanel()" [title]="leftCollapsed ? t('partnerDetail.info.expandPanel') : t('partnerDetail.info.collapsePanel')" [attr.aria-label]="leftCollapsed ? t('partnerDetail.info.expandPanel') : t('partnerDetail.info.collapsePanel')">@if (leftCollapsed) { <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18"/><path d="m14 9 3 3-3 3"/></svg> } @else { <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18"/><path d="m16 15-3-3 3-3"/></svg> }</button>
      </div>
      <ng-container *ngIf="!leftCollapsed">
      <div class="info-section">
      <div class="info-grid kv-list">
        <span class="lbl">{{ t('partnerDetail.fields.crmtreeId') }}</span>
        <span>
          <span *ngIf="partner.dwh_partner_id" style="font-family:monospace;font-weight:600;color: var(--orange-text)">{{partner.dwh_partner_id}}</span>
          <span *ngIf="!partner.dwh_partner_id" style="color:var(--gray-400)">— {{ t('partnerDetail.info.notSet') }}</span>
        </span>
        <span class="lbl">{{ t('partnerDetail.fields.nip') }} <span class="dwh-badge" *ngIf="partner.dwh_partner_id">DWH</span></span>
        <span>{{(partner.dwh_partner_id ? partner.dwh_nip : partner.nip) || '—'}}</span>
        <span class="lbl">{{ t('partnerDetail.fields.industry') }}</span><span>{{partner.industry || '—'}}</span>
        <span class="lbl">{{ t('partnerDetail.fields.website') }}</span>
        <span>
          <a *ngIf="partner.website" [href]="partner.website" target="_blank" rel="noopener"
             style="color: var(--orange-text);word-break:break-all">{{partner.website}}</a>
          <span *ngIf="!partner.website">—</span>
        </span>
        <span class="lbl">{{ t('partnerDetail.fields.source') }}</span><span>{{partner.source || '—'}}</span>
        <span class="lbl">{{ t('partnerDetail.fields.firstContact') }}</span>
        <span>{{partner.first_contact_date ? (partner.first_contact_date | date:'d MMM y') : '—'}}</span>
        <span class="lbl">{{ t('partnerDetail.fields.manager') }}</span><span>{{partner.manager_name || '—'}}</span>
        <span class="lbl">{{ t('partnerDetail.fields.contractFrom') }}</span><span>{{partner.contract_signed ? (partner.contract_signed | date:'d MMM y') : '—'}}</span>
        <span class="lbl">{{ t('partnerDetail.fields.contractTo') }}</span><span>{{partner.contract_expires ? (partner.contract_expires | date:'d MMM y') : '—'}}</span>
        <span class="lbl">{{ t('partnerDetail.fields.annualTurnover') }}</span><span class="accent">{{(partner.contract_value || 0) | number:'1.0-0'}} {{partner.annual_turnover_currency || 'PLN'}}</span>
        </div>
        <div class="info-row" *ngIf="partner.tags?.length">
          <span class="lbl">{{ t('partnerDetail.fields.tags') }}</span>
          <span>{{partner.tags?.join(', ')}}</span>

        <span class="lbl">{{ t('partnerDetail.fields.activeUsersShort') }}</span>
        <span>{{ t('partnerDetail.info.activeUsersCount', { count: partner.active_users || 0 }) }}
        </span>
      </div>
      </div>

      <!-- Partner Admin -->
      <div class="info-section" *ngIf="partner.admin_first_name || partner.admin_last_name || partner.admin_email || partner.dwh_partner_id">
        <div class="info-section-title">
          <i class="ei ei-user"></i> {{ t('partnerDetail.sections.partnerAdmin') }}
          <span class="dwh-badge" *ngIf="partner.admin_first_name_from_dwh || partner.admin_last_name_from_dwh || partner.admin_email_from_dwh">DWH</span>
        </div>
        <div class="info-grid kv-list">
          <span class="lbl">{{ t('partnerDetail.fields.firstName') }} <span class="dwh-badge" *ngIf="partner.admin_first_name_from_dwh">DWH</span></span>
          <span>{{partner.admin_first_name || '—'}}</span>
          <span class="lbl">{{ t('partnerDetail.fields.lastName') }} <span class="dwh-badge" *ngIf="partner.admin_last_name_from_dwh">DWH</span></span>
          <span>{{partner.admin_last_name || '—'}}</span>
          <span class="lbl">{{ t('partnerDetail.fields.email') }} <span class="dwh-badge" *ngIf="partner.admin_email_from_dwh">DWH</span></span>
          <span>{{partner.admin_email || '—'}}</span>
        </div>
      </div>

      <!-- Kontakt do spraw umowy -->
      <div class="info-section">
        <div class="info-section-title">{{ t('partnerDetail.sections.contractContact') }}</div>
        <wt-contact-block [name]="partner.contact_name" [title]="partner.contact_title" [email]="partner.email" [phone]="partner.phone"></wt-contact-block>
      </div>

      <div class="info-section" *ngIf="partner.extra_contacts?.length">
        <div class="info-section-title">{{ t('partnerDetail.sections.extraContacts') }}</div>
        <div *ngFor="let ec of partner.extra_contacts" style="padding:8px 0;border-bottom:1px solid var(--gray-100)">
          <wt-contact-block [name]="ec.contact_name" [title]="ec.contact_title" [email]="ec.email" [phone]="ec.phone"></wt-contact-block>
        </div>
      </div>

      <!-- Billing Address -->
      <div class="info-section" *ngIf="partner.billing_address || partner.billing_zip || partner.billing_city || partner.billing_country || partner.billing_email_address || partner.dwh_partner_id">
        <div class="info-section-title">
          <i class="ei ei-map-pin"></i> {{ t('partnerDetail.sections.billingAddress') }}
          <span class="dwh-badge" *ngIf="partner.billing_address_from_dwh || partner.billing_zip_from_dwh || partner.billing_city_from_dwh || partner.billing_country_from_dwh || partner.billing_email_address_from_dwh">DWH</span>
        </div>
        <div class="info-grid kv-list">
          <span class="lbl">{{ t('partnerDetail.fields.address') }} <span class="dwh-badge" *ngIf="partner.billing_address_from_dwh">DWH</span></span>
          <span>{{partner.billing_address || '—'}}</span>
          <span class="lbl">{{ t('partnerDetail.fields.zip') }} <span class="dwh-badge" *ngIf="partner.billing_zip_from_dwh">DWH</span></span>
          <span>{{partner.billing_zip || '—'}}</span>
          <span class="lbl">{{ t('partnerDetail.fields.city') }} <span class="dwh-badge" *ngIf="partner.billing_city_from_dwh">DWH</span></span>
          <span>{{partner.billing_city || '—'}}</span>
          <span class="lbl">{{ t('partnerDetail.fields.country') }} <span class="dwh-badge" *ngIf="partner.billing_country_from_dwh">DWH</span></span>
          <span>{{(partner.billing_country | tenantLabel:'countries') || '—'}}</span>
          <span class="lbl">{{ t('partnerDetail.fields.email') }} <span class="dwh-badge" *ngIf="partner.billing_email_address_from_dwh">DWH</span></span>
          <span>{{partner.billing_email_address || '—'}}</span>
        </div>
      </div>

      <!-- Kontakt do spraw rozliczeń -->
      <div class="info-section">
        <div class="info-section-title">{{ t('partnerDetail.sections.billingContact') }}</div>
        <wt-contact-block [name]="partner.billing_contact_name" [title]="partner.billing_contact_title" [email]="partner.billing_email" [phone]="partner.billing_phone"></wt-contact-block>
      </div>

      <!-- Finansowe dodatkowe -->
      <div class="info-section" *ngIf="partner.credit_limit_value != null || partner.deposit_value != null || partner.commission_value != null">
        <div class="info-section-title">{{ t('partnerDetail.sections.financialTerms') }}</div>
        <div class="info-grid kv-list">
          <ng-container *ngIf="partner.credit_limit_value != null">
            <span class="lbl">{{ t('partnerDetail.fields.creditLimit') }}</span>
            <span>{{partner.credit_limit_value | number:'1.0-2'}} {{partner.credit_limit_currency}}</span>
          </ng-container>
          <ng-container *ngIf="partner.deposit_value != null">
            <span class="lbl">{{ t('partnerDetail.fields.depositAmount') }}</span>
            <span>{{partner.deposit_value | number:'1.0-2'}} {{partner.deposit_currency}}</span>
            <span class="lbl">{{ t('partnerDetail.fields.depositDateIn') }}</span>
            <span>{{partner.deposit_date_in ? (partner.deposit_date_in | date:'d MMM y') : '—'}}</span>
            <span class="lbl">{{ t('partnerDetail.fields.depositDateOut') }}</span>
            <span>{{partner.deposit_date_out ? (partner.deposit_date_out | date:'d MMM y') : '—'}}</span>
          </ng-container>
          <ng-container *ngIf="partner.commission_value != null">
            <span class="lbl">{{ t('partnerDetail.fields.commission') }}</span>
            <span>{{partner.commission_value | number:'1.0-4'}} · {{commissionBasisLabel(partner.commission_basis)}}</span>
          </ng-container>
        </div>
      </div>

      <div class="info-grid kv-list" style="margin-top:10px">
        <span class="lbl">{{ t('partnerDetail.fields.notes') }}</span><span class="notes">{{partner.notes || '—'}}</span>
        <ng-container *ngIf="partner.customer_service_note">
          <span class="lbl">{{ t('partnerDetail.fields.note') }} <span class="dwh-badge">DWH</span></span>
          <!-- Long text: under the label, across the whole column -->
          <span class="notes dwh-note dwh-note-full" [innerHTML]="partner.customer_service_note"></span>
        </ng-container>
      </div>
      <!-- Pola dodatkowe tenanta (migracja 0328) — podgląd; edycja w oknie „Edytuj". -->
      @if (partner.custom_fields?.length) {
        <div class="info-grid" style="margin-top:10px;display:block">
          <app-custom-fields [fields]="partner.custom_fields!" [readonly]="true" />
        </div>
      }

      <!-- Dane dodatkowe — CRM + DWH -->
      <div class="info-section">
        <div class="info-section-title"><i class="ei ei-settings"></i> {{ t('partnerDetail.sections.additionalData') }}</div>
        <div class="info-grid kv-list">
          <span class="lbl">{{ t('partnerDetail.fields.onlinePct') }}</span><span>{{partner.online_pct != null ? partner.online_pct + '%' : '—'}}</span>
          <ng-container *ngIf="partner.subdomain || partner.dwh_partner_id">
            <span class="lbl">{{ t('partnerDetail.fields.subdomain') }} <span class="dwh-badge" *ngIf="partner.subdomain_from_dwh">DWH</span></span>
            <span style="font-family:monospace">{{partner.subdomain || '—'}}</span>
          </ng-container>
          <ng-container *ngIf="partner.language || partner.dwh_partner_id">
            <span class="lbl">{{ t('partnerDetail.fields.language') }} <span class="dwh-badge" *ngIf="partner.language_from_dwh">DWH</span></span>
            <span>{{(partner.language | tenantLabel:'languages') || '—'}}</span>
          </ng-container>
          <ng-container *ngIf="partner.partner_currency || partner.dwh_partner_id">
            <span class="lbl">{{ t('partnerDetail.fields.currency') }} <span class="dwh-badge" *ngIf="partner.partner_currency_from_dwh">DWH</span></span>
            <span>{{partner.partner_currency || '—'}}</span>
          </ng-container>
          <ng-container *ngIf="partner.dwh_currency">
            <span class="lbl">{{ t('partnerDetail.fields.partnerCurrency') }} <span class="dwh-badge">DWH</span></span>
            <span>{{partner.dwh_currency}}</span>
          </ng-container>
          <ng-container *ngIf="partner.country || partner.dwh_partner_id">
            <span class="lbl">{{ t('partnerDetail.fields.country') }} <span class="dwh-badge" *ngIf="partner.country_from_dwh">DWH</span></span>
            <span>{{(partner.country | tenantLabel:'countries') || '—'}}</span>
          </ng-container>
          <ng-container *ngIf="partner.max_debit != null">
            <span class="lbl">{{ t('partnerDetail.fields.creditLimit') }} <span class="dwh-badge">DWH</span></span>
            <span>{{partner.max_debit | number:'1.2-2'}}</span>
          </ng-container>
        </div>
      </div>

      <!-- Agent -->
      <div *ngIf="partner.agent_name || partner.agent_email || partner.agent_phone"
           class="info-section">
        <div class="info-section-title"><i class="ei ei-handshake"></i> {{ t('partnerDetail.sections.agent') }}</div>
        <div class="info-grid kv-list">
          <span class="lbl">{{ t('partnerDetail.fields.fullName') }}</span><span>{{partner.agent_name || '—'}}</span>
          <span class="lbl">{{ t('partnerDetail.fields.email') }}</span><span>{{partner.agent_email || '—'}}</span>
          <span class="lbl">{{ t('partnerDetail.fields.phone') }}</span><span>{{(partner.agent_phone | phone) || '—'}}</span>
        </div>
      </div>

      <!-- Powiązane dokumenty -->
      <div class="info-section">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">
          <div class="info-section-title" style="margin-bottom:0"><i class="ei ei-paperclip"></i> {{ t('documents.titleWithCount', { count: linkedDocs.length }) }}</div>
          <button class="btn btn-g btn-sm" *ngIf="canEdit" (click)="showDocPicker = true">+ {{ t('documents.add') }}</button>
        </div>
        <div *ngIf="linkedDocs.length === 0" style="font-size:12px;color:var(--gray-400);text-align:center;padding:8px">{{ t('partnerDetail.documents.empty') }}</div>
        <div *ngFor="let d of linkedDocs"
             style="display:flex;align-items:center;gap:8px;padding:4px 0;border-bottom:1px solid var(--gray-100);cursor:pointer"
             (click)="openDocument(d)" [title]="t('partnerDetail.documents.goTo')">
          <span style="font-size:14px"><i class="ei ei-file"></i></span>
          <div style="flex:1;min-width:0">
            <div style="font-size:12px;font-weight:600;color:var(--gray-700);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
              {{d.document_title || d.doc_number || t('partnerDetail.documents.fallbackTitle', { id: d.document_id })}}
            </div>
            <div style="font-size:10px;color:var(--gray-400)">
              <span *ngIf="d.doc_number">#{{d.doc_number}} · </span>
              <span *ngIf="d.doc_type">{{d.doc_type}}</span>
            </div>
          </div>
          <button class="act-ctrl-btn del" (click)="$event.stopPropagation(); unlinkDoc(d)" [title]="t('partnerDetail.documents.unlink')" [attr.aria-label]="'actions.remove' | transloco">✕</button>
        </div>
      </div>

      <div *ngIf="activeOpps.length" class="opp-section">
        <h4>{{ t('partnerDetail.opportunities.titleWithCount', { count: activeOpps.length }) }}</h4>
        <div *ngFor="let o of activeOpps" class="opp-item">
          <span class="opp-status-badge opp-st-{{o.opp_status}}">{{oppStatusLabel(o.opp_status)}}</span>
          <span class="opp-title">{{o.title}}</span>
          <span class="opp-value" *ngIf="o.opp_value">{{o.opp_value | number:'1.0-0'}} {{o.opp_currency}}</span>
          <span class="opp-due" *ngIf="o.opp_due_date">{{ t('partnerDetail.opportunities.dueBy', { date: (o.opp_due_date | date:'d MMM y') }) }}</span>
        </div>
      </div>
      </ng-container>
    </div>

    <div class="activities-card card-col-mid">
      <!-- Pasek tabów -->
      <div class="mid-tabs one-line">
        <button class="tab-btn" [class.active]="midTab==='all'" (click)="midTab='all'">
          {{ t('activity.tabs.all') }}
          <wt-activity-count-badge [activities]="partner.activities||[]"></wt-activity-count-badge>
        </button>
        <button class="tab-btn" [class.active]="midTab==='attachments'" (click)="midTab='attachments'">{{ 'attachments.title' | transloco }}</button>
        <button class="tab-btn" [class.active]="midTab==='tasks'" (click)="midTab='tasks'">{{ t('activity.tabs.tasks') }}</button>
        <button class="tab-btn" [class.active]="midTab==='notes'" (click)="midTab='notes'">{{ t('activity.tabs.notes') }}</button>
        <button class="tab-btn" [class.active]="midTab==='emails'" (click)="midTab='emails'; refreshEmailActivities()">
          {{ t('activity.tabs.emails') }}
          <span *ngIf="emailActivityCount>0" class="email-badge">{{emailActivityCount}}</span>
        </button>
        <button class="tab-btn" [class.active]="midTab==='whatsapp'" (click)="openWhatsappTab()">WhatsApp</button>
        <button class="tab-btn" *ngIf="hasPbxFeature" [class.active]="midTab==='sms'" (click)="openSmsTab()" style="justify-content:center">SMS</button>
        <button class="tab-btn" [class.active]="midTab==='calls'" (click)="midTab='calls'">{{ t('activity.tabs.calls') }}</button>
        <button class="tab-btn" [class.active]="midTab==='meetings'" (click)="midTab='meetings'">{{ t('activity.tabs.meetings') }}</button>
      </div>

      <!-- ── Tab: Aktywności ─────────────────────────────────────────────── -->
      <div *ngIf="midTab==='attachments'" style="flex:1;overflow-y:auto;min-height:0">
        <wt-entity-attachments sourceType="partner" [sourceId]="pid" [aggregate]="true" (sourceOpened)="openAttachmentSource($event)"></wt-entity-attachments>
      </div>
      <div *ngIf="midTab!=='attachments' && midTab!=='emails' && midTab!=='whatsapp' && midTab!=='sms'" style="overflow-y:auto;flex:1;padding:12px;display:flex;flex-direction:column;gap:8px">
        <div style="display:flex;justify-content:flex-end">
          <button class="btn btn-p btn-sm" *ngIf="canEdit" (click)="openNewActivityForm()"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg> {{ t('activity.add') }}</button>
        </div>

        <wt-linked-project-tasks *ngIf="partnerRouteId && (midTab==='tasks' || midTab==='all')"
                                 sourceType="partner" [sourceId]="partnerRouteId" [sourceName]="partner.company"></wt-linked-project-tasks>
        <div class="new-activity-form" *ngIf="showNewActivity">
          <!-- Typ (ustalany kontekstem zakładki, nie wybierany ręcznie — jak w crm-lead-detail.component.ts) -->
          <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.5px;color:var(--orange-text)">
            <wt-act-type-icon [type]="actForm.type"></wt-act-type-icon> {{actTypeName(actForm.type)}}
          </div>
          <!-- Edytowalny tytuł tylko dla Spotkania i Maila (Mail ma osobny formularz w zakładce „Maile") -->
          <input *ngIf="actForm.type==='meeting'" [(ngModel)]="actForm.title" [placeholder]="t('partnerDetail.activity.meetingSubjectPlaceholder')" class="act-input"
                 [class.fi-err]="actSubmitted && !actForm.title?.trim()">
          @if (actSubmitted && !actForm.title?.trim()) { <span class="ferr">{{ t('fieldErrors.title') }}</span> }
          <!-- Termin + przypomnienie + przypisz + priorytet — layout matches crm-lead-detail.component.ts 1:1 -->
          <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(140px, 1fr));gap:6px;align-items:start">
            <label style="font-size:12px;color:var(--gray-400);font-weight:600;display:flex;flex-direction:column;gap:4px">{{ t('activity.form.dueDate') }}
              <div style="position:relative">
                <div *ngIf="actDueDateOpen" style="position:fixed;inset:0;z-index:99" (click)="actDueDateOpen=false"></div>
                <button type="button" class="act-input"
                        style="display:flex;align-items:center;gap:4px;width:100%;text-align:left;cursor:pointer;background:var(--surface);padding:4px 8px"
                        (click)="actDueDateOpen=!actDueDateOpen">
                  <span style="flex:1;font-size:12px" [style.color]="actDueDatePreset ? 'var(--ink-strong)' : 'var(--gray-400)'">
                    {{actDueDateSelectedLabel || t('activity.dueDate.none')}}
                  </span>
                  <span style="font-size:10px;color:var(--gray-400)">{{actDueDateOpen ? '▲' : '▾'}}</span>
                </button>
                <div *ngIf="actDueDateOpen"
                     style="position:absolute;top:calc(100% + 2px);left:0;min-width:200px;background:var(--surface);border:1px solid var(--gray-300);border-radius:8px;box-shadow:0 4px 16px rgba(0,0,0,.14);z-index:100;overflow:hidden">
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
                <input type="time" [(ngModel)]="actDueDateHour" (change)="setActDueDateHour(actDueDateHour)" class="act-input" style="width:90px;font-size:12px;padding:4px 6px">
                <button type="button" (click)="clearDueDate()" style="background:none;border:none;cursor:pointer;color:var(--gray-400);font-size:12px;padding:0"><i class="ei ei-trash"></i></button>
              </div>
              <input *ngIf="actDueDatePreset==='custom'" type="datetime-local" [(ngModel)]="actForm.activity_at" class="act-input" style="font-size:12px;margin-top:2px">
            </label>
            <label style="font-size:12px;color:var(--gray-400);font-weight:600;display:flex;flex-direction:column;gap:4px">{{ t('activity.form.reminder') }}
              <select [(ngModel)]="actReminderType" class="act-input" style="font-size:12px">
                <option *ngFor="let r of reminderOptions" [value]="r.value">{{ t(r.labelKey) }}</option>
              </select>
              <input *ngIf="actReminderType==='custom'" type="datetime-local" [(ngModel)]="actReminderAt" class="act-input" style="font-size:12px;margin-top:2px">
            </label>
            <label style="font-size:12px;color:var(--gray-400);font-weight:600;display:flex;flex-direction:column;gap:4px">{{ t('activity.form.owner') }}
              <select [(ngModel)]="actForm.assigned_to" class="act-input" style="font-size:12px">
                <option value="">{{ t('partnerDetail.activity.ownerMeDefault') }}</option>
                <option *ngFor="let u of crmUsers" [value]="u.id">{{u.display_name}}</option>
              </select>
            </label>
            <label *ngIf="actForm.type==='task'" style="font-size:12px;color:var(--gray-400);font-weight:600;display:flex;flex-direction:column;gap:4px">{{ t('activity.form.priority') }}
              <select [(ngModel)]="actForm.priority" class="act-input" style="font-size:12px">
                <option value="">{{ t('activity.form.none') }}</option>
                <option value="asap">{{ t('labels.priorities.asap') }}</option>
                <option value="important">{{ t('labels.priorities.important') }}</option>
                <option value="medium">{{ t('labels.priorities.medium') }}</option>
                <option value="low">{{ t('labels.priorities.low') }}</option>
              </select>
            </label>
          </div>
          <!-- Spotkanie: miejsce + uczestnicy -->
          <ng-container *ngIf="actForm.type === 'meeting'">
            <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(140px, 1fr));gap:6px">
              <label style="font-size:12px;color:var(--gray-400);display:flex;flex-direction:column;gap:2px">
                {{ t('meetings.durationMin') }}
                <input type="number" min="0" [(ngModel)]="actForm.duration_min" [placeholder]="t('partnerDetail.activity.durationPlaceholder')" class="act-input" style="font-size:12px">
              </label>
            </div>
            <label style="font-size:12px;color:var(--gray-400);display:flex;flex-direction:column;gap:2px">
              {{ t('meetings.meetingLocation') }}
              <input [(ngModel)]="actForm.meeting_location" [placeholder]="t('meetings.locationPlaceholder')" class="act-input" style="font-size:12px">
            </label>
            <label style="font-size:12px;color:var(--gray-400);display:flex;flex-direction:column;gap:2px">
              {{ t('partnerDetail.activity.participantsEmails') }}
              <div class="participant-input-wrap">
                <div class="participant-chips">
                  <span *ngFor="let e of actForm.participantList; let i = index" class="participant-chip">
                    {{e}} <button (click)="removeParticipant(actForm, i)" type="button" [attr.aria-label]="'actions.remove' | transloco">✕</button>
                  </span>
                  <input class="participant-input" [(ngModel)]="participantQuery"
                         (ngModelChange)="filterSuggestions()"
                         (keydown.enter)="addParticipantFromInput(actForm)"
                         (keydown.Tab)="addParticipantFromInput(actForm)"
                         [placeholder]="t('partnerDetail.activity.participantPlaceholder')" autocomplete="off">
                </div>
                <div class="suggestions-dropdown" *ngIf="filteredSuggestions.length && participantQuery">
                  <div *ngFor="let s of filteredSuggestions" class="suggestion-item"
                       (mousedown)="pickSuggestion(actForm, s)">
                    <span style="font-weight:600">{{s.name}}</span>
                    <span style="color:var(--gray-400);margin-left:6px;font-size:12px">{{s.email}}</span>
                  </div>
                </div>
              </div>
            </label>
          </ng-container>
          <!-- Treść Quill -->
          <quill-editor [(ngModel)]="actForm.body" [modules]="quillModules"
                        style="background:var(--surface)" [placeholder]="t('partnerDetail.activity.bodyPlaceholder')"></quill-editor>
          <wt-pending-attachments *ngIf="actForm.type==='task' || actForm.type==='note'" [(files)]="pendingActivityFiles"></wt-pending-attachments>
          <div class="act-actions">
            @if (actSubmitted) { <wt-form-error-summary [count]="actForm.title?.trim() ? 0 : 1" /> }
            <button class="btn btn-g btn-sm" (click)="showNewActivity = false; pendingActivityFiles = []">{{ 'actions.cancel' | transloco }}</button>
            <button class="btn btn-p btn-sm" (click)="addActivity()" [disabled]="savingActivity">
              {{savingActivity ? '…' : ('actions.save' | transloco)}}
            </button>
          </div>
        </div>
        <!-- Karty aktywności -->
        <div *ngFor="let a of filteredActivities" class="act-card" [attr.id]="'crm-activity-' + a.id"
             [class.act-closed]="a.status==='closed'"
             [class.act-card-expanded]="isActExpanded(a.id)"
             [class.act-card-editable]="canEdit && inlineEditActId!==a.id"
             [class.act-today]="a.status!=='closed' && a.activity_at && isActToday(a.activity_at)"
             (click)="canEdit && inlineEditActId!==a.id && startInlineEdit(a)" wtActivate>
          <ng-container *ngIf="inlineEditActId!==a.id">
            <div style="display:flex;align-items:center;gap:8px;margin-bottom:4px">
              <span style="font-size:16px;display:inline-flex"><wt-act-type-icon [type]="a.type"></wt-act-type-icon></span>
              <span class="act-type-name">{{actTypeName(a.type)}}</span>
              <span class="act-status-badge act-status-{{a.status||'new'}}">{{actStatusLabel(a.status||'new')}}</span>
              <span *ngIf="a.type==='task' && a.priority" class="priority-badge priority-{{a.priority}}">{{priorityLabel(a.priority)}}</span>
              <span *ngIf="a.activity_at" style="font-size:10px;color:var(--gray-400);margin-left:auto;white-space:nowrap">{{a.activity_at | date:'d MMM y, HH:mm'}}</span>
              <span *ngIf="!a.activity_at && a.created_at" style="font-size:10px;color:var(--gray-400);margin-left:auto;white-space:nowrap">{{ t('activity.card.createdAt', { date: (a.created_at|date:'d MMM y, HH:mm') }) }}</span>
              <wt-add-to-calendar *ngIf="a.activity_at && a.type !== 'email' && a.type !== 'marketing_email' && a.type !== 'note'"
                                  [entry]="calendarEntryOf(a)" (click)="$event.stopPropagation()"></wt-add-to-calendar>
            </div>
            <div class="act-card-title">{{a.title}}</div>
            <div class="act-meta">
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
            <wt-entity-attachments *ngIf="a.type==='task' || a.type==='note'" sourceType="partner-activity" [sourceId]="a.id" [compact]="true" [attachmentCount]="a.attachment_count ?? null" [canUpload]="canEdit" (fileCountChange)="a.attachment_count = $event"></wt-entity-attachments>
            <div *ngIf="canEdit && a.type==='task'" class="task-actions-row" (click)="$event.stopPropagation()">
              <button *ngIf="a.status!=='closed'" class="btn-task-close" (click)="closeActivity(a)" [disabled]="savingActivity">✓ {{ t('activity.card.closeTask') }}</button>
              <button *ngIf="a.status==='closed'" class="btn-task-reopen" (click)="reopenActivity(a)" [disabled]="savingActivity">↩ {{ t('activity.card.reopen') }}</button>
            </div>
            <div class="act-card-controls">
              <button *ngIf="canEdit" class="act-ctrl-btn del" (click)="$event.stopPropagation(); deleteActivity(a)" [title]="t('activity.card.delete')" [attr.aria-label]="t('activity.card.delete')"><i class="ei ei-trash"></i></button>
            </div>
          </ng-container>
          <!-- Inline edit — layout matches crm-lead-detail.component.ts's inline edit 1:1 -->
          <div *ngIf="inlineEditActId===a.id" style="margin-top:10px;display:flex;flex-direction:column;gap:6px" (click)="$event.stopPropagation()">
            <input *ngIf="a.type==='meeting' || a.type==='email'" [(ngModel)]="inlineEditForm.title" class="act-input"
                   [placeholder]="a.type==='email' ? t('email.placeholders.subject') : t('partnerDetail.activity.meetingSubjectPlaceholder')"
                   [class.fi-err]="inlineEditSubmitted && !inlineEditForm.title?.trim()">
            @if (inlineEditSubmitted && !inlineEditForm.title?.trim()) { <span class="ferr">{{ t(a.type==='email' ? 'fieldErrors.subject' : 'fieldErrors.title') }}</span> }
            <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(140px, 1fr));gap:6px">
              <label style="font-size:12px;color:var(--gray-500);display:flex;flex-direction:column;gap:2px;font-weight:600">
                {{ t('activity.form.dateTime') }}
                <input type="datetime-local" [(ngModel)]="inlineEditForm.activity_at" class="act-input" style="font-size:12px">
              </label>
              <label style="font-size:12px;color:var(--gray-500);display:flex;flex-direction:column;gap:2px;font-weight:600">
                {{ t('activity.form.reminder') }}
                <select [(ngModel)]="inlineEditForm.reminder_type" class="act-sel" style="font-size:12px">
                  <option value="">{{ t('activity.form.none') }}</option>
                  <option *ngFor="let r of reminderOptions" [value]="r.value">{{ t(r.labelKey) }}</option>
                </select>
              </label>
              <label style="font-size:12px;color:var(--gray-500);display:flex;flex-direction:column;gap:2px;font-weight:600">
                {{ t('activity.form.owner') }}
                <select [(ngModel)]="inlineEditForm.assigned_to" class="act-sel" style="font-size:12px">
                  <option value="">{{ t('activity.form.none') }}</option>
                  <option *ngFor="let u of crmUsers" [value]="u.id">{{u.display_name}}</option>
                </select>
              </label>
            </div>
            <ng-container *ngIf="a.type === 'opportunity'">
              <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(120px, 1fr));gap:6px">
                <label style="font-size:12px;color:var(--gray-500);display:flex;flex-direction:column;gap:2px;font-weight:600">
                  {{ t('partnerDetail.opportunities.status') }}
                  <select [(ngModel)]="inlineEditForm.opp_status" class="act-sel" style="font-size:12px">
                    <option value="new">{{ t('partnerDetail.opportunities.statuses.new') }}</option>
                    <option value="in_progress">{{ t('partnerDetail.opportunities.statuses.in_progress') }}</option>
                    <option value="closed">{{ t('partnerDetail.opportunities.statuses.closed') }}</option>
                  </select>
                </label>
                <label style="font-size:12px;color:var(--gray-500);display:flex;flex-direction:column;gap:2px;font-weight:600">
                  {{ t('activity.form.dueDate') }}
                  <input type="date" [(ngModel)]="inlineEditForm.opp_due_date" class="act-input" style="font-size:12px">
                </label>
              </div>
              <div style="display:grid;grid-template-columns:2fr 1fr;gap:6px">
                <label style="font-size:12px;color:var(--gray-500);display:flex;flex-direction:column;gap:2px;font-weight:600">
                  {{ t('partnerDetail.fields.value') }}
                  <input type="number" min="0" step="0.01" [(ngModel)]="inlineEditForm.opp_value" class="act-input" style="font-size:12px">
                </label>
                <label style="font-size:12px;color:var(--gray-500);display:flex;flex-direction:column;gap:2px;font-weight:600">
                  {{ t('partnerDetail.fields.currency') }}
                  <select [(ngModel)]="inlineEditForm.opp_currency" class="act-sel" style="font-size:12px">
                    <option value="PLN">PLN</option><option value="EUR">EUR</option>
                    <option value="USD">USD</option><option value="GBP">GBP</option>
                  </select>
                </label>
              </div>
            </ng-container>
            <quill-editor [(ngModel)]="inlineEditForm.body" [modules]="quillModules" style="background:var(--surface)" [placeholder]="t('activity.form.bodyShortPlaceholder')"></quill-editor>
            <wt-entity-attachments *ngIf="a.type==='task' || a.type==='note'" sourceType="partner-activity" [sourceId]="a.id" [compact]="true" [attachmentCount]="a.attachment_count ?? null" [canUpload]="canEdit" (fileCountChange)="a.attachment_count = $event"></wt-entity-attachments>
            <div style="display:flex;gap:6px;justify-content:flex-end">
              @if (inlineEditSubmitted) { <wt-form-error-summary [count]="inlineEditForm.title?.trim() ? 0 : 1" /> }
              <button class="btn btn-g btn-sm" (click)="cancelInlineEdit()">{{ 'actions.cancel' | transloco }}</button>
              <button class="btn btn-p btn-sm" (click)="saveInlineEdit(a)" [disabled]="savingActivity">{{savingActivity?'…':('actions.save' | transloco)}}</button>
            </div>
          </div>
        </div>
        <div class="empty-act" *ngIf="!filteredActivities.length">{{ t('partnerDetail.activity.empty') }}</div>
      </div>

      <!-- ── Tab: Maile ──────────────────────────────────────────────────── -->
      <div *ngIf="midTab==='emails'" style="flex:1;overflow-y:auto;padding:16px;display:flex;flex-direction:column;gap:0">
        <div style="display:flex;justify-content:flex-end;gap:6px;margin-bottom:10px">
          <button class="btn btn-p btn-sm" *ngIf="canEdit && !showEmailCompose" [disabled]="connectingEmail" (click)="openEmailCompose()">@if (connectingEmail) { {{ t('email.connecting') }} } @else { + {{ t('email.new') }} }</button>
        </div>

        <!-- INLINE COMPOSE -->
        <div *ngIf="showEmailCompose" style="background:var(--gray-50);border:1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface));border-radius:10px;padding:14px;margin-bottom:14px;display:flex;flex-direction:column;gap:8px">
          <div style="display:flex;align-items:center;justify-content:space-between">
            <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.5px;color:var(--orange-text)"><i class="ei ei-mail"></i> {{ t('email.new') }}</div>
            <button style="background:none;border:none;cursor:pointer;color:var(--gray-400);font-size:14px" (click)="showEmailCompose=false" [attr.aria-label]="'actions.close' | transloco">✕</button>
          </div>
          <!-- Provider row — always visible when compose is open. Every user connects
               their OWN mailbox (triggered from "Nowy email"); this shows which
               account is currently connected, or that the tenant hasn't chosen a
               provider yet. -->
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <div style="display:flex;gap:8px;flex-wrap:wrap;flex:1;min-width:0;align-items:stretch">
              <div *ngIf="emailConnected"
                   [style.border]="'1.5px solid ' + emailProviderColor"
                   [style.background]="emailProviderBg"
                   style="display:inline-flex;align-items:center;gap:8px;max-width:100%;box-sizing:border-box;font-size:12px;color:var(--gray-700);border-radius:6px;overflow:hidden;padding-right:8px">
                <span style="min-width:0;padding:4px 0 4px 10px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"
                      [title]="emailAddress">{{ t('email.from') }} <strong>{{emailAddress}}</strong> · {{emailProviderLabel}}</span>
                <button type="button" (click)="disconnectEmail()" style="background:none;border:none;cursor:pointer;color:var(--gray-500);font-size:10px;text-decoration:underline;flex-shrink:0;padding:0">{{ t('email.disconnect') }}</button>
              </div>
              <div *ngIf="!emailProviderKey && !settings.settings().crm_training_mode" class="lead-note lead-note-warn"><i class="ei ei-warn"></i> {{ t('email.notConfigured') }}</div>
            </div>
            <div *ngIf="settings.settings().crm_training_mode" class="lead-note lead-note-warn"><i class="ei ei-graduation"></i> {{ t('email.trainingMode') }}</div>
          </div>
          <!-- Email form — shown when connected or training mode -->
          <ng-container *ngIf="emailConnected || settings.settings().crm_training_mode">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <select *ngIf="emailTemplates.length>0" (change)="applyEmailTemplate(emailTemplates[$any($event.target).selectedIndex-1])"
                      style="font-size:12px;padding:4px 8px;border:1px solid var(--gray-300);border-radius:6px;color:var(--gray-700);flex-shrink:0">
                <option value="">{{ t('email.noTemplate') }}</option>
                <option *ngFor="let template of emailTemplates" [value]="template.id">{{template.name}}</option>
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
              <button *ngIf="emailProviderKey==='gmail' && emailConnected && !driveNeedsReauth" class="btn btn-g btn-sm" style="flex-shrink:0" (click)="openDrivePicker()" [disabled]="drivePickerLoading">@if (drivePickerLoading) { {{ 'states.loading' | transloco }} } @else { <i class="ei ei-folder"></i> {{ t('email.fromGoogleDrive') }} }</button>
            </div>
            <div *ngIf="driveNeedsReauth" class="lead-note lead-note-warn">
              <i class="ei ei-warn"></i> {{ t('email.driveReauthRequired') }}
            </div>
            <div *ngIf="emailAttachments.length>0" style="display:flex;flex-wrap:wrap;gap:4px">
              <span *ngFor="let f of emailAttachments; let i=index" style="background:color-mix(in srgb, #eff6ff var(--tint-mix), var(--surface));color:oklch(from #1d4ed8 max(l, var(--text-min-l)) c h);border-radius:12px;padding:2px 8px;font-size:12px;display:flex;align-items:center;gap:4px"><i class="ei ei-paperclip"></i> {{f.name}}<button (click)="removeAttachment(i)" style="background:none;border:none;cursor:pointer;color:var(--gray-400);font-size:12px;padding:4px;margin:-4px" [attr.aria-label]="'actions.remove' | transloco">✕</button></span>
            </div>
            <div *ngIf="emailError" class="lead-note lead-note-err"><i class="ei ei-warn"></i> {{emailError}}</div>
            <div style="display:flex;gap:6px;justify-content:flex-end">
              @if (emailSubmitted) { <wt-form-error-summary [count]="emailErrorCount()" /> }
              <button class="btn btn-g" [disabled]="sendingEmail" (click)="showEmailCompose=false">{{ 'actions.cancel' | transloco }}</button>
              <button class="btn btn-p" (click)="sendEmail()" [disabled]="sendingEmail">@if (sendingEmail) { {{ t('email.sending') }} } @else { <i class="ei ei-send"></i> {{ t('email.sendAction') }} }</button>
            </div>
          </ng-container>
        </div>

        <div *ngIf="emailActivities.length===0" class="empty-act">{{ emailStatus?.configured===false ? t('email.notConfigured') : t('partnerDetail.email.empty') }}</div>

        <!-- Email cards — expand/collapse inline -->
        <div *ngFor="let a of emailActivities" style="border:1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface));border-radius:10px;margin-bottom:8px;background:var(--surface)"
             [style.border-left]="expandedEmailId===a.id ? '3px solid #3b82f6' : hasUnreadInActivity(a) ? '3px solid #ef4444' : '3px solid #dbeafe'">
          <div style="display:flex;align-items:center;gap:8px;padding:10px 12px;cursor:pointer;user-select:none"
               [style.background]="expandedEmailId===a.id ? 'color-mix(in srgb, #eff6ff var(--tint-mix), var(--surface))' : hasUnreadInActivity(a) ? 'var(--gray-50)' : 'var(--surface)'"
               (click)="toggleEmailExpand(a)">
            <span style="font-size:16px;flex-shrink:0"><i class="ei ei-mail"></i></span>
            <div style="flex:1;min-width:0">
              <div style="display:flex;align-items:center;gap:6px">
                <strong style="font-size:12px;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{{a.title}}</strong>
                <span *ngIf="hasUnreadInActivity(a)" style="width:8px;height:8px;border-radius:50%;background:#ef4444;flex-shrink:0"></span>
              </div>
              <div style="font-size:10px;color:var(--gray-400);margin-top:1px">
                <span *ngIf="a.activity_at">{{a.activity_at|date:'d MMM y, HH:mm'}}</span>
                <span *ngIf="a.created_by_name"> · {{a.created_by_name}}</span>
                <span *ngIf="!a.created_by_name && !a.assigned_to_name" style="color:oklch(from #ef4444 max(l, var(--text-min-l)) c h)"> ↩ {{ t('email.incomingReply') }}</span>
              </div>
            </div>
            <span style="font-size:12px;color:var(--gray-400);flex-shrink:0">{{expandedEmailId===a.id ? '▲' : '▾'}}</span>
          </div>
          <div *ngIf="expandedEmailId===a.id" style="border-top:1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface));padding:12px;display:flex;flex-direction:column;gap:8px">
            <ng-container *ngIf="a.gmail_thread_id; else singleBody">
              <div *ngIf="loadingThread" style="font-size:12px;color:var(--gray-400);padding:4px 0">{{ t('email.thread.loading') }}</div>
              <div *ngIf="!loadingThread && threadUnavailableReason" class="lead-note lead-note-warn">{{threadUnavailableReason}}</div>
              <div *ngFor="let m of threadMessages"
                   [style.background]="m.created_by ? 'var(--surface)' : 'color-mix(in srgb, #fffbeb var(--tint-mix), var(--surface))'"
                   [style.border]="m.created_by ? '1px solid #e5e7eb' : '1px solid #fbbf24'"
                   style="border-radius:8px;padding:10px;display:flex;flex-direction:column;gap:4px">
                <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;color:var(--gray-500)">
                  <span style="display:flex;align-items:center;gap:4px">
                    <span style="font-size:10px;color:var(--gray-400)">{{m.created_by ? t('email.to') : t('email.from')}}</span>
                    <span style="font-weight:600">{{m.created_by ? firstAddressDisplay(m.to) : firstAddressDisplay(m.from)}}</span>
                    <span *ngIf="m.created_by && extraAddressCount(m.to) > 0" style="font-size:10px;color:var(--gray-400)">+{{extraAddressCount(m.to)}}</span>
                  </span>
                  <span>{{m.date | date:'d MMM y, HH:mm'}}</span>
                </div>
                <div *ngIf="m.cleanBody || m.snippet" style="font-size:12px;line-height:1.6;color:var(--gray-700);background:var(--gray-50);border-radius:6px;padding:8px;max-height:200px;overflow-y:auto" [innerHTML]="m.cleanBody || m.snippet"></div>
                <ng-container *ngIf="m.quotedBody">
                  <button (click)="m._showQuote = !m._showQuote" style="font-size:12px;color:var(--gray-500);background:none;border:none;cursor:pointer;padding:2px 0;text-align:left">
                    {{m._showQuote ? '▲ ' + t('email.hideQuoted') : '▾ ' + t('email.showQuoted')}}
                  </button>
                  <div *ngIf="m._showQuote" style="font-size:12px;line-height:1.6;color:var(--gray-500);border-left:3px solid var(--gray-300);padding:8px;margin-top:2px;max-height:200px;overflow-y:auto" [innerHTML]="m.quotedBody"></div>
                </ng-container>
              </div>
            </ng-container>
            <ng-template #singleBody>
              <div *ngIf="a.safeBody" style="font-size:12px;line-height:1.6;color:var(--gray-700);background:var(--gray-50);border-radius:6px;padding:10px;max-height:400px;overflow-y:auto" [innerHTML]="a.safeBody"></div>
            </ng-template>
            <div *ngIf="showReplyInline" style="border:1px solid color-mix(in srgb, #dbeafe var(--tint-mix), var(--surface));border-radius:8px;padding:12px;background:var(--gray-50);display:flex;flex-direction:column;gap:8px">
              <!-- Compact header -->
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
                <div style="font-size:12px;color:var(--gray-700);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                  ↩ <strong>{{ t('email.reply.replyingTo') }}</strong> {{inlineReplyForm.recipientList[0] || '—'}}
                  <span style="color:var(--gray-400)"> · </span>{{inlineReplyForm.subject}}
                </div>
                <button (click)="showReplyDetails=!showReplyDetails"
                        style="flex-shrink:0;background:none;border:1px solid var(--gray-300);border-radius:5px;color:var(--gray-500);font-size:10px;padding:2px 8px;cursor:pointer">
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
              </div>
              <div *ngIf="inlineReplyAttachments.length>0" style="display:flex;flex-wrap:wrap;gap:4px">
                <span *ngFor="let f of inlineReplyAttachments; let i=index" style="background:color-mix(in srgb, #eff6ff var(--tint-mix), var(--surface));color:oklch(from #1d4ed8 max(l, var(--text-min-l)) c h);border-radius:12px;padding:2px 8px;font-size:12px;display:flex;align-items:center;gap:4px"><i class="ei ei-paperclip"></i> {{f.name}}<button (click)="removeInlineReplyAttachment(i)" style="background:none;border:none;cursor:pointer;color:var(--gray-400);font-size:12px;padding:4px;margin:-4px" [attr.aria-label]="'actions.remove' | transloco">✕</button></span>
              </div>
              <div *ngIf="inlineReplyError" class="lead-note lead-note-err"><i class="ei ei-warn"></i> {{inlineReplyError}}</div>
              <div style="display:flex;gap:6px;justify-content:flex-end">
                @if (inlineReplySubmitted) { <wt-form-error-summary [count]="inlineReplyErrorCount()" /> }
                <button class="btn btn-g" [disabled]="inlineReplySending" (click)="cancelInlineReply()">{{ 'actions.cancel' | transloco }}</button>
                <button class="btn btn-p" (click)="sendInlineReply()" [disabled]="inlineReplySending">@if (inlineReplySending) { {{ t('email.sending') }} } @else { <i class="ei ei-send"></i> {{ t('email.reply.send') }} }</button>
              </div>
            </div>
            <div *ngIf="!showReplyInline" style="display:flex;gap:6px">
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

        <div *ngIf="whatsappConfigured===true" id="wa-new-message" style="background:var(--gray-50);border:1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface));border-radius:10px;padding:14px;display:flex;flex-direction:column;gap:8px">
          <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.5px;color:var(--orange-text)"><i class="ei ei-message"></i> {{ t('whatsapp.newMessage') }}</div>

          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <div style="display:inline-flex;align-items:center;border:1.5px solid var(--orange-strong);background:color-mix(in srgb, #f0fdf4 var(--tint-mix), var(--surface));border-radius:6px;overflow:hidden">
              <span style="padding:4px 10px;font-size:12px;color:var(--gray-700)">{{ t('whatsapp.from') }} <strong>{{whatsappFromDisplay}}</strong> · WhatsApp</span>
            </div>
          </div>

          <label style="font-size:12px;font-weight:600;display:flex;flex-direction:column;gap:4px">{{ t('whatsapp.toField') }}
            <wt-phone-input [(ngModel)]="whatsappToPhone" [disabled]="!canEdit || whatsappSending" [invalid]="whatsappSubmitted && (!whatsappToPhone.trim() || whatsappToPhoneMissingCountryCode)" />
            @if (whatsappSubmitted && !whatsappToPhone.trim()) { <span class="ferr">{{ t('fieldErrors.phone') }}</span> }
          </label>
          <div *ngIf="whatsappToPhoneMissingCountryCode" style="font-size:12px;color:oklch(from #b45309 max(l, var(--text-min-l)) c h)">{{ t('whatsapp.missingCountryCode') }}</div>

          <div class="wa-mode-switch">
            <button type="button" [class.active]="whatsappMode==='template'" [disabled]="whatsappSending" (click)="whatsappMode='template'"><i class="ei ei-clipboard"></i> {{ t('whatsapp.mode.template') }}</button>
            <button type="button" [class.active]="whatsappMode==='text'" [disabled]="whatsappSending" (click)="whatsappMode='text'"><i class="ei ei-pencil"></i> {{ t('whatsapp.mode.text') }}</button>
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
          <div *ngIf="whatsappSuccess" style="color:oklch(from #16a34a max(l, var(--text-min-l)) c h);font-size:12px;background:color-mix(in srgb, #f0fdf4 var(--tint-mix), var(--surface));border-radius:6px;padding:6px 10px"><i class="ei ei-check-circle"></i> {{ t('whatsapp.sent') }}</div>

          <div style="display:flex;gap:6px;justify-content:flex-end">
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

          <div *ngFor="let conv of whatsappConversations" style="border:1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface));border-radius:10px;background:var(--surface)"
               [style.border-left]="getWhatsappConvState(conv.phone).expanded ? '3px solid #3b82f6' : '3px solid #dbeafe'">
            <div style="display:flex;align-items:center;gap:8px;padding:10px 12px;cursor:pointer;user-select:none"
                 [style.background]="getWhatsappConvState(conv.phone).expanded ? 'color-mix(in srgb, #eff6ff var(--tint-mix), var(--surface))' : 'var(--surface)'"
                 (click)="toggleWhatsappConvExpanded(conv.phone)">
              <span style="font-size:16px;flex-shrink:0"><i class="ei ei-message"></i></span>
              <div style="flex:1;min-width:0">
                <div style="display:flex;align-items:center;gap:6px">
                  <strong style="font-size:12px;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{{ t('whatsapp.conversation') }}</strong>
                </div>
                <div style="font-size:10px;color:var(--gray-400);margin-top:1px">
                  {{formatWhatsappHistoryPhone(conv.phone)}} · {{ t('whatsapp.lastMessage') }} {{conv.messages[conv.messages.length-1].created_at | date:'d MMM y, HH:mm'}}
                </div>
              </div>
              <span style="font-size:12px;color:var(--gray-400);flex-shrink:0">{{getWhatsappConvState(conv.phone).expanded ? '▲' : '▾'}}</span>
            </div>

            <div *ngIf="getWhatsappConvState(conv.phone).expanded" style="border-top:1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface));padding:12px;display:flex;flex-direction:column;gap:8px">
              <div *ngFor="let h of conv.messages"
                   [style.background]="h.direction==='incoming' ? 'color-mix(in srgb, #fffbeb var(--tint-mix), var(--surface))' : 'var(--surface)'"
                   [style.border]="h.direction==='incoming' ? '1px solid #fbbf24' : '1px solid #e5e7eb'"
                   style="border-radius:8px;padding:10px;display:flex;flex-direction:column;gap:4px">
                <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;color:var(--gray-500)">
                  <span style="display:flex;align-items:center;gap:4px">
                    <span style="font-size:10px;color:var(--gray-400)">{{h.direction==='outgoing' ? t('whatsapp.to') : t('whatsapp.from')}}</span>
                    <span style="font-weight:600">{{formatWhatsappHistoryPhone(h.direction==='outgoing' ? h.to_phone : h.from_phone)}}</span>
                  </span>
                  <span style="display:flex;align-items:center;gap:6px">
                    <span *ngIf="h.direction==='outgoing' && h.status==='failed'" class="wa-failed" [title]="t('whatsapp.status.failedHint')"><i class="ei ei-warn"></i> {{ t('whatsapp.status.failed') }}</span>
                    <span>{{h.created_at | date:'d MMM y, HH:mm'}}</span>
                  </span>
                </div>
                <div style="font-size:12px;line-height:1.6;color:var(--gray-700);background:var(--gray-50);border-radius:6px;padding:8px;max-height:200px;overflow-y:auto;white-space:pre-wrap">
                  <div [class.wa-body-clamp]="!isWhatsappExpanded(h.id)">{{h.message}}</div>
                </div>
                <button *ngIf="h.message && h.message.length > 200" class="wa-expand-btn" (click)="toggleWhatsappExpand(h.id)">
                  {{isWhatsappExpanded(h.id) ? '▲ ' + t('activity.card.collapse') : '▼ ' + t('activity.card.expand')}}
                </button>
              </div>

              <div *ngIf="!getWhatsappConvState(conv.phone).replyOpen" style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
                <button *ngIf="isWhatsappWindowOpen(conv.phone)" class="btn btn-g btn-sm" (click)="startWhatsappConvReply(conv.phone)">↩ {{ t('whatsapp.reply.action') }}</button>
                <ng-container *ngIf="!isWhatsappWindowOpen(conv.phone)">
                  <button class="btn btn-g btn-sm" (click)="startWhatsappTemplateTo(conv.phone)"><i class="ei ei-clipboard"></i> {{ t('whatsapp.window.sendTemplate') }}</button>
                  <span class="wa-window-note"><i class="ei ei-clock"></i> {{ t('whatsapp.window.closedShort') }}</span>
                </ng-container>
              </div>

              <div *ngIf="getWhatsappConvState(conv.phone).replyOpen" style="border:1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface));border-radius:8px;padding:12px;background:var(--gray-50);display:flex;flex-direction:column;gap:8px">
                <div style="font-size:12px;color:var(--gray-700)"><strong>↩ {{ t('whatsapp.reply.replyingVia') }}</strong></div>
                <div style="font-size:12px;color:var(--gray-500)">{{ t('whatsapp.to') }} {{formatWhatsappHistoryPhone(conv.phone)}}</div>
                <textarea class="act-input" [ngModel]="getWhatsappConvState(conv.phone).replyMessage"
                          (ngModelChange)="setWhatsappConvReplyMessage(conv.phone, $event)"
                          [disabled]="getWhatsappConvState(conv.phone).replySending" rows="3"
                          [placeholder]="t('whatsapp.reply.placeholder')"
                          [class.fi-err]="!!getWhatsappConvState(conv.phone).replyError && !getWhatsappConvState(conv.phone).replyMessage.trim()"></textarea>
                <div *ngIf="getWhatsappConvState(conv.phone).replyError" class="lead-note lead-note-err"><i class="ei ei-warn"></i> {{getWhatsappConvState(conv.phone).replyError}}</div>
                <div style="display:flex;gap:6px;justify-content:flex-end">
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
      <div *ngIf="midTab==='sms'" style="overflow-y:auto;flex:1;padding:12px;display:flex;flex-direction:column;gap:12px">

        <div *ngIf="smsThreadError" style="font-size:14px;color:oklch(from #854d0e max(l, var(--text-min-l)) c h);background:color-mix(in srgb, #fefce8 var(--tint-mix), var(--surface));border:1px solid #fde68a;border-radius:8px;padding:10px 12px">
          <i class="ei ei-warn"></i> {{smsThreadError}}
        </div>

        <div *ngIf="smsLoading && smsConversations.length===0" style="font-size:12px;color:var(--gray-400);padding:4px 0">{{ 'states.loading' | transloco }}</div>
        <div *ngIf="!smsLoading && !smsThreadError && smsConversations.length===0" class="empty-act">{{ t('sms.noNumbers') }}</div>

        <div *ngFor="let conv of smsConversations" style="border:1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface));border-radius:10px;background:var(--surface);overflow:hidden"
             [style.border-left]="getSmsConvState(conv.number).expanded ? '3px solid #3b82f6' : '3px solid #dbeafe'">
          <div style="display:flex;justify-content:space-between;align-items:center;padding:10px 12px;cursor:pointer"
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

          <div *ngIf="getSmsConvState(conv.number).expanded" style="border-top:1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface));display:flex;flex-direction:column">
            <div [id]="'sms-scroll-partner-' + smsDomId(conv.number)" style="max-height:360px;overflow-y:auto;padding:12px;display:flex;flex-direction:column;gap:8px;background:var(--gray-50)">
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
            <div style="position:sticky;bottom:0;background:var(--surface);border-top:1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface));padding:10px;display:flex;gap:8px;align-items:flex-end">
              <textarea [ngModel]="getSmsConvState(conv.number).replyMessage"
                        (ngModelChange)="setSmsConvReplyMessage(conv.number, $event)"
                        rows="1" style="flex:1;resize:none;border:1px solid var(--gray-300);border-radius:8px;padding:8px 10px;font-size:14px;font-family:inherit"
                        [placeholder]="t('sms.messagePlaceholder')" [disabled]="!canEdit || getSmsConvState(conv.number).sending"
                        [class.fi-err]="!!getSmsConvState(conv.number).error && !getSmsConvState(conv.number).replyMessage.trim()"></textarea>
              <button class="btn btn-p btn-sm" [disabled]="getSmsConvState(conv.number).sending"
                      (click)="sendSmsToConv(conv)">
                @if (getSmsConvState(conv.number).sending) { … } @else { {{ t('sms.send') }} }
              </button>
            </div>
            <div *ngIf="getSmsConvState(conv.number).error" style="color:oklch(from #ef4444 max(l, var(--text-min-l)) c h);font-size:12px;padding:0 10px 8px"><i class="ei ei-warn"></i> {{getSmsConvState(conv.number).error}}</div>
          </div>
        </div>
      </div>

    </div>

    <!-- Right panel: DWH sales / email thread / products / docs -->
    <div class="right-panel shadow-room card-col-right">

      <!-- DWH: dane sprzedazowe -->
      <div *ngIf="partner.dwh_partner_id" class="dwh-box">
        <div class="dwh-box-title" style="justify-content:space-between">
          <div style="display:flex;align-items:center;gap:6px">
            <i class="ei ei-package"></i> {{ t('partnerDetail.sales.title') }}
          </div>
          <select [(ngModel)]="salesPeriod" (ngModelChange)="onSalesPeriodChange()"
                  style="background:rgba(255,255,255,.15);border:1px solid rgba(255,255,255,.25);border-radius:6px;color:white;font-size:10px;padding:2px 4px;cursor:pointer;outline:none;max-width:110px">
            <option value="1m" style="color:var(--gray-700)">{{ t('partnerDetail.sales.periods.currentMonth') }}</option>
            <option value="3m" style="color:var(--gray-700)">{{ t('partnerDetail.sales.periods.last3Months') }}</option>
            <option value="6m" style="color:var(--gray-700)">{{ t('partnerDetail.sales.periods.last6Months') }}</option>
            <option value="12m" style="color:var(--gray-700)">{{ t('partnerDetail.sales.periods.last12Months') }}</option>
            <option value="ytd" style="color:var(--gray-700)">{{ t('partnerDetail.sales.periods.ytd', { year: currentYear }) }}</option>
          </select>
        </div>
        <div *ngIf="salesDataLoading" style="text-align:center;color:rgba(255,255,255,.75);font-size:12px;padding:8px 0">{{ 'states.loading' | transloco }}</div>
        <div *ngIf="!salesDataLoading && !partnerSalesKpi" style="text-align:center;color:rgba(255,255,255,.75);font-size:12px;padding:8px 0">{{ t('partnerDetail.sales.noData') }}</div>
        <div *ngIf="partnerSalesKpi" class="dwh-kpi-grid">
          <div class="dwh-kpi"><div class="dwh-kpi-val">{{(partnerSalesKpi.gross_turnover_pln||0)|number:'1.0-0'}}</div><div class="dwh-kpi-lbl">{{ t('partnerDetail.sales.kpi.grossTurnover') }}</div></div>
          <div class="dwh-kpi"><div class="dwh-kpi-val">{{(partnerSalesKpi.net_turnover_pln||0)|number:'1.0-0'}}</div><div class="dwh-kpi-lbl">{{ t('partnerDetail.sales.kpi.netTurnover') }}</div></div>
          <div class="dwh-kpi"><div class="dwh-kpi-val">{{(partnerSalesKpi.transactions_count||0)|number:'1.0-0'}}</div><div class="dwh-kpi-lbl">{{ t('partnerDetail.sales.kpi.transactions') }}</div></div>
          <div class="dwh-kpi"><div class="dwh-kpi-val">{{(partnerSalesKpi.pax_count||0)|number:'1.0-0'}}</div><div class="dwh-kpi-lbl">{{ t('partnerDetail.sales.kpi.products') }}</div></div>
          <div class="dwh-kpi dwh-kpi-wide"><div class="dwh-kpi-val">{{(partnerSalesKpi.revenue_pln||0)|number:'1.0-0'}}</div><div class="dwh-kpi-lbl">{{ t('partnerDetail.sales.kpi.netRevenue') }}</div></div>
        </div>
      </div>

      <!-- Churn risk widget -->
      <div *ngIf="partner.dwh_partner_id" class="churn-widget">
        <div class="churn-widget-title">
          <i class="ei ei-trending-up"></i> {{ t('partnerDetail.churn.title') }}
        </div>
        <div *ngIf="churnLoading" class="churn-widget-loading">{{ 'states.loading' | transloco }}</div>
        <div *ngIf="!churnLoading && !churnData" class="churn-widget-ok">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" width="13" height="13"><polyline points="20,6 9,17 4,12"/></svg>
          {{ t('partnerDetail.churn.noRisk') }}
        </div>
        <div *ngIf="!churnLoading && churnData" class="churn-widget-body">
          <div style="display:flex;align-items:center;justify-content:space-between">
            <span class="churn-badge-inline risk-badge-{{churnData.risk_level}}">{{churnRiskLabel(churnData.risk_level)}}</span>
            <span class="churn-widget-score">{{ t('partnerDetail.churn.score', { score: churnData.total_score }) }}</span>
          </div>
          <div class="churn-widget-rows">
            <div *ngIf="churnData.days_since_order !== null" class="churn-widget-row">
              <span class="cwrow-lbl">{{ t('partnerDetail.churn.daysSinceOrder') }}</span>
              <span class="cwrow-val">{{churnData.days_since_order}}</span>
            </div>
            <div *ngIf="churnData.sales_drop_pct > 0" class="churn-widget-row">
              <span class="cwrow-lbl">{{ t('partnerDetail.churn.salesDrop') }}</span>
              <span class="cwrow-val cwrow-drop">−{{churnData.sales_drop_pct}}%</span>
            </div>
          </div>
        </div>
      </div>

      <!-- Podzial produktowy -->
      <div *ngIf="partnerSalesProducts.length" class="prod-box">
        <div class="prod-box-title">{{ t('partnerDetail.sales.productBreakdown') }}</div>
        <div *ngFor="let prod of partnerSalesProducts" class="prod-row">
          <span class="prod-name" [title]="prod.product_type">{{prod.product_type}}</span>
          <div class="prod-bar-wrap"><div class="prod-bar" [style.width.%]="((prod.gross_turnover_pln||0)/salesProductsMax)*100"></div></div>
          <span class="prod-val">{{(prod.gross_turnover_pln||0)|number:'1.0-0'}}</span>
        </div>
      </div>

      <!-- Historia zmian mini-widget -->
      <div class="side-box">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px">
          <div class="side-box-title" style="margin-bottom:0"><i class="ei ei-clock"></i> {{ t('history.title') }}</div>
          <button *ngIf="history.length" class="btn btn-g btn-sm" (click)="showHistoryModal=true">{{ t('history.showAll') }}</button>
        </div>
        <div *ngIf="historyLoading" style="text-align:center;color:var(--gray-400);font-size:12px;padding:6px">{{ 'states.loading' | transloco }}</div>
        <div *ngIf="!historyLoading && history.length===0 && historyLoaded" style="font-size:12px;color:var(--gray-400);text-align:center;padding:6px">{{ t('history.empty') }}</div>
        <div *ngFor="let h of history.slice(0,10)" class="hist-item">
          <div style="flex:1;min-width:0">
            <div style="font-size:12px;font-weight:600;color:var(--gray-800)">{{histLabel(h)}}</div>
            <div style="font-size:12px;color:var(--gray-400);margin-top:1px">
              <span *ngIf="h.user_name">{{h.user_name}}</span>
              <span *ngIf="!h.user_name && h.user_email">{{h.user_email}}</span>
              <span *ngIf="!h.user_name && !h.user_email">{{ t('history.systemUser') }}</span>
              · {{h.created_at | date:'d MMM, HH:mm'}}
            </div>
          </div>
        </div>
      </div>

      <!-- Powiazane dokumenty -->
      <div class="side-box">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px">
          <div class="side-box-title" style="margin-bottom:0"><i class="ei ei-paperclip"></i> {{ t('documents.titleWithCount', { count: linkedDocs.length }) }}</div>
          <button class="btn btn-g btn-sm" *ngIf="canEdit" (click)="showDocPicker=true">+ {{ t('documents.add') }}</button>
        </div>
        <div *ngIf="linkedDocs.length===0 && partner.crm_uuid"
             style="display:flex;align-items:center;gap:6px;background:color-mix(in srgb, #E6F4EA var(--tint-mix), var(--surface));border:1px solid #a7d7b5;border-radius:8px;padding:8px 10px;margin-bottom:6px;font-size:12px;color:oklch(from #166534 max(l, var(--text-min-l)) c h)">
          <span style="font-size:14px;color:var(--orange-text)"><i class="ei ei-warn"></i></span>
          <span><strong>{{ t('partnerDetail.documents.noContractTitle') }}</strong> {{ t('partnerDetail.documents.noContractHint') }}</span>
        </div>
        <div *ngIf="linkedDocs.length===0" style="font-size:12px;color:var(--gray-400);text-align:center;padding:8px 0">{{ t('partnerDetail.documents.empty') }}</div>
        <div *ngFor="let d of linkedDocs"
             style="display:flex;align-items:center;gap:8px;padding:4px 0;border-bottom:1px solid var(--gray-100);cursor:pointer"
             (click)="openDocument(d)">
          <span style="font-size:14px"><i class="ei ei-file"></i></span>
          <div style="flex:1;min-width:0">
            <div style="font-size:12px;font-weight:600;color:var(--gray-700);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{{d.document_title || d.doc_number || t('partnerDetail.documents.fallbackTitle', { id: d.document_id })}}</div>
            <div style="font-size:10px;color:var(--gray-400)"><span *ngIf="d.doc_number">#{{d.doc_number}} · </span><span *ngIf="d.doc_type">{{d.doc_type}}</span></div>
          </div>
          <button class="act-ctrl-btn del" (click)="$event.stopPropagation(); unlinkDoc(d)" [attr.aria-label]="'actions.remove' | transloco">✕</button>
        </div>
      </div>

      <!-- Zgody marketingowe -->
      <div class="side-box">
        <div class="side-box-title" style="margin-bottom:12px"><i class="ei ei-check-circle"></i> {{ t('consents.title') }}</div>
        <!-- Per-person consents: e-mail campaigns use only these -->
        <wt-person-consents kind="partners" [entityId]="partner.crm_uuid || partner.id" [canEdit]="canEdit"
                            [reloadKey]="(partner.email || '') + (partner.extra_contacts | json)"></wt-person-consents>
        <div style="font-size:12px;font-weight:600;color:var(--gray-500);margin:14px 0 8px;padding-top:10px;border-top:1px solid var(--gray-100)">{{ t('personConsents.companyTitle') }}</div>
        <div style="font-size:12px;color:var(--gray-400);line-height:1.5;margin:-4px 0 8px">{{ t('personConsents.companyHint') }}</div>
        <div *ngIf="consentLoading" style="text-align:center;color:var(--gray-400);font-size:12px;padding:8px 0">{{ 'states.loading' | transloco }}</div>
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
                    (click)="canEdit && setConsentDraft(ct.consent_key, v.val)"
                    [style.background]="consentDraft[ct.consent_key]===v.val ? v.bg : 'var(--gray-50)'"
                    [style.color]="consentDraft[ct.consent_key]===v.val ? 'white' : 'var(--gray-500)'"
                    [style.border]="'1px solid '+(consentDraft[ct.consent_key]===v.val ? v.bg : 'color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface))')"
                    [style.cursor]="canEdit ? 'pointer' : 'default'"
                    style="flex:1;font-size:10px;font-weight:600;padding:6px 2px;border-radius:8px;transition:all .12s;text-align:center;line-height:1.3;font-family:inherit">
              {{ t(v.labelKey) }}
            </button>
          </div>
        </div>
        <button *ngIf="canEdit && consents.length" class="btn btn-sm" (click)="saveConsents()"
                [class.btn-p]="consentsDirty" [class.btn-g]="!consentsDirty"
                [disabled]="savingConsents || !consentsDirty"
                [title]="consentsDirty ? '' : ('form.noChanges' | transloco)"
                style="width:100%;margin-top:4px">
          @if (savingConsents) { {{ t('consents.saving') }} } @else { @if (consentsDirty) { <i class="ei ei-save"></i> {{ t('consents.save') }} } @else { ✓ {{ t('consents.saved') }} } }
        </button>
      </div>

    </div>
  </div>

  <!-- Historia zmian — modal -->
  <div *ngIf="showHistoryModal" style="position:fixed;inset:0;background:rgba(0,0,0,.35);z-index:500;display:flex;align-items:center;justify-content:center;padding:20px" (click)="showHistoryModal=false">
    <div style="background:var(--surface);border-radius:14px;width:min(560px,100%);max-height:85vh;display:flex;flex-direction:column;overflow:hidden;box-shadow:var(--shadow-lg)" (click)="$event.stopPropagation()">
      <div style="padding:16px 20px;border-bottom:1px solid var(--gray-100);display:flex;align-items:center;gap:10px;position:sticky;top:0;background:var(--surface);z-index:1">
        <span style="font-size:14px;font-weight:700;color:var(--gray-800)"><i class="ei ei-clock"></i> {{ t('history.title') }}</span>
        <input type="search" [(ngModel)]="historySearch" [placeholder]="t('partnerDetail.history.searchPlaceholder')">
        <button (click)="showHistoryModal=false" style="background:none;border:none;font-size:18px;color:var(--gray-400);cursor:pointer" [attr.aria-label]="'actions.close' | transloco">✕</button>
      </div>
      <div style="overflow-y:auto;padding:12px 20px;display:flex;flex-direction:column;gap:0">
        <div *ngFor="let h of filteredHistory" class="hist-item">
          <div style="flex:1;min-width:0">
            <div style="font-size:12px;font-weight:600;color:var(--gray-800)">{{histLabel(h)}}</div>
            <div style="font-size:12px;color:var(--gray-400);margin-top:1px">
              <span *ngIf="h.user_name">{{h.user_name}}</span>
              <span *ngIf="!h.user_name && h.user_email">{{h.user_email}}</span>
              <span *ngIf="!h.user_name && !h.user_email">{{ t('history.systemUser') }}</span>
              · {{h.created_at | date:'d MMM y, HH:mm'}}
            </div>
          </div>
        </div>
        <div *ngIf="filteredHistory.length===0" style="text-align:center;color:var(--gray-400);font-size:14px;padding:24px">{{ t('history.noResults') }}</div>
      </div>
    </div>
  </div>

  <!-- Edit modal -->
  <!-- Document Picker Modal -->
  <div class="modal-overlay" *ngIf="showDocPicker" (click)="showDocPicker = false">
    <div class="modal-wide" (click)="$event.stopPropagation()" style="width:min(640px,100%);background:var(--surface);border-radius:14px">
      <div class="modal-header">
        <h3><i class="ei ei-paperclip"></i> {{ t('documents.picker.title') }}</h3>
        <button class="close-btn" (click)="showDocPicker = false" [attr.aria-label]="'actions.close' | transloco">✕</button>
      </div>
      <div class="modal-body" style="gap:10px">
        <div style="font-size:12px;color:var(--gray-500)">{{ t('partnerDetail.documents.pickerHint') }}</div>
        <input class="act-input" style="font-size:14px;padding:8px 12px"
               [(ngModel)]="docSearch"
               (ngModelChange)="onDocSearch()"
               [placeholder]="t('documents.picker.searchPlaceholder')">
        <div *ngIf="docSearching" style="text-align:center;color:var(--gray-400);font-size:12px;padding:12px">{{ t('documents.picker.searching') }}</div>
        <div *ngIf="!docSearching && docResults.length === 0 && docSearch.length > 1"
             style="text-align:center;color:var(--gray-400);font-size:12px;padding:12px">{{ t('documents.picker.noResults') }}</div>
        <div style="max-height:280px;overflow-y:auto;display:flex;flex-direction:column;gap:4px">
          <div *ngFor="let doc of docResults"
               style="display:flex;align-items:center;gap:10px;padding:8px 10px;border:1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface));border-radius:8px;transition:background .1s"
               [style.cursor]="doc._access==='read' ? 'default' : 'pointer'"
               [style.opacity]="doc._access==='read' ? '0.55' : '1'"
               [title]="doc._access==='read' ? t('documents.picker.readOnlyTooltip') : ''"
               [style.background]="isLinked(doc.id) ? 'color-mix(in srgb, #f0fdf4 var(--tint-mix), var(--surface))' : 'var(--surface)'"
               (click)="toggleLinkDoc(doc)">
            <span style="font-size:16px"><i class="ei ei-file"></i></span>
            <div style="flex:1;min-width:0">
              <div style="font-size:12px;font-weight:600;color:var(--gray-700);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{{doc.name}}</div>
              <div style="font-size:10px;color:var(--gray-400)">
                <span *ngIf="doc.doc_number">#{{doc.doc_number}} · </span>
                <span>{{doc.doc_type}}</span>
              </div>
            </div>
            <span *ngIf="doc._access==='read'" style="font-size:12px;color:var(--gray-400)"><i class="ei ei-lock"></i> {{ t('documents.picker.readOnly') }}</span>
            <span *ngIf="doc._access!=='read' && isLinked(doc.id)" style="font-size:12px;font-weight:700;color:oklch(from #16a34a max(l, var(--text-min-l)) c h)">✓ {{ t('documents.picker.added') }}</span>
            <span *ngIf="doc._access!=='read' && !isLinked(doc.id)" style="font-size:12px;color:var(--gray-400)">{{ t('documents.add') }}</span>
          </div>
        </div>
        <div *ngIf="linkDocError" style="background:var(--gray-50);border:1px solid color-mix(in srgb, #fecaca var(--tint-mix), var(--surface));border-radius:6px;padding:8px 12px;font-size:12px;color:oklch(from #dc2626 max(l, var(--text-min-l)) c h)">
          <i class="ei ei-warn"></i> {{linkDocError}}
        </div>
      </div>
      <div class="modal-footer">
        <button class="btn btn-g" (click)="showDocPicker = false">{{ 'actions.close' | transloco }}</button>
      </div>
    </div>
  </div>

  <div class="modal-overlay" *ngIf="showEdit" (click)="showEdit = false">
    <div class="modal modal-wide" (click)="$event.stopPropagation()">
      <div class="modal-header">
        <h3>{{ t('partnerDetail.edit.title') }}</h3>
        <button class="close-btn" (click)="showEdit = false" [attr.aria-label]="'actions.close' | transloco">✕</button>
      </div>
      <div class="modal-body">

        <div class="edit-section">
          <div class="edit-section-title">{{ t('partnerDetail.edit.sections.basic') }}</div>
          <div class="edit-row">
            <label>{{ t('partnerDetail.fields.companyName') }} <span class="req">*</span><input [(ngModel)]="editForm.company" [placeholder]="t('partnerDetail.fields.companyName')" required></label>
            <label>{{ t('partnerDetail.fields.status') }}
              <select [(ngModel)]="editForm.status">
                <option *ngFor="let s of dictStatuses" [value]="s"
                        [disabled]="s==='active' && hasOpenTasks && partner?.status==='onboarding'">
                  {{statusLabelStr(s)}}
                </option>
              </select>
              <div *ngIf="hasOpenTasks && partner?.status === 'onboarding'" class="validation-msg" style="color:oklch(from #f59e0b max(l, var(--text-min-l)) c h);margin-top:4px">
                <i class="ei ei-warn"></i> {{ t('partnerDetail.edit.openTasksWarning', { count: openTasksCount }) }}
              </div>
            </label>
          </div>
          <div class="edit-row">
            <label>
              {{ t('partnerDetail.fields.crmtreePartnerId') }}
              <input [(ngModel)]="editForm.dwh_partner_id" type="number" [placeholder]="t('partnerDetail.edit.placeholders.partnerId')"
                     [disabled]="!isManager">
              <span style="font-size:10px;color:oklch(from #7c3aed max(l, var(--text-min-l)) c h);margin-top:2px;display:block">
                {{ t('partnerDetail.edit.partnerIdHint') }}<span *ngIf="!isManager"> · {{ t('partnerDetail.edit.managersOnly') }}</span>
              </span>
            </label>
            <!-- NIP: edytowalny tylko dla partnerów bez DWH -->
            <label *ngIf="!partner?.dwh_partner_id">
              {{ t('partnerDetail.fields.nip') }} <span class="req">*</span>
              <input [(ngModel)]="editForm.nip" placeholder="PL1234567890" maxlength="14"
                     (ngModelChange)="validatePartnerNip()"
                     [style.border-color]="partnerNipEditError ? '#ef4444' : ''">
              <span *ngIf="partnerNipEditError" style="font-size:12px;color:oklch(from #ef4444 max(l, var(--text-min-l)) c h);margin-top:2px;display:block">{{ partnerNipEditError }}</span>
            </label>
            <label *ngIf="partner?.dwh_partner_id">
              {{ t('partnerDetail.fields.nip') }} <span class="dwh-badge">DWH</span>
              <input [value]="partner?.dwh_nip || partner?.nip || ''" readonly
                     style="background:var(--gray-50);color:var(--gray-400);cursor:not-allowed">
              <span style="font-size:10px;color:oklch(from #7c3aed max(l, var(--text-min-l)) c h);margin-top:2px;display:block">{{ t('partnerDetail.edit.syncedWithDwh') }}</span>
            </label>
          </div>
        </div>

        <!-- Partner Admin -->
        <div class="edit-section">
          <div class="edit-section-title"><i class="ei ei-user"></i> {{ t('partnerDetail.sections.partnerAdmin') }}</div>
          <div class="edit-row">
            <!-- admin_first_name -->
            <ng-container *ngIf="!isDwhFieldReadOnly('admin_first_name')">
              <label>{{ t('partnerDetail.fields.adminFirstName') }}
                <input [(ngModel)]="editForm.admin_first_name" [placeholder]="t('partnerDetail.edit.placeholders.adminFirstName')">
              </label>
            </ng-container>
            <div *ngIf="isDwhFieldReadOnly('admin_first_name')" class="dwh-readonly-field">
              <label>{{ t('partnerDetail.fields.adminFirstName') }} <span class="dwh-badge">DWH</span></label>
              <span class="dwh-readonly-value">{{partner?.admin_first_name || '—'}}</span>
            </div>
            <!-- admin_last_name -->
            <ng-container *ngIf="!isDwhFieldReadOnly('admin_last_name')">
              <label>{{ t('partnerDetail.fields.adminLastName') }}
                <input [(ngModel)]="editForm.admin_last_name" [placeholder]="t('partnerDetail.edit.placeholders.adminLastName')">
              </label>
            </ng-container>
            <div *ngIf="isDwhFieldReadOnly('admin_last_name')" class="dwh-readonly-field">
              <label>{{ t('partnerDetail.fields.adminLastName') }} <span class="dwh-badge">DWH</span></label>
              <span class="dwh-readonly-value">{{partner?.admin_last_name || '—'}}</span>
            </div>
          </div>
          <div class="edit-row">
            <!-- admin_email -->
            <ng-container *ngIf="!isDwhFieldReadOnly('admin_email')">
              <label class="full">{{ t('partnerDetail.fields.adminEmail') }}
                <input [(ngModel)]="editForm.admin_email" type="email" [placeholder]="t('partnerDetail.edit.placeholders.adminEmail')">
              </label>
            </ng-container>
            <div *ngIf="isDwhFieldReadOnly('admin_email')" class="dwh-readonly-field full">
              <label>{{ t('partnerDetail.fields.adminEmail') }} <span class="dwh-badge">DWH</span></label>
              <span class="dwh-readonly-value">{{partner?.admin_email || '—'}}</span>
            </div>
          </div>
          <div *ngIf="isDwhFieldReadOnly('admin_first_name') || isDwhFieldReadOnly('admin_last_name') || isDwhFieldReadOnly('admin_email')"
               style="font-size:12px;color:oklch(from #7c3aed max(l, var(--text-min-l)) c h);margin-top:4px">
            <i class="ei ei-lock"></i> {{ t('partnerDetail.edit.dwhLockedHint') }}
          </div>
        </div>

        <div class="edit-section">
          <div class="edit-section-title">{{ t('partnerDetail.sections.contractContact') }} <span class="req">*</span></div>
          <div class="edit-row">
            <label>{{ t('partnerDetail.fields.fullName') }} <span class="req">*</span>
              <input [(ngModel)]="editForm.contact_name" [placeholder]="t('partnerDetail.edit.placeholders.fullName')"
                     [class.input-warn]="submitAttempted && !editForm.contact_name">
            </label>
            <label>{{ t('partnerDetail.fields.contactTitle') }} <span class="req">*</span>
              <input [(ngModel)]="editForm.contact_title" placeholder="CEO"
                     [class.input-warn]="submitAttempted && !editForm.contact_title">
            </label>
          </div>
          <div class="edit-row">
            <label>{{ t('partnerDetail.fields.email') }} <span class="req">*</span>
              <input [(ngModel)]="editForm.email" type="email" [placeholder]="t('partnerDetail.edit.placeholders.email')"
                     [class.input-warn]="submitAttempted && !editForm.email">
            </label>
            <label>{{ t('partnerDetail.fields.phone') }} <span class="req">*</span>
              <wt-phone-input [(ngModel)]="editForm.phone" [invalid]="submitAttempted && !editForm.phone" />
            </label>
          </div>
          <div class="validation-msg" *ngIf="submitAttempted && (!editForm.contact_name || !editForm.contact_title || !editForm.email || !editForm.phone)" style="color:oklch(from #f59e0b max(l, var(--text-min-l)) c h)">
            <i class="ei ei-warn"></i> {{ t('partnerDetail.edit.contractContactIncomplete') }}
          </div>
        </div>

        <div class="edit-section">
          <div class="edit-section-title" style="display:flex;align-items:center;justify-content:space-between">
            <span>{{ t('partnerDetail.sections.extraContacts') }}</span>
            <button type="button" style="background:none;border:1px solid var(--orange-muted);border-radius:6px;padding:4px 10px;font-size:12px;cursor:pointer;color: var(--orange-text)" (click)="addExtraContact()">+ {{ t('partnerDetail.edit.addContact') }}</button>
          </div>
          <div *ngFor="let ec of extraContacts; let i = index" style="border:1px solid var(--gray-200);border-radius:8px;padding:10px 12px;margin-bottom:8px;position:relative">
            <button type="button" style="position:absolute;top:6px;right:8px;background:none;border:none;color:var(--gray-400);font-size:14px;cursor:pointer;line-height:1" (click)="removeExtraContact(i)" [title]="t('partnerDetail.edit.removeContact')" [attr.aria-label]="'actions.remove' | transloco">✕</button>
            <div class="edit-row">
              <label>{{ t('partnerDetail.fields.fullName') }}<input [(ngModel)]="ec.contact_name" [placeholder]="t('partnerDetail.edit.placeholders.fullName')"></label>
              <label>{{ t('partnerDetail.fields.contactTitle') }}<input [(ngModel)]="ec.contact_title" placeholder="CEO"></label>
            </div>
            <div class="edit-row">
              <label>{{ t('partnerDetail.fields.email') }}<input [(ngModel)]="ec.email" type="email" [placeholder]="t('partnerDetail.edit.placeholders.email')"></label>
              <label>{{ t('partnerDetail.fields.phone') }}<wt-phone-input [(ngModel)]="ec.phone" /></label>
            </div>
          </div>
          <div *ngIf="extraContacts.length === 0" style="font-size:12px;color:var(--gray-400);text-align:center;padding:12px">{{ t('partnerDetail.edit.noExtraContacts') }}</div>
        </div>

        <div class="edit-section">
          <div class="edit-section-title">{{ t('partnerDetail.sections.billingContact') }} <span class="req">*</span></div>
          <div class="edit-row">
            <label>{{ t('partnerDetail.fields.fullName') }} <span class="req">*</span>
              <input [(ngModel)]="editForm.billing_contact_name" [placeholder]="t('partnerDetail.edit.placeholders.billingFullName')"
                     [class.input-warn]="submitAttempted && !editForm.billing_contact_name">
            </label>
            <label>{{ t('partnerDetail.fields.contactTitle') }} <span class="req">*</span>
              <input [(ngModel)]="editForm.billing_contact_title" [placeholder]="t('partnerDetail.edit.placeholders.billingContactTitle')"
                     [class.input-warn]="submitAttempted && !editForm.billing_contact_title">
            </label>
          </div>
          <div class="edit-row">
            <label>{{ t('partnerDetail.fields.email') }} <span class="req">*</span>
              <input [(ngModel)]="editForm.billing_email" type="email" [placeholder]="t('partnerDetail.edit.placeholders.billingContactEmail')"
                     [class.input-warn]="submitAttempted && !editForm.billing_email">
            </label>
            <label>{{ t('partnerDetail.fields.phone') }} <span class="req">*</span>
              <wt-phone-input [(ngModel)]="editForm.billing_phone" [invalid]="submitAttempted && !editForm.billing_phone" />
            </label>
          </div>
          <div class="validation-msg" *ngIf="submitAttempted && (!editForm.billing_contact_name || !editForm.billing_contact_title || !editForm.billing_email || !editForm.billing_phone)" style="color:oklch(from #f59e0b max(l, var(--text-min-l)) c h)">
            <i class="ei ei-warn"></i> {{ t('partnerDetail.edit.billingContactIncomplete') }}
          </div>
        </div>

        <!-- Billing Address -->
        <div class="edit-section">
          <div class="edit-section-title"><i class="ei ei-map-pin"></i> {{ t('partnerDetail.sections.billingAddress') }}</div>
          <div class="edit-row">
            <!-- billing_address -->
            <ng-container *ngIf="!isDwhFieldReadOnly('billing_address')">
              <label class="full">{{ t('partnerDetail.fields.address') }}
                <input [(ngModel)]="editForm.billing_address" [placeholder]="t('partnerDetail.edit.placeholders.address')">
              </label>
            </ng-container>
            <div *ngIf="isDwhFieldReadOnly('billing_address')" class="dwh-readonly-field full">
              <label>{{ t('partnerDetail.fields.address') }} <span class="dwh-badge">DWH</span></label>
              <span class="dwh-readonly-value">{{partner?.billing_address || '—'}}</span>
            </div>
          </div>
          <div class="edit-row">
            <!-- billing_zip -->
            <ng-container *ngIf="!isDwhFieldReadOnly('billing_zip')">
              <label>{{ t('partnerDetail.fields.zip') }}
                <input [(ngModel)]="editForm.billing_zip" placeholder="00-000">
              </label>
            </ng-container>
            <div *ngIf="isDwhFieldReadOnly('billing_zip')" class="dwh-readonly-field">
              <label>{{ t('partnerDetail.fields.zip') }} <span class="dwh-badge">DWH</span></label>
              <span class="dwh-readonly-value">{{partner?.billing_zip || '—'}}</span>
            </div>
            <!-- billing_city -->
            <ng-container *ngIf="!isDwhFieldReadOnly('billing_city')">
              <label>{{ t('partnerDetail.fields.city') }}
                <input [(ngModel)]="editForm.billing_city" [placeholder]="t('partnerDetail.edit.placeholders.city')">
              </label>
            </ng-container>
            <div *ngIf="isDwhFieldReadOnly('billing_city')" class="dwh-readonly-field">
              <label>{{ t('partnerDetail.fields.city') }} <span class="dwh-badge">DWH</span></label>
              <span class="dwh-readonly-value">{{partner?.billing_city || '—'}}</span>
            </div>
          </div>
          <div class="edit-row">
            <!-- billing_country -->
            <ng-container *ngIf="!isDwhFieldReadOnly('billing_country')">
              <label>{{ t('partnerDetail.fields.billingCountry') }}
                <input [(ngModel)]="editForm.billing_country" [placeholder]="t('partnerDetail.edit.placeholders.billingCountry')">
              </label>
            </ng-container>
            <div *ngIf="isDwhFieldReadOnly('billing_country')" class="dwh-readonly-field">
              <label>{{ t('partnerDetail.fields.billingCountry') }} <span class="dwh-badge">DWH</span></label>
              <span class="dwh-readonly-value">{{partner?.billing_country || '—'}}</span>
            </div>
            <!-- billing_email_address -->
            <ng-container *ngIf="!isDwhFieldReadOnly('billing_email_address')">
              <label>{{ t('partnerDetail.fields.billingEmail') }}
                <input [(ngModel)]="editForm.billing_email_address" type="email" [placeholder]="t('partnerDetail.edit.placeholders.billingEmail')">
              </label>
            </ng-container>
            <div *ngIf="isDwhFieldReadOnly('billing_email_address')" class="dwh-readonly-field">
              <label>{{ t('partnerDetail.fields.billingEmail') }} <span class="dwh-badge">DWH</span></label>
              <span class="dwh-readonly-value">{{partner?.billing_email_address || '—'}}</span>
            </div>
          </div>
          <div *ngIf="isDwhFieldReadOnly('billing_address') || isDwhFieldReadOnly('billing_zip') || isDwhFieldReadOnly('billing_city') || isDwhFieldReadOnly('billing_country') || isDwhFieldReadOnly('billing_email_address')"
               style="font-size:12px;color:oklch(from #7c3aed max(l, var(--text-min-l)) c h);margin-top:4px">
            <i class="ei ei-lock"></i> {{ t('partnerDetail.edit.dwhLockedHint') }}
          </div>
        </div>

        <div class="edit-section">
          <div class="edit-section-title">{{ t('partnerDetail.fields.creditLimit') }}</div>
          <div class="edit-row">
            <label>{{ t('partnerDetail.fields.value') }}
              <input [(ngModel)]="editForm.credit_limit_value" type="number" min="0" [placeholder]="t('partnerDetail.edit.placeholders.creditLimit')">
            </label>
            <label>{{ t('partnerDetail.fields.currency') }}
              <select [(ngModel)]="editForm.credit_limit_currency">
                <option *ngFor="let c of dictCurrencies" [value]="c">{{c}}</option>
              </select>
            </label>
          </div>
        </div>

        <div class="edit-section">
          <div class="edit-section-title">{{ t('partnerDetail.fields.depositAmount') }}</div>
          <div class="edit-row">
            <label>{{ t('partnerDetail.fields.value') }}
              <input [(ngModel)]="editForm.deposit_value" type="number" min="0" [placeholder]="t('partnerDetail.edit.placeholders.deposit')">
            </label>
            <label>{{ t('partnerDetail.fields.currency') }}
              <select [(ngModel)]="editForm.deposit_currency">
                <option *ngFor="let c of dictCurrencies" [value]="c">{{c}}</option>
              </select>
            </label>
          </div>
          <div class="edit-row">
            <label>{{ t('partnerDetail.fields.depositDateIn') }}<input [(ngModel)]="editForm.deposit_date_in" type="date"></label>
            <label>{{ t('partnerDetail.fields.depositDateOut') }}<input [(ngModel)]="editForm.deposit_date_out" type="date"></label>
          </div>
        </div>

        <div class="edit-section">
          <div class="edit-section-title">{{ t('partnerDetail.fields.commission') }}</div>
          <div class="edit-row">
            <label>{{ t('partnerDetail.fields.value') }}
              <input [(ngModel)]="editForm.commission_value" type="number" min="0" step="0.0001" [placeholder]="t('partnerDetail.edit.placeholders.commission')">
            </label>
            <label>{{ t('partnerDetail.fields.commissionBasis') }}
              <select [(ngModel)]="editForm.commission_basis">
                <option value="">{{ t('partnerDetail.edit.none') }}</option>
                <option *ngFor="let b of dictCommBasis" [value]="b">{{commissionBasisLabel(b)}}</option>
              </select>
            </label>
          </div>
        </div>

        <div class="edit-section">
          <div class="edit-section-title">{{ t('partnerDetail.edit.sections.managerAndGroup') }}</div>
          <div class="edit-row">
            <label>{{ t('partnerDetail.fields.managerSalesperson') }}
              <select [(ngModel)]="editForm.manager_id">
                <option value="">{{ t('partnerDetail.edit.unassigned') }}</option>
                <option *ngFor="let u of crmUsers" [value]="u.id">{{u.display_name}}</option>
              </select>
            </label>
            <label>{{ t('partnerDetail.fields.partnerGroup') }}
              <select [(ngModel)]="editForm.group_id">
                <option value="">{{ t('partnerDetail.edit.noGroup') }}</option>
                <option *ngFor="let g of partnerGroups" [value]="g.id">{{g.name}}</option>
              </select>
            </label>
          </div>
        </div>

        <div class="edit-section">
          <div class="edit-section-title"><i class="ei ei-search"></i> {{ t('partnerDetail.edit.sections.salesAndSource') }}</div>
          <div class="edit-row">
            <label>{{ t('partnerDetail.fields.source') }}
              <input [(ngModel)]="editForm.source" [placeholder]="t('partnerDetail.edit.placeholders.source')">
            </label>
            <label>{{ t('partnerDetail.fields.firstContact') }}
              <input [(ngModel)]="editForm.first_contact_date" type="date">
            </label>
          </div>
          <div class="edit-row">
            <label class="full">{{ t('partnerDetail.fields.website') }}
              <input [(ngModel)]="editForm.website" type="url" [placeholder]="t('partnerDetail.edit.placeholders.website')">
            </label>
          </div>
        </div>

        <div class="edit-section">
          <div class="edit-section-title">{{ t('partnerDetail.edit.sections.contractAndFinance') }}</div>
          <div class="edit-row">
            <label>{{ t('partnerDetail.fields.contractSigned') }}<input [(ngModel)]="editForm.contract_signed" type="date"></label>
            <label>{{ t('partnerDetail.fields.contractExpires') }}<input [(ngModel)]="editForm.contract_expires" type="date"></label>
          </div>
          <div class="edit-row">
            <label>{{ t('partnerDetail.fields.annualTurnover') }}
              <div style="display:flex;gap:6px">
                <input [(ngModel)]="editForm.contract_value" type="number" min="0" placeholder="0" style="flex:1">
                <select [(ngModel)]="editForm.annual_turnover_currency" style="width:80px">
                  <option value="PLN">PLN</option>
                  <option value="EUR">EUR</option>
                  <option value="USD">USD</option>
                  <option value="GBP">GBP</option>
                  <option value="CHF">CHF</option>
                </select>
              </div>
            </label>
            <label>{{ t('partnerDetail.fields.activeUsers') }}<input [(ngModel)]="editForm.active_users" type="number" min="0" placeholder="0"></label>
          </div>
        </div>

        <!-- Dane dodatkowe — % Online + DWH-fillable: subdomain, language, partner_currency, country -->
        <div class="edit-section">
          <div class="edit-section-title"><i class="ei ei-settings"></i> {{ t('partnerDetail.sections.additionalData') }}</div>
          <div class="edit-row">
            <label>{{ t('partnerDetail.fields.onlinePct') }}
              <select [(ngModel)]="editForm.online_pct">
                <option value="">{{ t('partnerDetail.edit.none') }}</option>
                <option value="0">0%</option>
                <option value="10">10%</option>
                <option value="20">20%</option>
                <option value="30">30%</option>
                <option value="40">40%</option>
                <option value="50">50%</option>
                <option value="60">60%</option>
                <option value="70">70%</option>
                <option value="80">80%</option>
                <option value="90">90%</option>
                <option value="100">100%</option>
              </select>
            </label>
          </div>
          <!-- Subdomena -->
          <div class="edit-row">
            <ng-container *ngIf="!isDwhFieldReadOnly('subdomain')">
              <label class="full">{{ t('partnerDetail.fields.subdomain') }}
                <input [(ngModel)]="editForm.subdomain" [placeholder]="t('partnerDetail.edit.placeholders.subdomain')">
                <span style="font-size:10px;color:var(--gray-400);margin-top:2px;display:block">{{ t('partnerDetail.edit.subdomainHint') }}</span>
              </label>
            </ng-container>
            <div *ngIf="isDwhFieldReadOnly('subdomain')" class="dwh-readonly-field full">
              <label>{{ t('partnerDetail.fields.subdomain') }} <span class="dwh-badge">DWH</span></label>
              <span class="dwh-readonly-value" style="font-family:monospace">{{partner?.subdomain || '—'}}</span>
            </div>
          </div>
          <!-- Język + Waluta -->
          <div class="edit-row">
            <ng-container *ngIf="!isDwhFieldReadOnly('language')">
              <label>{{ t('partnerDetail.fields.language') }}
                <input [(ngModel)]="editForm.language" [placeholder]="t('partnerDetail.edit.placeholders.language')">
              </label>
            </ng-container>
            <div *ngIf="isDwhFieldReadOnly('language')" class="dwh-readonly-field">
              <label>{{ t('partnerDetail.fields.language') }} <span class="dwh-badge">DWH</span></label>
              <span class="dwh-readonly-value">{{(partner?.language | tenantLabel:'languages') || '—'}}</span>
            </div>
            <ng-container *ngIf="!isDwhFieldReadOnly('partner_currency')">
              <label>{{ t('partnerDetail.fields.partnerCurrency') }}
                <select [(ngModel)]="editForm.partner_currency">
                  <option value="">{{ t('partnerDetail.edit.none') }}</option>
                  <option *ngFor="let c of dictCurrencies" [value]="c">{{c}}</option>
                </select>
              </label>
            </ng-container>
            <div *ngIf="isDwhFieldReadOnly('partner_currency')" class="dwh-readonly-field">
              <label>{{ t('partnerDetail.fields.partnerCurrency') }} <span class="dwh-badge">DWH</span></label>
              <span class="dwh-readonly-value">{{partner?.partner_currency || '—'}}</span>
            </div>
          </div>
          <!-- Kraj -->
          <div class="edit-row">
            <ng-container *ngIf="!isDwhFieldReadOnly('country')">
              <label>{{ t('partnerDetail.fields.country') }}
                <input [(ngModel)]="editForm.country" [placeholder]="t('partnerDetail.edit.placeholders.country')">
              </label>
            </ng-container>
            <div *ngIf="isDwhFieldReadOnly('country')" class="dwh-readonly-field">
              <label>{{ t('partnerDetail.fields.country') }} <span class="dwh-badge">DWH</span></label>
              <span class="dwh-readonly-value">{{partner?.country || '—'}}</span>
            </div>
          </div>
          <div *ngIf="isDwhFieldReadOnly('subdomain') || isDwhFieldReadOnly('language') || isDwhFieldReadOnly('partner_currency') || isDwhFieldReadOnly('country')"
               style="font-size:12px;color:oklch(from #7c3aed max(l, var(--text-min-l)) c h);margin-top:4px">
            <i class="ei ei-lock"></i> {{ t('partnerDetail.edit.dwhLockedHint') }}
          </div>
        </div>

        <div class="edit-section">
          <div class="edit-section-title">{{ t('partnerDetail.edit.sections.tagsAndNotes') }}</div>
          <label style="font-size:12px;font-weight:600;color:var(--gray-500);display:flex;flex-direction:column;gap:4px">{{ t('partnerDetail.fields.tagsHint') }}
            <input [(ngModel)]="editForm.tagsStr" placeholder="tag1, tag2" class="edit-input">
          </label>
          <textarea [(ngModel)]="editForm.notes" rows="3" class="edit-textarea" [placeholder]="t('partnerDetail.edit.placeholders.notes')" style="margin-top:8px"></textarea>
        </div>
        <!-- Pola dodatkowe tenanta (migracja 0328). Jadą w tym samym żądaniu co
             reszta formularza, więc „Zapisz" zapisuje wszystko naraz. -->
        @if (partner?.custom_fields?.length) {
          <div class="edit-section">
            <div class="edit-section-title">{{ t('partnerDetail.sections.customFields') }}</div>
            <app-custom-fields [fields]="partner!.custom_fields!" (valuesChange)="customValues = $event" />
          </div>
        }
      </div>
      <div class="modal-footer">
        <button class="btn btn-g" (click)="showEdit = false; submitAttempted = false">{{ 'actions.cancel' | transloco }}</button>
        <button class="btn btn-p" (click)="savePartner()" [disabled]="saving">
          {{saving ? t('partnerDetail.edit.saving') : t('partnerDetail.edit.saveChanges')}}
        </button>
      </div>
    </div>
  </div>
</div>
<div *ngIf="!partner && !loading" class="not-found">{{ loadError ? t('partnerDetail.loadError') : t('partnerDetail.notFound') }}</div>
<div *ngIf="loading" class="loading">{{ 'states.loading' | transloco }}</div>

<!-- ── Message detail modal ─────────────────────────────────────────────────── -->
<div class="modal-overlay" *ngIf="showMsgModal" (click)="closeMsgModal()">
  <div class="modal-wide" (click)="$event.stopPropagation()" style="width:min(620px,100%);max-height:88vh;overflow-y:auto;display:flex;flex-direction:column">
    <div class="modal-header">
      <h3><i class="ei ei-mail"></i> {{msgModalMsg?.subject || t('email.messageFallbackTitle')}}</h3>
      <button class="close-btn" (click)="closeMsgModal()" [attr.aria-label]="'actions.close' | transloco">✕</button>
    </div>
    <div class="modal-body" style="gap:10px" *ngIf="msgModalMsg && !msgModalReply">
      <div style="display:grid;grid-template-columns:auto 1fr;gap:4px 10px;font-size:12px">
        <span style="color:var(--gray-400)">{{ t('email.from') }}</span><span>{{firstAddressDisplay(msgModalMsg.from)}}</span>
        <span style="color:var(--gray-400)">{{ t('email.to') }}</span><span>{{decodeAddress(msgModalMsg.to)}}</span>
        <span *ngIf="msgModalMsg.cc" style="color:var(--gray-400)">{{ t('email.cc') }}</span>
        <span *ngIf="msgModalMsg.cc">{{decodeAddress(msgModalMsg.cc)}}</span>
        <span style="color:var(--gray-400)">{{ t('email.date') }}</span><span>{{msgModalMsg.date|date:'d MMM y, HH:mm'}}</span>
      </div>
      <div style="border-top:1px solid var(--gray-100);padding-top:10px;font-size:14px;color:var(--gray-700);max-height:320px;overflow-y:auto"
           [innerHTML]="msgModalMsg.body || msgModalMsg.snippet"></div>
      <!-- Attachments -->
      <div *ngIf="(msgModalMsg.attachments?.length||0)+(msgModalMsg.sentAttachments?.length||0)>0"
           style="display:flex;flex-wrap:wrap;gap:4px">
        <span *ngFor="let att of msgModalMsg.attachments" class="att-chip" tabindex="0" style="background:color-mix(in srgb, #eff6ff var(--tint-mix), var(--surface));border:1px solid color-mix(in srgb, #bfdbfe var(--tint-mix), var(--surface));color:oklch(from #1d4ed8 max(l, var(--text-min-l)) c h);font-size:12px;padding:4px 10px">
          <i class="ei ei-paperclip"></i> {{att.filename}}
          <span class="att-chip-actions">
            <button class="att-action-btn view" (click)="$event.stopPropagation();viewAttachment(att,msgModalMsg)" [title]="t('email.attachments.previewTooltip')">{{ t('email.attachments.preview') }}</button>
            <button class="att-action-btn dl" (click)="$event.stopPropagation();downloadAtt(att,msgModalMsg)" [title]="t('email.attachments.downloadTooltip')">{{ t('email.attachments.download') }}</button>
          </span>
        </span>
        <span *ngFor="let att of msgModalMsg.sentAttachments" class="att-chip" tabindex="0" style="background:var(--gray-50);border:1px solid color-mix(in srgb, #bbf7d0 var(--tint-mix), var(--surface));color:oklch(from #166534 max(l, var(--text-min-l)) c h);font-size:12px;padding:4px 10px">
          <i class="ei ei-paperclip"></i> {{att.filename}}
          <span class="att-chip-actions">
            <button class="att-action-btn view" (click)="$event.stopPropagation();viewAttachment(att,msgModalMsg)" [title]="t('email.attachments.previewTooltip')">{{ t('email.attachments.preview') }}</button>
            <button class="att-action-btn dl" (click)="$event.stopPropagation();downloadAtt(att,msgModalMsg)" [title]="t('email.attachments.downloadTooltip')">{{ t('email.attachments.download') }}</button>
          </span>
        </span>
      </div>
    </div>
    <!-- Reply form -->
    <div class="modal-body" style="gap:10px" *ngIf="msgModalReply">
      <div style="font-size:12px;font-weight:700;color:var(--gray-700)">↩ {{ t('email.reply.action') }}</div>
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
      <label style="font-size:12px;font-weight:600;display:flex;flex-direction:column;gap:4px">
        {{ t('email.fields.subject') }}
        <input class="act-input" [(ngModel)]="msgModalForm.subject" [placeholder]="t('email.placeholders.subject')" [class.fi-err]="msgReplySubmitted && !msgModalForm.subject?.trim()">
        @if (msgReplySubmitted && !msgModalForm.subject?.trim()) { <span class="ferr">{{ t('fieldErrors.subject') }}</span> }
      </label>
      <label style="font-size:12px;font-weight:600;display:flex;flex-direction:column;gap:4px">
        {{ t('email.fields.body') }}
        <textarea class="act-input" id="partner-msg-reply-textarea" [(ngModel)]="msgModalForm.body" rows="7" [placeholder]="t('email.placeholders.replyBody')"></textarea>
      </label>
      <!-- Załączniki w odpowiedzi -->
      <div style="display:flex;flex-direction:column;gap:4px">
        <span style="font-size:12px;font-weight:600">{{ t('email.fields.attachments') }}</span>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <input #attFileC type="file" multiple hidden (change)="onMsgReplyAttachmentChange($event); attFileC.value=''"><button type="button" class="btn btn-g btn-sm" (click)="attFileC.click()">{{ t('email.addAttachment') }}</button>
          <button *ngIf="emailProviderKey==='gmail' && emailConnected && !driveNeedsReauth"
                  (click)="openDrivePicker('reply')" [disabled]="drivePickerLoading"
                  class="btn btn-g btn-sm" style="flex-shrink:0">
            <span *ngIf="!drivePickerLoading"><i class="ei ei-folder"></i> {{ t('email.fromGoogleDrive') }}</span>
            <span *ngIf="drivePickerLoading"><i class="ei ei-hourglass"></i> {{ 'states.loading' | transloco }}</span>
          </button>
        </div>
        <div *ngIf="msgModalAttachments.length>0" style="display:flex;flex-wrap:wrap;gap:4px">
          <span *ngFor="let f of msgModalAttachments; let i=index"
                style="background:color-mix(in srgb, #eff6ff var(--tint-mix), var(--surface));color:oklch(from #1d4ed8 max(l, var(--text-min-l)) c h);border-radius:12px;padding:2px 8px;font-size:12px;display:flex;align-items:center;gap:4px">
            <i class="ei ei-paperclip"></i> {{f.name}}
            <button (click)="removeMsgReplyAttachment(i)" style="background:none;border:none;cursor:pointer;color:var(--gray-400);font-size:12px;padding:4px;margin:-4px" [attr.aria-label]="'actions.remove' | transloco">✕</button>
          </span>
        </div>
      </div>
      <div *ngIf="msgModalError" class="lead-note lead-note-err"><i class="ei ei-warn"></i> {{msgModalError}}</div>
    </div>
    <div class="modal-footer">
      <button class="btn btn-g" (click)="closeMsgModal()">{{ 'actions.close' | transloco }}</button>
      <button *ngIf="!msgModalReply" class="btn btn-p" (click)="startMsgReply()">@if (threadCanReply) { ↩ {{ t('email.reply.action') }} } @else { <i class="ei ei-mail"></i> {{ t('email.writeNew') }} }</button>
      @if (msgModalReply && msgReplySubmitted) { <wt-form-error-summary [count]="msgReplyErrorCount()" /> }
      <button *ngIf="msgModalReply" class="btn btn-p" (click)="sendMsgReply()"
              [disabled]="msgModalSending">
        @if (msgModalSending) { {{ t('email.sending') }} } @else { <i class="ei ei-send"></i> {{ t('email.reply.send') }} }
      </button>
    </div>
  </div>
</div>
</ng-container>
  `,
  styles: [`
    :host { display:flex; flex-direction:column; flex:1; overflow:hidden; height:100%; }
    .detail-page { padding:24px; max-width:1400px; width:100%; height:100%; display:flex; flex-direction:column; overflow:hidden; box-sizing:border-box; }
    .detail-header { display:flex; align-items:center; gap:8px; margin-bottom:24px; flex-wrap:wrap; flex-shrink:0; }
    .detail-header .card-hdr-name { flex:1; min-width:0; }
    .detail-header h1 { font-size:22px; font-weight:800; margin:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .detail-header .card-hdr-actions { display:flex; gap:8px; flex-wrap:wrap; }
    .detail-header .card-hdr-actions .btn-quiet, .detail-header > span { white-space:nowrap; }
    .pbadge { padding:4px 10px; border-radius:10px; font-size:12px; font-weight:700; }
    .pbadge-active{background:color-mix(in srgb, #dcfce7 var(--tint-mix), var(--surface));color:oklch(from #166534 max(l, var(--text-min-l)) c h); border:var(--pill-border); } .pbadge-onboarding{background:color-mix(in srgb, #dbeafe var(--tint-mix), var(--surface));color:oklch(from #1e40af max(l, var(--text-min-l)) c h); border:var(--pill-border); }
    .pbadge-inactive{background:var(--gray-100);color:var(--gray-700); border:var(--pill-border); } .pbadge-churned{background:color-mix(in srgb, #fee2e2 var(--tint-mix), var(--surface));color:oklch(from #991b1b max(l, var(--text-min-l)) c h); border:var(--pill-border); }
    .group-badge { background:var(--gray-100); border-radius:999px; padding:4px 12px; font-size:12px; display:inline-flex; align-items:center; gap:4px; border:var(--pill-border); }
    /* Onboarding */
    /* Onboarding panel */
    .onboarding-panel { flex-shrink:0; margin-bottom:24px; background:var(--surface); border:none; border-radius:12px; box-shadow:var(--shadow-sm); overflow:hidden; }
    .onboarding-steps { display:flex; padding:16px 16px 0; border-bottom:1px solid var(--gray-100); }
    .step { flex:1; display:flex; flex-direction:column; align-items:center; gap:4px; position:relative; padding-bottom:12px; }
    .step:not(:last-child)::after { content:''; position:absolute; top:14px; left:calc(50% + 16px); right:0; height:2px; background:color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface)); }
    .step-circle { width:28px; height:28px; border-radius:50%; border:2px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface)); display:flex; align-items:center; justify-content:center; font-size:12px; font-weight:700; background:var(--surface); position:relative; z-index:1; transition:all .2s; }
    .step.done .step-circle { background:var(--orange-strong); border-color:var(--orange-strong); color:white; }
    .step.current .step-circle { border-color:var(--orange-strong); color:var(--orange-text); box-shadow:var(--ring-field); }
    .step-label { font-size:10px; color:var(--gray-400); text-align:center; }
    .step.current .step-label { color:var(--orange-text); font-weight:700; }
    .step.done .step-label { color:var(--gray-500); }
    .step-tasks-count { font-size:10px; font-weight:700; padding:1px 4px; border-radius:8px; background:var(--gray-100); color:var(--gray-500); }
    .step-tasks-count .all-done { color:oklch(from #22c55e max(l, var(--text-min-l)) c h); }
    /* Tasks panel */
    .step-tasks-panel { padding:14px 16px; }
    .step-tasks-header { display:flex; align-items:center; gap:8px; margin-bottom:12px; flex-wrap:wrap; }
    .step-tasks-title { font-size:12px; color:var(--gray-700); flex:1; }
    .step-tasks-title strong { color:var(--gray-800); }
    /* Task form */
    .task-form { background:var(--gray-50); border-radius:8px; padding:10px; margin-bottom:10px; display:flex; flex-direction:column; gap:8px; }
    .task-form-row { display:flex; gap:8px; align-items:center; }
    .tf-sel { border:1.5px solid var(--gray-200); border-radius:10px; padding:4px 8px; font-size:12px; background:var(--surface); outline:none; font-family:inherit; color:var(--gray-800); }
    .tf-sel:focus { border-color:var(--orange); box-shadow:var(--shadow-field), var(--ring-field); }
    .tf-input { border:1.5px solid var(--gray-200); border-radius:10px; padding:8px 12px; font-size:12px; font-family:inherit; outline:none; background:var(--surface); color:var(--gray-800); box-sizing:border-box; }
    .tf-input:focus { border-color:var(--orange); box-shadow:var(--shadow-field), var(--ring-field); }
    .tf-textarea { resize:vertical; width:100%; box-sizing:border-box; }
    .task-form-actions { display:flex; gap:6px; justify-content:flex-end; }
    /* Task list */
    .task-list { display:flex; flex-direction:column; gap:6px; }
    .task-item { display:flex; align-items:flex-start; gap:8px; padding:8px 10px; border:1px solid var(--gray-100); border-radius:8px; background:var(--surface); transition:background .1s; }
    .task-item:hover { background:var(--gray-50); }
    .task-item.task-done { background:var(--gray-50); }
    .task-item.task-done .task-title { text-decoration:line-through; color:var(--gray-400); }
    .task-check { width:22px; height:22px; border-radius:50%; border:2px solid var(--gray-300); background:var(--surface); display:flex; align-items:center; justify-content:center; font-size:12px; cursor:pointer; flex-shrink:0; font-weight:700; transition:all .15s; }
    .task-item.task-done .task-check { background:#22c55e; border-color:#22c55e; color:white; }
    .task-check:hover { border-color:var(--orange-strong); }
    .task-body { flex:1; min-width:0; }
    .task-title { font-size:12px; font-weight:600; color:var(--gray-800); display:flex; align-items:center; gap:4px; }
    .task-type-icon { font-size:14px; }
    .task-meta { display:flex; gap:10px; flex-wrap:wrap; font-size:12px; color:var(--gray-400); margin-top:4px; }
    .task-meta .overdue { color:oklch(from #ef4444 max(l, var(--text-min-l)) c h); }
    .overdue-badge { background:color-mix(in srgb, #fee2e2 var(--tint-mix), var(--surface)); color:oklch(from #991b1b max(l, var(--text-min-l)) c h); border-radius:4px; padding:0 4px; font-size:10px; font-weight:600; border:var(--pill-border); }
    .task-desc { font-size:12px; color:var(--gray-500); margin-top:4px; white-space:pre-line; }
    .task-edit { display:flex; flex-direction:column; gap:6px; }
    .task-actions { display:flex; gap:4px; opacity:0; transition:opacity .15s; flex-shrink:0; }
    .task-item:hover .task-actions { opacity:1; }
    .task-act-btn { background:none; border:none; cursor:pointer; font-size:12px; padding:2px 4px; border-radius:4px; color:var(--gray-400); }
    .task-act-btn:hover { background:var(--gray-100); color:var(--gray-700); }
    .task-act-btn.del:hover { color:oklch(from #ef4444 max(l, var(--text-min-l)) c h); }
    .task-empty { font-size:12px; color:var(--gray-400); text-align:center; padding:16px; }
    /* Body */
    .detail-body { display:grid; grid-template-columns:260px 1fr 260px; gap:16px; flex:1; overflow:hidden; min-height:0; }
    .detail-body.left-collapsed { grid-template-columns:32px 1fr 260px; }
    @media (max-width:1279px) { :host { overflow-y:auto; overflow-x:hidden; } }
    /* Left panel collapse */
    .left-panel-hdr { display:flex; align-items:center; justify-content:space-between; margin-bottom:10px; flex-shrink:0; }
    .panel-collapse-btn { width:28px; height:28px; border-radius:8px; border:1px solid var(--gray-200); background:var(--surface); cursor:pointer; color:var(--gray-600); display:flex; align-items:center; justify-content:center; flex-shrink:0; transition:border-color .15s, color .15s; padding:0; box-shadow:0 3px 9px rgba(0,0,0,.072); }
    .panel-collapse-btn:hover { border-color:var(--orange); color:var(--orange-dark); }
    .left-panel-title { font-size:12px; font-weight:700; text-transform:uppercase; letter-spacing:.5px; color:var(--gray-800); }
    .info-card.is-collapsed { padding:10px 4px; overflow:hidden; align-items:center; display:flex; flex-direction:column; }
    .info-card { background:var(--surface); border:none; border-radius:12px; box-shadow:var(--shadow-sm); padding:16px; overflow-y:auto; min-height:0; }
    .activities-card { background:var(--surface); border:none; border-radius:12px; box-shadow:var(--shadow-sm); overflow:hidden; min-height:0; display:flex; flex-direction:column; }
    .right-panel { display:flex; flex-direction:column; gap:12px; overflow-y:auto; min-height:0; }
    /* DWH sales: the green card, one step lighter than before (lighter green, 700 digits, clearer labels) */
    .dwh-box { background:linear-gradient(135deg,#2f8f55 0%,#237a47 100%); border-radius:12px; padding:16px; color:white; flex-shrink:0; }
    .dwh-box-title { font-size:12px; font-weight:600; text-transform:uppercase; letter-spacing:.5px; color:rgba(255,255,255,.75); margin-bottom:12px; display:flex; align-items:center; gap:6px; flex-wrap:wrap; row-gap:8px; }
    /* Title on one line; the period filter goes under it when both do not fit the column */
    .dwh-box-title > div:first-child { white-space:nowrap; }
    .dwh-box-title select { max-width:100% !important; text-transform:none; letter-spacing:0; }
    .dwh-box-title wt-period-filter { text-transform:none; letter-spacing:0; }
    .dwh-kpi-grid { display:grid; grid-template-columns:1fr 1fr; gap:8px; }
    .dwh-kpi { background:rgba(255,255,255,.14); border-radius:8px; padding:8px 10px; }
    .dwh-kpi-val { font-size:16px; font-weight:700; color:white; line-height:1; }
    .dwh-kpi-lbl { font-size:10px; color:rgba(255,255,255,.75); margin-top:4px; }
    .dwh-kpi-wide { grid-column:span 2; }
    .dwh-kpi-wide .dwh-kpi-val { color:#bbf7d0; }
    .prod-box { background:var(--surface); border:1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface)); border-radius:12px; padding:14px; flex-shrink:0; }
    .prod-box-title { font-size:12px; font-weight:700; text-transform:uppercase; letter-spacing:.6px; color:var(--gray-400); margin-bottom:10px; }
    .prod-row { display:flex; align-items:center; gap:8px; margin-bottom:8px; font-size:12px; }
    .prod-name { width:90px; color:var(--gray-700); font-weight:600; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; flex-shrink:0; }
    .prod-bar-wrap { flex:1; background:var(--gray-100); border-radius:4px; height:6px; overflow:hidden; }
    .prod-bar { height:100%; background:var(--orange-strong); border-radius:4px; transition:width .4s; }
    .prod-val { width:64px; text-align:right; color:var(--gray-400); flex-shrink:0; }
    .churn-widget { background:var(--surface); border:1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface)); border-radius:12px; padding:14px; flex-shrink:0; }
    .churn-widget-title { font-size:12px; font-weight:700; text-transform:uppercase; letter-spacing:.6px; color:var(--gray-400); margin-bottom:10px; display:flex; align-items:center; gap:6px; }
    .churn-widget-loading { font-size:12px; color:var(--gray-400); text-align:center; padding:4px 0; }
    .churn-widget-ok { display:flex; align-items:center; gap:6px; font-size:12px; color:oklch(from #16a34a max(l, var(--text-min-l)) c h); font-weight:600; }
    .churn-widget-body { display:flex; flex-direction:column; gap:8px; }
    .churn-widget-score { font-size:12px; color:var(--gray-500); }
    .churn-widget-rows { display:flex; flex-direction:column; gap:4px; border-top:1px solid var(--gray-100); padding-top:8px; }
    .churn-widget-row { display:flex; justify-content:space-between; align-items:center; }
    .cwrow-lbl { font-size:12px; color:var(--gray-500); }
    .cwrow-val { font-size:14px; font-weight:700; color:var(--gray-800); }
    .cwrow-drop { color:oklch(from #ef4444 max(l, var(--text-min-l)) c h); }
    .churn-badge-inline { padding:4px 10px; border-radius:16px; font-size:12px; font-weight:700; }
    .risk-badge-critical { background:color-mix(in srgb, #fee2e2 var(--tint-mix), var(--surface)); color:oklch(from #991b1b max(l, var(--text-min-l)) c h); border:var(--pill-border); }
    .risk-badge-high     { background:color-mix(in srgb, #fed7aa var(--tint-mix), var(--surface)); color:oklch(from #9a3412 max(l, var(--text-min-l)) c h); border:var(--pill-border); }
    .risk-badge-medium   { background:color-mix(in srgb, #fef3c7 var(--tint-mix), var(--surface)); color:oklch(from #92400e max(l, var(--text-min-l)) c h); border:var(--pill-border); }
    .risk-badge-low      { background:color-mix(in srgb, #dbeafe var(--tint-mix), var(--surface)); color:oklch(from #1e40af max(l, var(--text-min-l)) c h); border:var(--pill-border); }
    .panel-email-box { background:var(--surface); border:1px solid color-mix(in srgb, #bfdbfe var(--tint-mix), var(--surface)); border-radius:12px; padding:14px; flex-shrink:0; }
    .panel-email-title { font-size:12px; font-weight:700; color:oklch(from #1d4ed8 max(l, var(--text-min-l)) c h); margin-bottom:8px; padding-right:20px; display:flex; align-items:flex-start; gap:6px; }
    .panel-msg { border:1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface)); border-radius:8px; padding:8px; margin-bottom:6px; font-size:12px; }
    .panel-msg.unread { border-left:3px solid #ef4444; }
    .panel-msg.read { border-left:3px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface)); }
    .info-card h3, .activities-card h3 { font-size:14px; font-weight:700; margin:0 0 12px; }
    .churn-hdr-badge { padding:4px 10px; border-radius:10px; font-size:12px; font-weight:700; }
    .churn-hdr-critical { background:color-mix(in srgb, #fee2e2 var(--tint-mix), var(--surface)); color:oklch(from #991b1b max(l, var(--text-min-l)) c h); }
    .churn-hdr-high { background:color-mix(in srgb, #ffedd5 var(--tint-mix), var(--surface)); color:oklch(from #c2410c max(l, var(--text-min-l)) c h); }
    .churn-hdr-medium { background:color-mix(in srgb, #fef9c3 var(--tint-mix), var(--surface)); color:oklch(from #854d0e max(l, var(--text-min-l)) c h); }
    .churn-hdr-low { background:color-mix(in srgb, #dbeafe var(--tint-mix), var(--surface)); color:oklch(from #1e40af max(l, var(--text-min-l)) c h); }
    .mid-tabs { display:flex; align-items:center; gap:0; padding:0 12px; border-bottom:1px solid var(--gray-200); flex-shrink:0; flex-wrap:wrap; }
    .tab-btn { background:none; border:none; border-bottom:2.5px solid transparent; margin-bottom:-1px; padding:10px 12px; font-size:12px; font-weight:500; color:var(--gray-500); cursor:pointer; white-space:nowrap; display:flex; align-items:center; gap:6px; transition:all .15s; }
    .tab-btn.active { color:var(--orange-dark); font-weight:700; border-bottom-color:var(--orange); background:none; }
    .tab-btn:hover:not(.active) { color:var(--gray-700); }
    .info-grid { font-size:14px; }
    .sub { color:var(--gray-400); }
    .accent { color:var(--orange-text); font-weight:700; }
    .notes { white-space:pre-line; }
    .dwh-note { white-space:normal; }
    .dwh-note-full { grid-column:1 / -1; }
    .dwh-note p { margin:4px 0; }
    .dwh-note ul, .dwh-note ol { margin:4px 0 4px 18px; padding:0; }
    .dwh-note li { margin-bottom:2px; }
    .dwh-note strong, .dwh-note b { font-weight:700; }
    .dwh-note a { color:var(--orange-text); text-decoration:underline; }
    .opp-section { margin-top:16px; padding-top:12px; border-top:1px solid var(--gray-100); }
    .opp-section h4 { font-size:12px; font-weight:700; margin:0 0 8px; }
    .opp-item { font-size:12px; margin-bottom:6px; display:flex; align-items:center; gap:6px; flex-wrap:wrap; }
    .opp-title { flex:1; font-weight:600; }
    .opp-value { font-weight:700; color:var(--orange-text); }
    .opp-due { color:var(--gray-400); font-size:12px; }
    .opp-status-badge { font-size:10px; font-weight:700; padding:1px 8px; border-radius:8px; white-space:nowrap; }
    .opp-st-new { background:color-mix(in srgb, #dbeafe var(--tint-mix), var(--surface)); color:oklch(from #1e40af max(l, var(--text-min-l)) c h); }
    .opp-st-in_progress { background:color-mix(in srgb, #fef3c7 var(--tint-mix), var(--surface)); color:oklch(from #92400e max(l, var(--text-min-l)) c h); }
    .opp-st-closed { background:var(--gray-100); color:var(--gray-500); }
    .opp-type { font-size:10px; font-weight:700; padding:1px 6px; border-radius:6px; background:var(--gray-100); margin-right:4px; }
    .opp-type.upsell { background:color-mix(in srgb, #fef3c7 var(--tint-mix), var(--surface)); color:oklch(from #92400e max(l, var(--text-min-l)) c h); }
    .opp-value { color:var(--orange-text); font-weight:700; }
    .card-header { display:flex; align-items:center; justify-content:space-between; margin-bottom:12px; }
    .card-header h3 { margin:0; }
    .new-activity-form { background:var(--gray-50); border-radius:8px; padding:10px; margin-bottom:12px; margin-top:4px; display:flex; flex-direction:column; gap:8px; }
    .act-sel, .act-input { border:1.5px solid var(--gray-200); border-radius:10px; padding:8px 12px; font-size:12px; font-family:inherit; outline:none; background:var(--surface); color:var(--gray-800); transition:border-color .15s; box-sizing:border-box; }
    .act-input { resize:vertical; }
    .act-actions { display:flex; gap:6px; justify-content:flex-end; }
    .activity-list { display:flex; flex-direction:column; gap:10px; overflow-y:auto; }
    .act-item { display:flex; gap:10px; border-left:3px solid transparent; padding-left:6px; }
    .act-item.act-today { border-left-color:var(--orange-strong); background:color-mix(in srgb, #E6F4EA var(--tint-mix), var(--surface)); border-radius:6px; }
    .act-item.act-overdue { border-left-color:#fca5a5; background:color-mix(in srgb, #fef2f2 var(--tint-mix), var(--surface)); border-radius:6px; }
    .act-item.act-closed { opacity:.65; }
    .act-status-badge { font-size:10px; font-weight:700; padding:1px 8px; border-radius:9px; white-space:nowrap; }
    .act-status-new { background:var(--gray-100); color:var(--gray-700); }
    .act-status-open { background:color-mix(in srgb, #dbeafe var(--tint-mix), var(--surface)); color:oklch(from #1e40af max(l, var(--text-min-l)) c h); }
    .act-status-closed { background:color-mix(in srgb, #dcfce7 var(--tint-mix), var(--surface)); color:oklch(from #166534 max(l, var(--text-min-l)) c h); }
    .priority-badge { font-size:10px; font-weight:700; padding:1px 4px; border-radius:4px; text-transform:uppercase; letter-spacing:.04em; }
    .priority-asap { background:color-mix(in srgb, #fee2e2 var(--tint-mix), var(--surface)); color:oklch(from #991b1b max(l, var(--text-min-l)) c h); }
    .priority-important { background:color-mix(in srgb, #ffedd5 var(--tint-mix), var(--surface)); color:oklch(from #c2410c max(l, var(--text-min-l)) c h); }
    .priority-medium { background:color-mix(in srgb, #fef9c3 var(--tint-mix), var(--surface)); color:oklch(from #854d0e max(l, var(--text-min-l)) c h); }
    .priority-low { background:color-mix(in srgb, #dbeafe var(--tint-mix), var(--surface)); color:oklch(from #1e40af max(l, var(--text-min-l)) c h); }
    .act-icon { font-size:18px; }
    .act-item strong { font-size:14px; }
    .act-meta { font-size:10px; color:var(--gray-400); }
    .act-text { font-size:12px; color:var(--gray-500); margin-top:2px; white-space:pre-line; }
    .act-edit-form { display:flex;flex-direction:column;gap:6px;flex:1; }
    .act-controls { display:flex;gap:4px;align-self:flex-start;opacity:0;transition:opacity .15s; }
    .act-item:hover .act-controls { opacity:1; }
    .act-ctrl-btn { background:none;border:none;cursor:pointer;font-size:14px;padding:2px 4px;border-radius:4px;color:var(--gray-400); }
    .act-ctrl-btn:hover { background:var(--gray-100);color:var(--gray-700); }
    .act-ctrl-btn.del:hover { color:oklch(from #ef4444 max(l, var(--text-min-l)) c h); }
    .participant-input-wrap { position:relative; }
    .participant-chips { display:flex;flex-wrap:wrap;gap:4px;align-items:center;border:1.5px solid var(--gray-200);border-radius:10px;padding:4px 8px;min-height:36px;background:var(--surface);position:relative;box-sizing:border-box; }
    .participant-chips:focus-within { border-color:var(--orange); box-shadow:var(--shadow-field), var(--ring-field); }
    .participant-chip { display:inline-flex;align-items:center;gap:4px;background:color-mix(in srgb, #eff6ff var(--tint-mix), var(--surface));color:oklch(from #1d4ed8 max(l, var(--text-min-l)) c h);border-radius:12px;padding:1px 8px;font-size:12px; border:var(--pill-border); }
    .participant-chip button { background:none;border:none;cursor:pointer;color:var(--gray-400);font-size:12px;padding:0;line-height:1; }
    .participant-chip button:hover { color:oklch(from #ef4444 max(l, var(--text-min-l)) c h); }
    .participant-input { border:none;outline:none;font-size:12px;min-width:120px;flex:1;font-family:inherit; }
    .suggestions-dropdown { position:absolute;top:100%;left:0;right:0;z-index:100;background:var(--surface);border:1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface));border-radius:8px;box-shadow:0 4px 12px rgba(0,0,0,.1);max-height:160px;overflow-y:auto;margin-top:2px; }
    .suggestion-item { padding:8px 12px;font-size:12px;cursor:pointer; }
    .suggestion-item:hover { background:var(--gray-50); }
    .empty-act { color:var(--gray-400); font-size:12px; text-align:center; padding:16px; }
    .wa-body-clamp { display:-webkit-box; -webkit-line-clamp:5; -webkit-box-orient:vertical; overflow:hidden; }
    .wa-expand-btn { background:none; border:none; cursor:pointer; font-size:10px; color:var(--orange-text); padding:2px 0; font-weight:600; margin-top:4px; }
    .wa-mode-switch { display:inline-flex; align-self:flex-start; border:1px solid var(--gray-300); border-radius:6px; overflow:hidden; }
    .wa-mode-switch button { background:var(--surface); border:none; padding:4px 12px; font-size:12px; font-weight:600; color:var(--gray-500); cursor:pointer; font-family:inherit; }
    .wa-mode-switch button + button { border-left:1px solid var(--gray-300); }
    .wa-mode-switch button.active { background:color-mix(in srgb, #E6F4EA var(--tint-mix), var(--surface)); color:oklch(from #2f8f4d max(l, var(--text-min-l)) c h); }
    .wa-window-hint { font-size:12px; color:oklch(from #92400e max(l, var(--text-min-l)) c h); background:color-mix(in srgb, #fffbeb var(--tint-mix), var(--surface)); border-radius:10px; padding:8px 12px; }
    .wa-window-note { font-size:12px; color:oklch(from #92400e max(l, var(--text-min-l)) c h); }
    .wa-failed { font-size:10px; font-weight:700; color:oklch(from #b91c1c max(l, var(--text-min-l)) c h); background:color-mix(in srgb, #fef2f2 var(--tint-mix), var(--surface)); border-radius:4px; padding:1px 6px; }
    .loading, .not-found { padding:40px; text-align:center; color:var(--gray-400); }
    /* Modal */
    .modal-overlay { position:fixed; inset:0; background:rgba(0,0,0,.4); display:flex; align-items:center; justify-content:center; z-index:200; padding:16px; }
    .modal-wide { background:var(--surface); border-radius:14px; width:min(720px,100%); max-height:88vh; overflow-y:auto; display:flex; flex-direction:column; }
    .modal-header { display:flex; align-items:center; justify-content:space-between; padding:18px 24px 14px; border-bottom:1px solid var(--gray-100); position:sticky; top:0; background:var(--surface); z-index:1; }
    .modal-header h3 { margin:0; font-size:16px; font-weight:700; }
    .close-btn { background:none; border:none; font-size:18px; line-height:1; padding:4px; color:var(--gray-400); cursor:pointer; border-radius:8px; }
    .modal-body { padding:20px 24px; display:flex; flex-direction:column; gap:16px; }
    .modal-footer { padding:16px 24px; border-top:1px solid var(--gray-100); display:flex; justify-content:flex-end; gap:8px; position:sticky; bottom:0; background:var(--surface); }
    .edit-section { display:flex; flex-direction:column; gap:10px; }
    .edit-section-title { font-size:12px; font-weight:700; text-transform:uppercase; letter-spacing:.6px; color:var(--gray-400); }
    .edit-row { display:grid; grid-template-columns:1fr 1fr; gap:10px; }
    .edit-row label { display:flex; flex-direction:column; gap:4px; font-size:12px; font-weight:600; color:var(--gray-700); }
    .edit-row label.full { grid-column:1/-1; }
    .edit-row label input, .edit-row label select { border:1.5px solid var(--gray-200); border-radius:10px; padding:8px 12px; font-size:14px; outline:none; font-family:inherit; background:var(--surface); color:var(--gray-800); transition:border-color .15s; }
    .edit-row label input:focus, .edit-row label select:focus { border-color:var(--orange); box-shadow:var(--shadow-field), var(--ring-field); }
    .edit-textarea { width:100%; border:1.5px solid var(--gray-200); border-radius:10px; padding:8px 12px; font-size:14px; font-family:inherit; resize:vertical; outline:none; box-sizing:border-box; color:var(--gray-800); }
    .edit-textarea:focus { border-color:var(--orange); box-shadow:var(--shadow-field), var(--ring-field); }
    .info-section { margin-bottom:16px; padding-bottom:14px; border-bottom:1px solid var(--gray-100); }
    .info-section:last-child { border-bottom:none; }
    .info-section-title { font-size:10px; font-weight:700; text-transform:uppercase; letter-spacing:.5px; color:var(--gray-400); margin-bottom:8px; display:flex; align-items:center; gap:4px; }
    .side-box { background:var(--surface); border-radius:14px; box-shadow:var(--shadow-sm); padding:16px; flex-shrink:0; }
    .side-box-title { font-size:12px; font-weight:700; text-transform:uppercase; letter-spacing:.5px; color:var(--gray-800); margin-bottom:12px; display:flex; align-items:center; gap:6px; }
    .link { color: var(--orange-text); text-decoration:none; }
    .link:hover { text-decoration:underline; }
    .dwh-badge { display:inline-block; background:color-mix(in srgb, #ede9fe var(--tint-mix), var(--surface)); color:oklch(from #7c3aed max(l, var(--text-min-l)) c h); font-size:10px; font-weight:700; padding:1px 4px; border-radius:4px; text-transform:uppercase; letter-spacing:.3px; margin-left:4px; vertical-align:middle; border:var(--pill-border); }
    .dwh-readonly-field { display:flex; flex-direction:column; gap:4px; font-size:12px; font-weight:600; color:var(--gray-700); }
    .dwh-readonly-field.full { grid-column:1/-1; }
    .dwh-readonly-field label { font-size:12px; font-weight:600; color:var(--gray-700); display:flex; align-items:center; gap:4px; }
    .dwh-readonly-value { background:var(--gray-50); border:1px solid color-mix(in srgb, #e9d5ff var(--tint-mix), var(--surface)); border-radius:6px; padding:8px 10px; font-size:14px; color:var(--gray-500); cursor:not-allowed; }
    .input-error { border-color:#ef4444 !important; background:color-mix(in srgb, #fff5f5 var(--tint-mix), var(--surface)); }
    .input-warn  { border-color:#f59e0b !important; background:color-mix(in srgb, #fffbeb var(--tint-mix), var(--surface)); }
    .validation-msg { font-size:12px; color:oklch(from #ef4444 max(l, var(--text-min-l)) c h); margin-top:2px; }
    .email-badge { background:color-mix(in srgb, #FEE2E2 var(--tint-mix), var(--surface)); color:oklch(from #B91C1C max(l, var(--text-min-l)) c h); border-radius:999px; font-size:12px; font-weight:600; min-width:20px; height:20px; padding:0 6px; line-height:1; display:inline-flex; align-items:center; justify-content:center; font-variant-numeric:tabular-nums; border:var(--pill-border); }
    .suggest-dropdown { position:absolute;top:100%;left:0;right:0;z-index:300;background:var(--surface);border:1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface));border-radius:8px;box-shadow:0 4px 12px rgba(0,0,0,.1);max-height:180px;overflow-y:auto;margin-top:2px; }
    .suggest-item { padding:8px 12px;font-size:12px;cursor:pointer; }
    .suggest-item:hover { background:var(--gray-50); }
    .att-chip { position:relative; display:inline-flex; align-items:center; gap:4px; border-radius:5px; padding:2px 8px; font-size:10px; cursor:default; user-select:none; }
    .att-chip::after { content:''; position:absolute; top:100%; left:0; right:0; height:6px; }
    .att-chip-actions { display:none; position:absolute; top:calc(100% + 2px); left:0; background:var(--surface); border:1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface)); border-radius:7px; box-shadow:0 3px 10px rgba(0,0,0,.13); padding:4px; gap:2px; z-index:30; white-space:nowrap; align-items:center; min-width:max-content; }
    .att-chip:hover .att-chip-actions, .att-chip:focus-within .att-chip-actions { display:flex; }
    .att-chip-actions:hover { display:flex; }
    .att-action-btn { background:none; border:none; cursor:pointer; padding:4px 10px; border-radius:5px; font-size:12px; white-space:nowrap; }
    .att-action-btn:hover { background:var(--gray-100); }
    .att-action-btn.dl { color:oklch(from #1d4ed8 max(l, var(--text-min-l)) c h); }
    .att-action-btn.view { color:var(--gray-700); }
    .act-sel:focus, .act-input:focus { border-color:var(--orange); box-shadow:var(--shadow-field), var(--ring-field); }
    .act-card { border:1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface)); border-radius:10px; padding:12px 14px; background:var(--surface); cursor:pointer; transition:box-shadow .15s; position:relative; }
    .act-card:hover { box-shadow:0 2px 8px rgba(0,0,0,.08); }
    .act-card.act-card-expanded { border-color:var(--orange-strong); }
    .act-card-title { font-size:12px; font-weight:600; color:var(--gray-800); margin-bottom:2px; }
    .act-body-clamp { font-size:12px; color:var(--gray-500); margin-top:6px; overflow:hidden; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; }
    .act-expand-btn { background:none; border:none; cursor:pointer; font-size:10px; color:var(--orange-text); padding:2px 0; margin-top:4px; font-weight:600; display:inline-flex; align-items:center; gap:4px; }
    .act-type-name { font-size:12px; font-weight:600; color:var(--gray-700); }
    .act-card-body { overflow-wrap:break-word; }
    .act-card-controls { display:flex; gap:4px; align-items:center; flex-shrink:0; margin-top:8px; }
    .act-ctrl-btn { background:none; border:none; cursor:pointer; font-size:12px; padding:2px 6px; border-radius:5px; color:var(--gray-400); line-height:1; }
    .act-ctrl-btn:hover { background:var(--gray-100); color:var(--gray-700); }
    .act-ctrl-btn.del:hover { color:oklch(from #ef4444 max(l, var(--text-min-l)) c h); }
    .task-actions-row { display:flex; gap:6px; margin-top:8px; }
    .btn-task-close { background:var(--gray-50); border:1px solid color-mix(in srgb, #bbf7d0 var(--tint-mix), var(--surface)); color:oklch(from #166534 max(l, var(--text-min-l)) c h); font-size:12px; font-weight:600; padding:4px 10px; border-radius:6px; cursor:pointer; }
    .btn-task-close:hover:not(:disabled) { background:color-mix(in srgb, #dcfce7 var(--tint-mix), var(--surface)); border-color:#86efac; }
    .btn-task-close:disabled { opacity:.5; cursor:default; }
    .btn-task-reopen { background:var(--gray-100); border:1px solid var(--gray-300); color:var(--gray-700); font-size:12px; font-weight:600; padding:4px 10px; border-radius:6px; cursor:pointer; }
    .btn-task-reopen:hover:not(:disabled) { background:color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface)); }
    .btn-task-reopen:disabled { opacity:.5; cursor:default; }
    .hist-item { display:flex; gap:10px; padding:8px 0; border-bottom:1px solid var(--gray-100); font-size:12px; }
  `],
})
export class CrmPartnerDetailComponent implements OnInit, OnDestroy {
  @Input() id!: string;
  private route  = inject(ActivatedRoute);
  private readonly confirmDialog = inject(ConfirmService);
  private zone   = inject(NgZone);
  private cdr    = inject(ChangeDetectorRef);
  private api    = inject(CrmApiService);
  private auth     = inject(AuthService);
  private router   = inject(Router);
  private sanitizer = inject(DomSanitizer);
  private emailOauthListener = inject(EmailOauthListenerService);
  protected settings = inject(AppSettingsService);
  private pbx = inject(PbxService);
  private transloco = inject(TranslocoService);
  private readonly tenantLabels = inject(TenantDefaultLabels);
  private attachmentsApi = inject(EntityAttachmentsApiService);
  private toast = inject(ToastService);
  readonly leadStages = inject(LeadStagesService);
  pendingActivityFiles: File[] = [];
  private locale = inject(LocaleService);

  /** Name in the header: the DWH name of a partner from DWH, else the CRM name. */
  get headerName(): string {
    const p = this.partner;
    if (!p) return '';
    return p.dwh_partner_id ? (p.dwh_company_name || p.company) : p.company;
  }

  // Słowniki z app_settings
  get dictStatuses():  string[] { return this._dictArr('crm_partner_statuses', ['onboarding','active','inactive','churned']); }
  get dictCurrencies(): string[] { return this._dictArr('crm_currencies', ['PLN','EUR','USD','GBP','CHF']); }
  get dictCommBasis(): string[] { return this._dictArr('crm_commission_basis', ['nie_dotyczy','segmenty','rezerwacje','progi_obrotowe']); }
  get dictIndustries(): string[] { return this._dictArr('crm_industries', ['IT','Finance','Transport','Tourism','Healthcare','Retail','Manufacturing','Legal','Education','Other']); }
  get dictTitles():    string[] { return this._dictArr('crm_contact_titles', ['CEO','CFO','CTO','COO','VP','Director','Manager','Specialist','Owner','Other']); }

  // Nowe słowniki (Zadania A, B)
  get currencyOptions(): string[] {
    return this._dictArr('crm_currencies', ['PLN','EUR','USD','GBP','CHF']);
  }

  // Walidacje
  isValidSubdomain(v: string): boolean {
    return /^[a-z0-9]{3,30}$/.test(v || '');
  }
  isValidEmail(v: string): boolean {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v || '');
  }
  onSubdomainInput(event: Event): void {
    const el = event.target as HTMLInputElement;
    // Wymuś małe litery i tylko dozwolone znaki na bieżąco
    el.value = el.value.toLowerCase().replace(/[^a-z0-9]/g, '');
    this.editForm.subdomain = el.value;
  }

  get attachmentsFolderUrl(): string { return this.settings.get('partner_attachments_folder_url') as string || this.settings.get('lead_attachments_folder_url') as string || ''; }

  private _dictArr(key: string, fallback: string[]): string[] {
    try {
      const v = this.settings.get(key);
      if (Array.isArray(v)) return v;
      if (typeof v === 'string') return JSON.parse(v);
    } catch(_) {}
    return fallback;
  }

  partner: Partner | null = null;
  /** Zmienione pola dodatkowe tenanta; puste, dopóki formularz ich nie dotknął. */
  customValues: Record<string, unknown> = {};

  /** Id that both the partner API and the /crm/partners/:id route accept: CRM uuid, else the DWH id. */
  get partnerRouteId(): string {
    return this.partner?.crm_uuid || String(this.partner?.id ?? '');
  }

  calendarEntryOf(activity: any): CalendarEntry | null {
    if (!this.partner) return null;
    return activityCalendarEntry({
      ...activity, source_type: 'partner', source_id: this.partnerRouteId, source_name: this.partner.company,
    });
  }
  loading        = false;
  loadError      = false;
  saving         = false;
  savingActivity = false;
  showNewActivity = false;
  showEdit = false;

  // ── Layout ──────────────────────────────────────────────────────────────────
  leftCollapsed = false;
  toggleLeftPanel(): void { this.leftCollapsed = !this.leftCollapsed; this.cdr.markForCheck(); }

  // ── Zgody marketingowe ────────────────────────────────────────────────────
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

  get consentsDirty(): boolean {
    return this.consents.some(c => this.consentDraft[c.consent_key] !== c.value);
  }

  loadConsents(partnerId: string): void {
    this.consentLoading = true;
    this.cdr.markForCheck();
    forkJoin([
      this.api.getConsentTypes(),
      this.api.getPartnerConsents(partnerId).pipe(catchError(() => of([] as ConsentValue[]))),
    ]).subscribe({
      next: ([types, values]) => {
        this.zone.run(() => {
          const valueMap = new Map(values.map(v => [v.consent_key, v]));
          this.consents = types.map((t: ConsentType) => {
            const stored = valueMap.get(t.key);
            return {
              consent_key:      t.key,
              label:            t.label,
              description:      t.description,
              value:            stored?.value ?? 'no_data',
              updated_at:       stored?.updated_at,
              updated_by_name:  stored?.updated_by_name,
            } as ConsentValue;
          });
          this.consentDraft = Object.fromEntries(this.consents.map(c => [c.consent_key, c.value]));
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

  openWhatsappTab(): void {
    this.midTab = 'whatsapp';
    this.whatsappConvState.forEach(s => { s.replyOpen = false; });
    if (this.whatsappConfigured === null) {
      // Always starts empty — the example number is shown only via the
      // input's placeholder, never prefilled as an editable value, even
      // when the partner has a real phone on file.
      this.whatsappToPhone = '';
      this.api.getWhatsappStatus().subscribe({
        next: status => this.zone.run(() => {
          this.whatsappConfigured    = status.configured && status.enabled;
          this.whatsappDisplayNumber = status.display_phone_number;
          this.cdr.markForCheck();
        }),
        error: () => this.zone.run(() => {
          this.whatsappConfigured = false;
          this.cdr.markForCheck();
        }),
      });
    }
    this.loadWhatsappHistory();
    // Webhook delivery isn't guaranteed instant — poll while this partner is
    // open so an active conversation doesn't require a manual refresh.
    if (!this.whatsappPollInterval) this.whatsappPollInterval = setInterval(() => this.loadWhatsappHistory(), 30_000);
  }

  loadWhatsappHistory(): void {
    if (!this.partner) return;
    this.whatsappHistoryLoading = true;
    this.api.getPartnerWhatsappHistory(this.pid).subscribe({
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
  // is still only used for this one send, never saved to the partner.
  onWhatsappToPhoneBlur(): void {
    this.whatsappToPhone = formatPhoneDisplay(this.whatsappToPhone);
  }

  whatsappErrorCount(): number {
    return (this.whatsappToPhone.trim() && !this.whatsappToPhoneMissingCountryCode ? 0 : 1) + (this.canSendWhatsappContent ? 0 : 1);
  }

  sendWhatsapp(): void {
    if (!this.partner) return;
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
      ? this.api.sendPartnerWhatsappTemplate(this.pid, this.whatsappTemplateSelection!, toPhone)
      : this.api.sendPartnerWhatsapp(this.pid, this.whatsappMessage.trim(), toPhone);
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

  saveConsents(): void {
    if (!this.partner || this.savingConsents || !this.consentsDirty) return;
    const pid = this.partner.crm_uuid || String(this.partner.id!);
    this.savingConsents = true;
    this.cdr.markForCheck();
    const items = Object.entries(this.consentDraft).map(([key, value]) => ({ key, value }));
    this.api.savePartnerConsents(pid, items).subscribe({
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

  // ── Taby środkowej kolumny ───────────────────────────────────────────────────
  openAttachmentSource(file: EntityAttachment): void {
    this.midTab = file.source_category === 'note' ? 'notes' : 'tasks';
    setTimeout(() => document.getElementById('crm-activity-' + file.source_id)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  }

  midTab: 'attachments' | 'all' | 'tasks' | 'notes' | 'calls' | 'meetings' | 'emails' | 'whatsapp' | 'sms' = this.route.snapshot.queryParamMap.keys.some(key => key.startsWith('attachments_')) ? 'attachments' : 'all';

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
    // No live push from ip-pbx.eu for incoming SMS — poll while this partner
    // is open so an active conversation doesn't require a manual refresh.
    if (!this.smsPollInterval) this.smsPollInterval = setInterval(() => this.loadSmsThread(), 30_000);
  }

  loadSmsThread(): void {
    if (!this.partner) return;
    const partnerId = this.partner.id ?? this.partner.crm_id ?? undefined;
    if (partnerId == null) return;
    this.smsLoading = true;
    this.smsThreadError = null;
    this.api.getSmsThreadPartner(partnerId).subscribe({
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
    if (s.expanded) setTimeout(() => this.scrollSmsToBottom(number), 0);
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

  private scrollSmsToBottom(number: string): void {
    const el = document.getElementById(`sms-scroll-partner-${this.smsDomId(number)}`);
    if (el) el.scrollTop = el.scrollHeight;
  }

  sendSmsToConv(conv: SmsConversation): void {
    const state = this.getSmsConvState(conv.number);
    if (!this.partner || state.sending) return;
    if (!this.canEdit || !state.replyMessage.trim()) {
      state.error = this.transloco.translate(this.canEdit ? 'crm.fieldErrors.message' : 'crm.partnerDetail.header.noEditPermission');
      this.cdr.markForCheck();
      return;
    }
    const partnerId = this.partner.id ?? this.partner.crm_id ?? undefined;
    if (partnerId == null) return;
    state.sending = true;
    state.error = null;
    this.cdr.markForCheck();
    this.api.sendPartnerSms(partnerId, state.replyMessage.trim(), conv.number).subscribe({
      next: msg => this.zone.run(() => {
        conv.messages.push(msg);
        state.replyMessage = '';
        state.sending = false;
        this.cdr.markForCheck();
        setTimeout(() => this.scrollSmsToBottom(conv.number), 0);
      }),
      error: (err: any) => this.zone.run(() => {
        state.sending = false;
        state.error = localizedApiErrorMessage(err?.error?.error, this.transloco) || this.transloco.translate('crm.sms.sendFailed');
        this.cdr.markForCheck();
      }),
    });
  }

  // WhatsApp tab — status reflects the tenant's one shared WhatsApp Business
  // number (tenant_whatsapp_config), configured by a super admin.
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
    if (!this.partner) return;
    const s = this.getWhatsappConvState(phone);
    if (!s.replyMessage.trim()) {
      s.replyError = this.transloco.translate('crm.fieldErrors.message');
      this.cdr.markForCheck();
      return;
    }
    s.replySending = true;
    s.replyError   = null;
    this.cdr.markForCheck();
    this.api.sendPartnerWhatsapp(this.pid, s.replyMessage.trim(), phone).subscribe({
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

  history: any[] = [];
  historyLoaded  = false;
  historyLoading = false;
  showHistoryModal = false;
  historySearch    = '';
  // Inline edit aktywności
  expandedActIds   = new Set<number>();
  inlineEditActId: number | null = null;
  inlineEditForm: any = {};
  actDueDatePreset = '';
  actDueDateHour   = '09:00';
  actDueDateOpen   = false;
  actReminderType  = '';
  actReminderAt    = '';
  readonly reminderOptions = [
    { value: '30m_before', labelKey: 'activity.reminders.minutes30Before' },
    { value: '1h_before',  labelKey: 'activity.reminders.hour1Before' },
    { value: 'at_due',     labelKey: 'activity.reminders.atDue' },
    { value: '1d_before',  labelKey: 'activity.reminders.day1Before' },
    { value: '2d_before',  labelKey: 'activity.reminders.days2Before' },
    { value: '3d_before',  labelKey: 'activity.reminders.days3Before' },
    { value: 'custom',     labelKey: 'activity.customDate' },
  ];
  readonly quillModules = { toolbar: [['bold','italic','underline'],['bullet','list'],[{ list:'ordered' }],['link']] };
  submitAttempted = false;
  partnerNipEditError = '';

  /**
   * Zwraca true gdy pole powinno być zablokowane do edycji (read-only z DWH).
   * Logika:
   *  - Zawsze edytowalne gdy brak połączenia z DWH (dwh_partner_id = null)
   *  - Read-only gdy DWH dostarczyło wartość (field_from_dwh = true) — niezależnie od statusu
   */
  isDwhFieldReadOnly(field: string): boolean {
    if (!this.partner) return false;
    if (!this.partner.dwh_partner_id) return false;
    return !!(this.partner as any)[field + '_from_dwh'];
  }

  validatePartnerNip(): void {
    const val = (this.editForm.nip || '').trim().toUpperCase();
    if (!val) { this.partnerNipEditError = this.transloco.translate('crm.partnerDetail.nip.required'); return; }
    const cc = val.slice(0, 2);
    const digits = val.slice(2);
    if (!/^[A-Z]{2}$/.test(cc)) { this.partnerNipEditError = this.transloco.translate('crm.partnerDetail.nip.countryCodeRequired'); return; }
    if (cc === 'PL' && !/^\d{10}$/.test(digits)) { this.partnerNipEditError = this.transloco.translate('crm.partnerDetail.nip.plTenDigits'); return; }
    if (cc !== 'PL' && digits.length === 0) { this.partnerNipEditError = this.transloco.translate('crm.partnerDetail.nip.numberRequired'); return; }
    this.partnerNipEditError = '';
  }
  editForm: any  = {};

  extraContacts: LeadContact[] = [];

  addExtraContact(): void {
    this.extraContacts.push({ contact_name: null, contact_title: null, email: null, phone: null });
  }

  removeExtraContact(index: number): void {
    this.extraContacts.splice(index, 1);
  }

  private isContactEmpty(contact: LeadContact): boolean {
    return !contact.contact_name && !contact.email && !contact.phone;
  }

  actForm: any   = { type: 'note', title: '', body: '', activity_at: '', duration_min: null, meeting_location: '', participantList: [] as string[], opp_value: null, opp_currency: 'PLN', opp_status: 'new', opp_due_date: '', assigned_to: '' };
  actEditForm: any = { type: 'note', title: '', body: '', activity_at: '', duration_min: null, meeting_location: '', participants: '', opp_value: null, opp_currency: 'PLN', opp_status: 'new', opp_due_date: '', assigned_to: '' };
  editingActId: number | null = null;
  closingActId: number | null = null;
  closeComment = '';
  allSuggestions: { email: string; name: string }[] = [];
  filteredSuggestions: { email: string; name: string }[] = [];
  participantQuery = '';
  crmUsers: CrmUser[] = [];
  partnerGroups: PartnerGroup[] = [];

  // Powiązane dokumenty
  linkedDocs: LinkedDocument[] = [];
  showDocPicker = false;
  linkDocError  = '';
  docSearch     = '';
  docResults: any[] = [];
  docSearching  = false;
  private docSearchTimer: any;

  // ── Gmail ────────────────────────────────────────────────────────────────────
  showEmailModal      = false;  // kept for compat
  showEmailCompose    = false;
  expandedEmailId: number | null = null;
  showReplyInline     = false;
  inlineReplyForm: any = { subject: '', body: '', recipientList: [] as string[], ccList: [] as string[], threadId: '', inReplyTo: '', references: '' };
  inlineReplyRecipientQuery = '';
  inlineReplyCcQuery        = '';
  inlineReplySending        = false;
  inlineReplyError          = '';
  inlineReplyAttachments: File[] = [];
  sendingEmail        = false;
  emailError          = '';
  emailForm: any      = { recipientList: [] as string[], ccList: [] as string[], subject: '', body: '', threadId: '', inReplyTo: '', references: '' };
  recipientQuery      = '';
  ccQuery             = '';
  emailAttachments: File[] = [];
  emailTemplates: any[] = [];
  threadMessages: any[] = [];
  // Whether the CURRENT user owns the open thread's mailbox (only the owner
  // can reply in-thread — Gmail threads live in one Google account). Defaults
  // true so training mode / non-Gmail providers (still shared in Phase 1) work
  // as before.
  threadCanReply = true;
  threadOwnerEmail: string | null = null;
  threadUnavailableReason: string | null = null;
  loadingThread       = false;
  openThreadId        = '';
  selectedEmailActivity: any = null;
  panelThreadMessages: any[] = [];
  panelLoadingThread  = false;
  // Sales data (DWH)
  partnerSalesKpi: any = null;
  partnerSalesProducts: any[] = [];
  salesDataLoading = false;
  salesPeriod = 'ytd';
  // Churn risk
  churnData: ChurnPartner | null = null;
  churnLoading = false;
  readonly currentYear = new Date().getFullYear();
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

  canReplyToActivity(a: any): boolean {
    return this.emailConnected && (a.email_provider || 'gmail') === this.emailProviderKey;
  }

  downloadingAttachment = '';
  drivePickerLoading  = false;
  driveNeedsReauth    = false;
  recipientSuggestions: { email: string; name: string }[] = [];
  ccSuggestions:        { email: string; name: string }[] = [];
  showRecipientSug      = false;
  showCcSug             = false;
  showMsgModal    = false;
  msgModalMsg: any = null;
  msgModalReply   = false;
  msgModalForm: any = { subject: '', body: '', recipientList: [] as string[], ccList: [] as string[], threadId: '', inReplyTo: '', references: '' };
  msgModalRecipientQuery = '';
  msgModalCcQuery        = '';
  msgModalSending        = false;
  msgModalError          = '';
  msgModalAttachments: File[] = [];

  get emailActivities(): any[] {
    const all = (this.partner?.activities || [])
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

  private markActivityRead(activityId: number): void {
    const act = (this.partner?.activities || []).find((a: any) => a.id === activityId);
    if (act && !act.is_read) { act.is_read = true; this.cdr.markForCheck(); }
  }

  private markThreadRead(threadId: string): void {
    let changed = false;
    for (const act of (this.partner?.activities || [])) {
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

  get newEmailCount(): number {
    return (this.partner?.activities || []).filter(
      (a: any) => a.type === 'email' && !a.is_read
    ).length;
  }

  get emailActivityCount(): number {
    return this.newEmailCount;
  }

  readonly onboardingSteps = [
    'partnerDetail.onboarding.steps.contractSigned',
    'partnerDetail.onboarding.steps.systemSetup',
    'partnerDetail.onboarding.steps.userTraining',
    'partnerDetail.onboarding.steps.ready',
  ];
  activeStep = 0;
  // Tasks
  tasks: OnboardingTask[] = [];
  tasksByStep: Record<number, OnboardingTask[]> = { 0:[], 1:[], 2:[], 3:[] };
  showTaskForm = false;
  taskFormStep = 0;
  savingTask   = false;
  taskSubmitted = false;
  actSubmitted = false;
  inlineEditSubmitted = false;
  emailSubmitted = false;
  inlineReplySubmitted = false;
  msgReplySubmitted = false;
  whatsappSubmitted = false;

  explainNoPermission(): void {
    this.toast.info(this.transloco.translate('crm.partnerDetail.header.noEditPermission'));
  }
  editingTaskId: number | null = null;
  taskForm: any = { type: 'task', title: '', body: '', assigned_to: '', due_date: '' };
  taskEditForm: any = { type: 'task', title: '', body: '', assigned_to: '', due_date: '' };

  get isManager() {
    const u = this.auth.user();
    return u?.is_admin || u?.crm_role === 'sales_manager';
  }

  get canEdit(): boolean {
    if (!this.partner) return false;
    if (this.isManager) return true;
    const u = this.auth.user();
    return this.partner.manager_id === u?.id;
  }

  get pid(): string | number { return this.partner?.crm_id || this.partner?.id || ''; }

  // ── Dokumenty powiązane ──────────────────────────────────────────
  loadLinkedDocs(id: number | string): void {
    this.api.getPartnerDocuments(id).subscribe({
      next: docs => this.zone.run(() => { this.linkedDocs = docs; this.cdr.markForCheck(); }),
      error: () => {},
    });
  }

  isLinked(docId: string): boolean {
    return this.linkedDocs.some(d => d.document_id === docId);
  }

  toggleLinkDoc(doc: any): void {
    if (!this.partner) return;
    if (doc._access === 'read') return;
    this.linkDocError = '';
    if (this.isLinked(doc.id)) {
      this.api.unlinkPartnerDocument(this.pid, doc.id).subscribe({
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
      this.api.linkPartnerDocument(this.pid, doc.id).subscribe({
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
    if (!this.partner) return;
    this.confirmDialog.ask(this.transloco.translate('crm.documents.unlinkConfirm'), { danger: true }).then(ok => {
      if (!ok) return;
      this.api.unlinkPartnerDocument(this.pid, d.document_id).subscribe({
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

  get sortedActivities(): any[] {
    return [...(this.partner?.activities || [])]
      .filter(a => a.type !== 'email')
      .sort((a, b) => {
        const ta = a.activity_at ? new Date(a.activity_at).getTime() : 0;
        const tb = b.activity_at ? new Date(b.activity_at).getTime() : 0;
        return tb - ta;
      });
  }

  get filteredActivities(): any[] {
    const all = this.sortedActivities;
    switch (this.midTab) {
      case 'tasks':    return all.filter(a => a.type === 'task');
      case 'notes':    return all.filter(a => a.type === 'note' || a.type === 'training' || a.type === 'qbr' || a.type === 'opportunity');
      case 'calls':    return all.filter(a => a.type === 'call');
      case 'meetings': return all.filter(a => a.type === 'meeting');
      default:         return all;
    }
  }

  get filteredHistory(): any[] {
    if (!this.historySearch.trim()) return this.history;
    const q = this.historySearch.toLowerCase();
    return this.history.filter(h =>
      (this.histLabel(h) || '').toLowerCase().includes(q) ||
      (h.user_name || '').toLowerCase().includes(q)
    );
  }

  get computedDueDatePresets(): { value: string; label: string }[] {
    const now = new Date();
    const dayMonth = new Intl.DateTimeFormat(this.locale.activeLocale(), { day: '2-digit', month: '2-digit' });
    const toDay = (d: Date) => dayMonth.format(d);
    const preset = (key: string, params: Record<string, string | number>) =>
      this.transloco.translate('crm.partnerDetail.activity.dueDate.' + key, params);
    const addDays = (n: number) => { const d = new Date(now); d.setDate(d.getDate() + n); return d; };
    const nextBd = (from: Date) => {
      let d = new Date(from); d.setDate(d.getDate() + 1);
      while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
      return d;
    };
    const today = now; const tomorrow = addDays(1);
    const bd1 = nextBd(now); const bd2 = nextBd(bd1); const bd3 = nextBd(bd2);
    return [
      { value: 'today',    label: preset('today',    { date: toDay(today) }) },
      { value: 'tomorrow', label: preset('tomorrow', { date: toDay(tomorrow) }) },
      { value: 'bd1',      label: preset('businessDays', { count: 1, date: toDay(bd1) }) },
      { value: 'bd2',      label: preset('businessDays', { count: 2, date: toDay(bd2) }) },
      { value: 'bd3',      label: preset('businessDays', { count: 3, date: toDay(bd3) }) },
    ];
  }

  get actDueDateSelectedLabel(): string {
    if (!this.actForm.activity_at) return '';
    const d = new Date(this.actForm.activity_at);
    return `${d.getDate().toString().padStart(2,'0')}.${(d.getMonth()+1).toString().padStart(2,'0')}.${d.getFullYear()} ${d.getHours().toString().padStart(2,'0')}:${d.getMinutes().toString().padStart(2,'0')}`;
  }

  isActExpanded(id: number): boolean { return this.expandedActIds.has(id); }
  toggleActExpand(id: number): void {
    if (this.expandedActIds.has(id)) this.expandedActIds.delete(id);
    else this.expandedActIds.add(id);
    this.cdr.markForCheck();
  }

  startInlineEdit(a: any): void {
    this.inlineEditSubmitted = false;
    this.inlineEditActId = a.id;
    this.inlineEditForm  = {
      title:         a.title         || '',
      body:          a.body          || '',
      activity_at:   a.activity_at ? this.toLocalDT(a.activity_at) : '',
      assigned_to:   a.assigned_to   || '',
      reminder_type: a.reminder_type || '',
      opp_value:     a.opp_value     ?? '',
      opp_currency:  a.opp_currency  || 'PLN',
      opp_status:    a.opp_status    || 'new',
      opp_due_date:  a.opp_due_date  || '',
    };
    this.expandedActIds.add(a.id);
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
    if (!this.partner) return;
    if (!this.inlineEditForm.title?.trim()) {
      this.inlineEditSubmitted = true;
      this.cdr.markForCheck();
      return;
    }
    this.inlineEditSubmitted = false;
    this.savingActivity = true;
    const payload: any = {
      title:         this.inlineEditForm.title,
      body:          this.inlineEditForm.body || null,
      activity_at:   this.toUtcISO(this.inlineEditForm.activity_at),
      assigned_to:   this.inlineEditForm.assigned_to || null,
      reminder_type: this.inlineEditForm.reminder_type || null,
    };
    if (a.type === 'opportunity') {
      payload.opp_value    = this.inlineEditForm.opp_value != null && this.inlineEditForm.opp_value !== '' ? +this.inlineEditForm.opp_value : null;
      payload.opp_currency = this.inlineEditForm.opp_currency || 'PLN';
      payload.opp_status   = this.inlineEditForm.opp_status || 'new';
      payload.opp_due_date = this.inlineEditForm.opp_due_date || null;
    }
    this.api.updatePartnerActivity(this.pid, a.id, payload).subscribe({
      next: updated => this.zone.run(() => {
        if (this.partner)
          this.partner = { ...this.partner, activities: (this.partner.activities || []).map(x => x.id === a.id ? { ...x, ...updated } : x) };
        this.inlineEditActId = null;
        this.savingActivity  = false;
        this.cdr.markForCheck();
      }),
      error: () => this.zone.run(() => { this.savingActivity = false; this.cdr.markForCheck(); }),
    });
  }

  closeActivity(a: any): void {
    if (!this.partner || this.savingActivity) return;
    this.savingActivity = true;
    this.cdr.markForCheck();
    this.api.updatePartnerActivity(this.pid, a.id, { status: 'closed' }).subscribe({
      next: updated => this.zone.run(() => {
        if (this.partner)
          this.partner = { ...this.partner, activities: (this.partner.activities || []).map(x => x.id === a.id ? { ...x, ...updated } : x) };
        this.savingActivity = false;
        this.cdr.markForCheck();
      }),
      error: () => this.zone.run(() => { this.savingActivity = false; this.cdr.markForCheck(); }),
    });
  }

  reopenActivity(a: any): void {
    if (!this.partner || this.savingActivity) return;
    this.savingActivity = true;
    this.cdr.markForCheck();
    this.api.updatePartnerActivity(this.pid, a.id, { status: 'new' }).subscribe({
      next: updated => this.zone.run(() => {
        if (this.partner)
          this.partner = { ...this.partner, activities: (this.partner.activities || []).map(x => x.id === a.id ? { ...x, ...updated } : x) };
        this.savingActivity = false;
        this.cdr.markForCheck();
      }),
      error: () => this.zone.run(() => { this.savingActivity = false; this.cdr.markForCheck(); }),
    });
  }

  selectDueDatePreset(preset: string): void {
    this.actDueDatePreset = preset;
    this.applyDueDatePreset();
  }

  applyDueDatePreset(): void {
    const now = new Date();
    const addDays = (n: number) => { const d = new Date(now); d.setDate(d.getDate() + n); return d; };
    const nextBd = (from: Date) => {
      let d = new Date(from); d.setDate(d.getDate() + 1);
      while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
      return d;
    };
    const targets: Record<string, Date> = {
      today: now, tomorrow: addDays(1),
      bd1: nextBd(now), bd2: nextBd(nextBd(now)), bd3: nextBd(nextBd(nextBd(now))),
    };
    const t = targets[this.actDueDatePreset];
    if (!t) return;
    const [h, m] = this.actDueDateHour.split(':').map(Number);
    t.setHours(h, m, 0, 0);
    const pad = (n: number) => String(n).padStart(2, '0');
    this.actForm.activity_at = `${t.getFullYear()}-${pad(t.getMonth()+1)}-${pad(t.getDate())}T${pad(h)}:${pad(m)}`;
    this.cdr.markForCheck();
  }

  setActDueDateHour(h: string): void {
    this.actDueDateHour = h;
    if (this.actDueDatePreset) this.applyDueDatePreset();
  }

  clearDueDate(): void {
    this.actDueDatePreset = '';
    this.actForm.activity_at = '';
    this.cdr.markForCheck();
  }

  private toLocalDT(utcIso: string): string {
    if (!utcIso) return '';
    const d = new Date(utcIso);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  private toUtcISO(local: string): string | null {
    if (!local) return null;
    return new Date(local).toISOString();
  }

  get activeOpps(): any[] {
    return (this.partner?.all_opportunities || [])
      .filter((o: any) => o.opp_status !== 'closed')
      .sort((a: any, b: any) => (b.opp_value || 0) - (a.opp_value || 0));
  }

  oppStatusLabel(s: string | null): string {
    const known = ['new', 'in_progress', 'closed'];
    return s && known.includes(s) ? this.transloco.translate('crm.partnerDetail.opportunities.statuses.' + s) : s || '—';
  }

  get openTasksCount(): number {
    return this.tasks.filter(t => !t.done).length;
  }

  get hasOpenTasks(): boolean {
    return this.openTasksCount > 0;
  }

  get adoptionPct() {
    if (!this.partner?.license_count) return 0;
    return Math.round(((this.partner.active_users || 0) / this.partner.license_count) * 100);
  }

  private emailPollInterval: any = null;
  private smsPollInterval: any = null;
  private whatsappPollInterval: any = null;
  private emailOauthSub: Subscription | null = null;
  debugProcessing        = false;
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
      if (this.pendingEmailComposeThreadId !== null) {
        const threadId = this.pendingEmailComposeThreadId || undefined;
        this.pendingEmailComposeThreadId = null;
        this.openEmailCompose(threadId);
      }
    });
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

  ngOnInit() {
    const rawId = this.id || this.route.snapshot.paramMap.get('id') || '';
    if (!rawId) { this.loadError = true; return; }
    this.loadPartner(rawId);
    this.loadLinkedDocs(rawId);
    this.loadSuggestions(rawId);
    this.api.getGroups().subscribe({ next: g => { this.zone.run(() => { this.partnerGroups = g; this.cdr.markForCheck(); }); }, error: () => {} });
    this.api.getCrmUsers().subscribe({ next: u => { this.zone.run(() => { this.crmUsers = u; this.cdr.markForCheck(); }); }, error: () => {} });
    this.loadEmailStatus();
    this.emailOauthSub = this.emailOauthListener.result$.subscribe(status => this.onEmailOauthResult(status));
  }

  ngOnDestroy(): void {
    this.emailOauthSub?.unsubscribe();
    if (this.emailPollInterval)    { clearInterval(this.emailPollInterval);    this.emailPollInterval = null; }
    if (this.smsPollInterval)      { clearInterval(this.smsPollInterval);      this.smsPollInterval = null; }
    if (this.whatsappPollInterval) { clearInterval(this.whatsappPollInterval); this.whatsappPollInterval = null; }
  }

  private loadPartnerSalesData(p: any): void {
    if (!p.dwh_partner_id) return;
    this.salesDataLoading = true;
    this.cdr.markForCheck();
    const { from, to } = getMonthRange(this.salesPeriod);
    this.api.getPartnersReport({ partner_id: p.dwh_partner_id, period_from: from, period_to: to }).subscribe({
      next: (r: any) => this.zone.run(() => {
        // by_partner[0] gives individual partner data; kpi is the aggregate for the filtered set
        const row = r?.by_partner?.find((x: any) => x.partner_id === p.dwh_partner_id) ?? r?.by_partner?.[0] ?? r?.kpi ?? null;
        this.partnerSalesKpi = row;
        this.partnerSalesProducts = r?.by_product ?? [];
        this.salesDataLoading = false;
        this.cdr.markForCheck();
      }),
      error: () => this.zone.run(() => { this.salesDataLoading = false; this.cdr.markForCheck(); }),
    });
  }

  onSalesPeriodChange(): void {
    if (this.partner?.dwh_partner_id) this.loadPartnerSalesData(this.partner);
  }

  get salesProductsMax(): number {
    return Math.max(1, ...this.partnerSalesProducts.map((p: any) => p.gross_turnover_pln || 0));
  }

  private loadChurnData(partnerId: string): void {
    this.churnLoading = true;
    this.churnData = null;
    this.cdr.markForCheck();
    this.api.getChurnData({ partner_id: partnerId }).subscribe({
      next: ({ rows }) => this.zone.run(() => {
        this.churnData = rows[0] ?? null;
        this.churnLoading = false;
        this.cdr.markForCheck();
      }),
      error: () => this.zone.run(() => { this.churnLoading = false; this.cdr.markForCheck(); }),
    });
  }

  churnRiskLabel(level: string): string {
    const known = ['critical', 'high', 'medium', 'low'];
    return known.includes(level) ? this.transloco.translate('crm.partnerDetail.churn.levels.' + level) : level;
  }

  private loadSuggestions(partnerId: number | string): void {
    this.api.getContactSuggestions(undefined, partnerId).subscribe({
      next: s => { this.allSuggestions = s; },
      error: () => {},
    });
  }

  loadPartner(numId?: number | string) {
    const id = numId ?? this.id;
    if (!id) return;
    this.loading = true;
    this.loadError = false;
    this.partner = null;
    if (this.emailPollInterval)    { clearInterval(this.emailPollInterval);    this.emailPollInterval = null; }
    if (this.smsPollInterval)      { clearInterval(this.smsPollInterval);      this.smsPollInterval = null; }
    if (this.whatsappPollInterval) { clearInterval(this.whatsappPollInterval); this.whatsappPollInterval = null; }
    this.api.getPartner(id).pipe(
      finalize(() => { this.zone.run(() => { this.loading = false; this.cdr.markForCheck(); }); })
    ).subscribe({
      next: p  => {
        this.zone.run(() => {
          this.partner = p;
          this.activeStep = p.onboarding_step || 0;
          this.cdr.markForCheck();
          if (p.status === 'onboarding') this.loadTasks(p.crm_id || p.id!);
          if (p.dwh_partner_id) { this.loadPartnerSalesData(p); this.loadChurnData(String(p.id!)); }
          this.loadConsents(p.crm_uuid || String(p.id!));
          this.loadHistory();
          this.emailPollInterval = setInterval(() => this.refreshEmailActivities(), 30_000);
        });
      },
      error: () => { this.zone.run(() => { this.loadError = true; this.cdr.markForCheck(); }); },
    });
  }

  refreshEmailActivities(): void {
    if (!this.partner) return;
    this.api.getPartner(this.pid).subscribe({
      next: (fresh: any) => this.zone.run(() => {
        if (!this.partner) return;
        this.partner = { ...this.partner, activities: fresh.activities || [] };
        this.cdr.markForCheck();
      }),
      error: () => {},
    });
  }

  makePartnerCall(): void {
    if (!this.partner) return;
    const phones: { label: string; number: string }[] = [];
    if (this.partner.phone)         phones.push({ label: this.transloco.translate('crm.partnerDetail.calls.contactNumber', { phone: formatPhoneDisplay(this.partner.phone) }), number: this.partner.phone });
    if (this.partner.billing_phone) phones.push({ label: this.transloco.translate('crm.partnerDetail.calls.billingNumber', { phone: formatPhoneDisplay(this.partner.billing_phone) }), number: this.partner.billing_phone });
    if (this.partner.agent_phone)   phones.push({ label: this.transloco.translate('crm.partnerDetail.calls.agentNumber', { phone: formatPhoneDisplay(this.partner.agent_phone) }), number: this.partner.agent_phone });
    if (!phones.length) return;
    this.pbx.initiate(phones[0].number, {
      entityType:  'partner',
      // crm_id (crm_partners.id, a UUID) must win over id — for DWH-linked
      // partners `id` here is the numeric dwh_partner_id, not a valid UUID,
      // and pbx/call-log's partner_id validation rejects anything else.
      // Same precedence as the `pid` getter elsewhere in this component.
      entityId:    this.partner.crm_id ?? this.partner.id ?? undefined,
      nip:         this.partner.dwh_nip ?? this.partner.nip ?? null,
      companyName: this.partner.dwh_company_name ?? this.partner.company ?? null,
      city:        this.partner.billing_city ?? null,
    }, phones.length > 1 ? phones : undefined);
  }

  openEdit() {
    if (!this.partner) return;
    this.editForm = {
      company:               this.partner.company,
      status:                this.partner.status,
      nip:                   this.partner.nip || '',
      address:               (this.partner as any).address || '',
      industry:              this.partner.industry || '',
      contact_name:          this.partner.contact_name || '',
      contact_title:         this.partner.contact_title || '',
      email:                 this.partner.email || '',
      phone:                 this.partner.phone || '',
      billing_contact_name:  this.partner.billing_contact_name || '',
      billing_contact_title: this.partner.billing_contact_title || '',
      billing_email:         this.partner.billing_email || '',
      billing_phone:         this.partner.billing_phone || '',
      credit_limit_value:    this.partner.credit_limit_value ?? null,
      credit_limit_currency: this.partner.credit_limit_currency || 'PLN',
      deposit_value:         this.partner.deposit_value ?? null,
      deposit_currency:      this.partner.deposit_currency || 'PLN',
      deposit_date_in:       this.isoToDateInput(this.partner.deposit_date_in),
      deposit_date_out:      this.isoToDateInput(this.partner.deposit_date_out),
      commission_value:      this.partner.commission_value ?? null,
      commission_basis:      this.partner.commission_basis || 'nie_dotyczy',
      manager_id:            this.partner.manager_id || '',
      group_id:              this.partner.group_id || '',
      contract_signed:       this.isoToDateInput(this.partner.contract_signed),
      contract_expires:      this.isoToDateInput(this.partner.contract_expires),
      contract_value:        this.partner.contract_value ?? null,
      annual_turnover_currency: this.partner.annual_turnover_currency || 'PLN',
      online_pct:               this.partner.online_pct != null ? String(this.partner.online_pct) : '',
      active_users:          this.partner.active_users ?? null,
      tagsStr:               (this.partner.tags || []).join(', '),
      notes:                 this.partner.notes || '',
      website:               this.partner.website || '',
      source:                this.partner.source || '',
      first_contact_date:    this.isoToDateInput(this.partner.first_contact_date),
      // DWH-fillable fields — inicjalizowane zawsze (edytowalne lub read-only zależnie od isDwhFieldReadOnly)
      subdomain:             this.partner.subdomain || '',
      language:              this.partner.language || '',
      partner_currency:      this.partner.partner_currency || '',
      country:               this.partner.country || '',
      billing_address:       this.partner.billing_address || '',
      billing_zip:           this.partner.billing_zip || '',
      billing_city:          this.partner.billing_city || '',
      billing_country:       this.partner.billing_country || '',
      billing_email_address: this.partner.billing_email_address || '',
      admin_first_name:      this.partner.admin_first_name || '',
      admin_last_name:       this.partner.admin_last_name || '',
      admin_email:           this.partner.admin_email || '',
      // DWH Partner ID (edytowalny przez managerów)
      dwh_partner_id:        this.partner.dwh_partner_id || '',
    };
    this.submitAttempted = false;
    this.extraContacts = (this.partner.extra_contacts || []).map(ec => ({
      id:            ec.id,
      contact_name:  ec.contact_name  || null,
      contact_title: ec.contact_title || null,
      email:         ec.email         || null,
      phone:         ec.phone         || null,
    }));
    if (this.extraContacts.length === 0) this.addExtraContact();
    // Zawsze ładuj listę użytkowników przy otwarciu (manager i salesperson)
    if (!this.crmUsers.length) {
      this.api.getCrmUsers().subscribe({
        next: u => { this.zone.run(() => { this.crmUsers = u; this.cdr.markForCheck(); }); },
        error: () => {},
      });
    }
    this.customValues = {};
    this.showEdit = true;
  }

  savePartner() {
    this.submitAttempted = true;
    if (!this.editForm.company) return;
    if (!this.partner) return;

    const isDwhLinked = !!(this.partner as any)?.dwh_partner_id;
    // Walidacja NIP tylko dla partnerów bez DWH
    if (!isDwhLinked) {
      this.validatePartnerNip();
      if (this.partnerNipEditError) return;
    }

    this.saving = true;
    const payload: Partial<Partner> = {
      company:               this.editForm.company,
      status:                this.editForm.status,
      // NIP wysyłamy tylko dla partnerów bez DWH (dla DWH-linked NIP jest read-only kopią z DWH)
      ...(isDwhLinked ? {} : { nip: this.editForm.nip ? this.editForm.nip.trim().toUpperCase() : null }),
      industry:              this.editForm.industry || null,
      contact_name:          this.editForm.contact_name || null,
      contact_title:         this.editForm.contact_title || null,
      email:                 this.editForm.email || null,
      phone:                 this.editForm.phone || null,
      billing_contact_name:  this.editForm.billing_contact_name || null,
      billing_contact_title: this.editForm.billing_contact_title || null,
      billing_email:         this.editForm.billing_email || null,
      billing_phone:         this.editForm.billing_phone || null,
      credit_limit_value:    this.editForm.credit_limit_value != null && this.editForm.credit_limit_value !== '' ? +this.editForm.credit_limit_value : null,
      credit_limit_currency: this.editForm.credit_limit_currency || 'PLN',
      deposit_value:         this.editForm.deposit_value != null && this.editForm.deposit_value !== '' ? +this.editForm.deposit_value : null,
      deposit_currency:      this.editForm.deposit_currency || 'PLN',
      deposit_date_in:       this.editForm.deposit_date_in || null,
      deposit_date_out:      this.editForm.deposit_date_out || null,
      commission_value:      this.editForm.commission_value != null && this.editForm.commission_value !== '' ? +this.editForm.commission_value : null,
      commission_basis:      this.editForm.commission_basis || 'nie_dotyczy',
      manager_id:            this.editForm.manager_id || null,
      group_id:              this.editForm.group_id && this.editForm.group_id !== '' ? +this.editForm.group_id : null,
      contract_signed:       this.editForm.contract_signed || null,
      contract_expires:      this.editForm.contract_expires || null,
      contract_value:        this.editForm.contract_value != null && this.editForm.contract_value !== '' ? +this.editForm.contract_value : null,
      annual_turnover_currency: this.editForm.annual_turnover_currency || 'PLN',
      online_pct:               this.editForm.online_pct !== '' && this.editForm.online_pct != null ? +this.editForm.online_pct : null,
      active_users:          this.editForm.active_users != null && this.editForm.active_users !== '' ? +this.editForm.active_users : null,
      tags:                  this.editForm.tagsStr ? this.editForm.tagsStr.split(',').map((t: string) => t.trim()).filter(Boolean) : [],
      notes:                 this.editForm.notes || null,
      website:               this.editForm.website || null,
      source:                this.editForm.source || null,
      first_contact_date:    this.editForm.first_contact_date || null,
      // DWH Partner ID (tylko managerzy)
      ...(this.isManager ? { dwh_partner_id: this.editForm.dwh_partner_id !== '' && this.editForm.dwh_partner_id != null ? +this.editForm.dwh_partner_id : null } : {}),
      // DWH-fillable fields: wysyłamy tylko gdy pole NIE jest zablokowane przez DWH
      // Zasada: jeśli isDwhFieldReadOnly → pomijamy (wartość pochodzi z DWH, nie zapisujemy nad nią)
      ...(this.isDwhFieldReadOnly('subdomain')             ? {} : { subdomain:             this.editForm.subdomain             || null }),
      ...(this.isDwhFieldReadOnly('language')              ? {} : { language:              this.editForm.language              || null }),
      ...(this.isDwhFieldReadOnly('partner_currency')      ? {} : { partner_currency:      this.editForm.partner_currency      || null }),
      ...(this.isDwhFieldReadOnly('country')               ? {} : { country:               this.editForm.country               || null }),
      ...(this.isDwhFieldReadOnly('billing_address')       ? {} : { billing_address:       this.editForm.billing_address       || null }),
      ...(this.isDwhFieldReadOnly('billing_zip')           ? {} : { billing_zip:           this.editForm.billing_zip           || null }),
      ...(this.isDwhFieldReadOnly('billing_city')          ? {} : { billing_city:          this.editForm.billing_city          || null }),
      ...(this.isDwhFieldReadOnly('billing_country')       ? {} : { billing_country:       this.editForm.billing_country       || null }),
      ...(this.isDwhFieldReadOnly('billing_email_address') ? {} : { billing_email_address: this.editForm.billing_email_address || null }),
      ...(this.isDwhFieldReadOnly('admin_first_name')      ? {} : { admin_first_name:      this.editForm.admin_first_name      || null }),
      ...(this.isDwhFieldReadOnly('admin_last_name')       ? {} : { admin_last_name:       this.editForm.admin_last_name       || null }),
      ...(this.isDwhFieldReadOnly('admin_email')           ? {} : { admin_email:           this.editForm.admin_email           || null }),
      // Puste = formularz nie dotknął pól dodatkowych; backend pomija wtedy kolumnę.
      ...(Object.keys(this.customValues).length ? { custom_values: this.customValues } : {}),
    };
    const partnerId = this.pid;
    const extraContacts = this.extraContacts.filter(contact => !this.isContactEmpty(contact));
    this.api.updatePartner(partnerId, payload).subscribe({
      next: () => {
        // Contacts are saved before the reload so the GET below already returns the stored rows.
        // A failed contact save must not block the reload — the partner itself is already saved.
        // Przeładuj pełne dane partnera przez GET /:id (z COALESCE + _from_dwh flagami z DWH JOIN).
        // Nie używamy wyniku PATCH bezpośrednio — nie zawiera pól DWH.
        this.api.savePartnerContacts(partnerId, extraContacts).pipe(
          catchError(() => {
            this.toast.error(this.transloco.translate('crm.partnerDetail.edit.contactsSaveFailed'));
            return of(null);
          }),
          switchMap(() => this.api.getPartner(partnerId)),
        ).subscribe({
          next: full => {
            this.zone.run(() => {
              this.partner = { ...full, activities: this.partner?.activities ?? full.activities };
              this.saving = false;
              this.customValues = {};
              this.showEdit = false;
              this.historyLoaded = false;
              this.loadHistory();
              this.cdr.markForCheck();
            });
          },
          error: () => {
            // Fallback — chociaż odśwież stronę
            this.zone.run(() => {
              this.saving = false;
              this.showEdit = false;
              this.loadPartner(partnerId);
              this.cdr.markForCheck();
            });
          },
        });
      },
      error: (err) => {
        this.zone.run(() => {
          this.saving = false;
          const msg = localizedApiErrorMessage(err?.error?.error, this.transloco) || this.transloco.translate('crm.partnerDetail.edit.saveFailed');
          if (msg) this.toast.error(msg);
          this.cdr.markForCheck();
        });
      },
    });
  }

  loadTasks(partnerId: number | string): void {
    this.api.getOnboardingTasks(partnerId).subscribe({
      next: tasks => {
        this.zone.run(() => {
          this.tasks = tasks;
          this.tasksByStep = { 0:[], 1:[], 2:[], 3:[] };
          tasks.forEach(t => { if (this.tasksByStep[t.step]) this.tasksByStep[t.step].push(t); });
          this.cdr.markForCheck();
        });
      },
      error: () => {},
    });
  }

  selectStep(i: number): void {
    this.activeStep = i;
    this.showTaskForm = false;
    this.editingTaskId = null;
    this.cdr.markForCheck();
  }

  doneCount(step: number): number {
    return (this.tasksByStep[step] || []).filter(t => t.done).length;
  }

  allTasksDone(step: number): boolean {
    const tasks = this.tasksByStep[step] || [];
    return tasks.length === 0 || tasks.every(t => t.done);
  }

  isOverdue(t: OnboardingTask): boolean {
    if (!t.due_date || t.done) return false;
    return new Date(t.due_date) < new Date(new Date().toDateString());
  }

  taskIcon(type: string): string {
    return { task:'check-circle', call:'phone', email:'mail', meeting:'handshake', note:'note', doc_sent:'file', training:'graduation' }[type] || 'check-circle';
  }

  openAddTask(): void {
    this.taskFormStep  = this.activeStep;
    this.taskForm      = { type: 'task', title: '', body: '', assigned_to: '', due_date: '' };
    this.showTaskForm  = true;
    this.taskSubmitted = false;
    this.editingTaskId = null;
    if (!this.crmUsers.length && this.partner) {
      this.api.getCrmUsers().subscribe({ next: u => { this.zone.run(() => { this.crmUsers = u; this.cdr.markForCheck(); }); }, error: () => {} });
    }
    this.cdr.markForCheck();
  }

  cancelTaskForm(): void { this.showTaskForm = false; this.cdr.markForCheck(); }

  saveTask(): void {
    if (!this.partner) return;
    if (!this.taskForm.title?.trim()) {
      this.taskSubmitted = true;
      this.cdr.markForCheck();
      return;
    }
    this.taskSubmitted = false;
    this.savingTask = true;
    const payload = {
      step:        this.activeStep,
      title:       this.taskForm.title,
      body:        this.taskForm.body || null,
      type:        this.taskForm.type || 'task',
      assigned_to: this.taskForm.assigned_to || null,
      due_date:    this.taskForm.due_date || null,
    };
    this.api.createOnboardingTask(this.pid, payload).subscribe({
      next: task => {
        this.zone.run(() => {
          if (!this.tasksByStep[task.step]) this.tasksByStep[task.step] = [];
          this.tasksByStep[task.step] = [...this.tasksByStep[task.step], task];
          this.tasks = [...this.tasks, task];
          this.taskForm     = { type: 'task', title: '', body: '', assigned_to: '', due_date: '' };
          this.showTaskForm = false;
          this.savingTask   = false;
          this.cdr.markForCheck();
        });
      },
      error: () => { this.zone.run(() => { this.savingTask = false; this.cdr.markForCheck(); }); },
    });
  }

  startEditTask(t: OnboardingTask): void {
    this.editingTaskId = t.id;
    this.showTaskForm  = false;
    this.taskEditForm  = {
      type:        t.type,
      title:       t.title,
      body:        t.body || '',
      assigned_to: t.assigned_to || '',
      due_date:    t.due_date || '',
    };
    if (!this.crmUsers.length && this.partner) {
      this.api.getCrmUsers().subscribe({ next: u => { this.zone.run(() => { this.crmUsers = u; this.cdr.markForCheck(); }); }, error: () => {} });
    }
    this.cdr.markForCheck();
  }

  cancelEditTask(): void { this.editingTaskId = null; this.cdr.markForCheck(); }

  saveEditTask(t: OnboardingTask): void {
    if (!this.taskEditForm.title || !this.partner) return;
    this.savingTask = true;
    const payload = {
      title:       this.taskEditForm.title,
      body:        this.taskEditForm.body || null,
      type:        this.taskEditForm.type,
      assigned_to: this.taskEditForm.assigned_to || null,
      due_date:    this.taskEditForm.due_date || null,
    };
    this.api.updateOnboardingTask(this.pid, t.id, payload).subscribe({
      next: updated => {
        this.zone.run(() => {
          this.tasksByStep[t.step] = this.tasksByStep[t.step].map(x => x.id === t.id ? updated : x);
          this.tasks = this.tasks.map(x => x.id === t.id ? updated : x);
          this.editingTaskId = null;
          this.savingTask    = false;
          this.cdr.markForCheck();
        });
      },
      error: () => { this.zone.run(() => { this.savingTask = false; this.cdr.markForCheck(); }); },
    });
  }

  toggleTask(t: OnboardingTask): void {
    if (!this.partner) return;
    this.api.updateOnboardingTask(this.pid, t.id, { done: !t.done }).subscribe({
      next: updated => {
        this.zone.run(() => {
          this.tasksByStep[t.step] = this.tasksByStep[t.step].map(x => x.id === t.id ? updated : x);
          this.tasks = this.tasks.map(x => x.id === t.id ? updated : x);
          this.cdr.markForCheck();
        });
      },
      error: () => {},
    });
  }

  deleteTask(t: OnboardingTask): void {
    if (!this.partner) return;
    this.confirmDialog.ask(this.transloco.translate('crm.partnerDetail.onboarding.deleteTaskConfirm', { title: t.title }), { danger: true }).then(ok => {
      if (!ok) return;
      this.api.deleteOnboardingTask(this.pid, t.id).subscribe({
        next: () => {
          this.zone.run(() => {
            this.tasksByStep[t.step] = this.tasksByStep[t.step].filter(x => x.id !== t.id);
            this.tasks = this.tasks.filter(x => x.id !== t.id);
            this.cdr.markForCheck();
          });
        },
        error: () => {},
      });
    });
  }

  finishOnboarding(): void {
    if (!this.partner) return;
    // Step 4 wyzwala isFinishing w backendzie → status='active', lead stage='onboarded'
    this.api.updateOnboardingStep(this.pid, 4).subscribe({
      next: p => {
        this.zone.run(() => {
          if (this.partner) {
            this.partner = { ...this.partner, ...p, activities: this.partner.activities };
            this.activeStep = 3;
            this.cdr.markForCheck();
          }
        });
      },
      error: (err) => {
        this.zone.run(() => {
          const msg = localizedApiErrorMessage(err?.error?.error, this.transloco) || this.transloco.translate('crm.partnerDetail.onboarding.finishFailed');
          if (msg) this.toast.error(msg);
          this.cdr.markForCheck();
        });
      },
    });
  }

  advanceStep(step: number) {
    if (!this.partner) return;
    this.api.updateOnboardingStep(this.pid, step).subscribe({
      next: p => {
        this.zone.run(() => {
          if (this.partner) {
            this.partner = { ...this.partner, ...p, activities: this.partner.activities };
            // Jeśli status zmienił się na active - przeładuj partnera
            if (p.status === 'active') {
              this.activeStep = 3;
            }
            this.cdr.markForCheck();
          }
        });
      },
      error: (err) => {
        this.zone.run(() => {
          const msg = localizedApiErrorMessage(err?.error?.error, this.transloco) || this.transloco.translate('crm.partnerDetail.onboarding.advanceFailed');
          if (msg) this.toast.error(msg);
          this.cdr.markForCheck();
        });
      },
    });
  }

  /** Files picked in the new-activity form are uploaded once the activity exists. */
  private uploadPendingActivityFiles(activity: PartnerActivity): void {
    const files = this.pendingActivityFiles;
    this.pendingActivityFiles = [];
    if (activity.type !== 'note' && (activity.type as string) !== 'task') return;
    activity.attachment_count = 0;
    if (!files.length) return;
    this.attachmentsApi.uploadAll('partner-activity', activity.id, files).subscribe(failedNames => {
      this.zone.run(() => {
        failedNames.forEach(name => this.toast.error(this.transloco.translate('attachments.uploadFailed', { name })));
        activity.attachment_count = files.length - failedNames.length;
        if (this.partner) this.partner = { ...this.partner, activities: [...(this.partner.activities || [])] };
        this.cdr.markForCheck();
      });
    });
  }

  // ── Withdraw from onboarding back to a funnel stage ──────────────────────
  showWithdrawForm      = false;
  withdrawTargetStage   = '';
  withdrawSubmitted     = false;
  withdrawingOnboarding = false;

  cancelWithdrawForm(): void {
    this.showWithdrawForm = false;
    this.withdrawTargetStage = '';
    this.withdrawSubmitted = false;
  }

  withdrawOnboarding(): void {
    if (!this.partner) return;
    if (!this.withdrawTargetStage) {
      this.withdrawSubmitted = true;
      return;
    }
    const stage = this.leadStages.label(this.withdrawTargetStage);
    this.confirmDialog.ask(this.transloco.translate('crm.onboardingBoard.withdraw.confirmPrompt', { company: this.partner.company, stage }), { danger: true }).then(ok => {
      if (!ok) return;
      this.withdrawingOnboarding = true;
      this.api.withdrawPartnerOnboarding(this.pid, this.withdrawTargetStage).subscribe({
        next: r => this.zone.run(() => {
          this.toast.success(this.transloco.translate('crm.onboardingBoard.withdraw.success', { company: this.partner?.company }));
          this.router.navigate(['/crm/leads', r.lead_id]);
        }),
        error: (err: unknown) => this.zone.run(() => {
          this.withdrawingOnboarding = false;
          this.toast.error(withdrawOnboardingErrorMessage(err, this.transloco));
          this.cdr.markForCheck();
        }),
      });
    });
  }

  addActivity() {
    if (!this.partner) return;
    if (!this.actForm.title?.trim()) {
      this.actSubmitted = true;
      this.cdr.markForCheck();
      return;
    }
    this.actSubmitted = false;
    this.savingActivity = true;
    const payload: any = {
      type:  this.actForm.type,
      title: this.actForm.title,
      body:  this.actForm.body || null,
    };
    if (this.actForm.type !== 'email') {
      payload.activity_at = this.toUtcISO(this.actForm.activity_at);
      payload.assigned_to = this.actForm.assigned_to || null;
    }
    if (this.actForm.type === 'task' && this.actForm.priority) payload.priority = this.actForm.priority;
    if (this.actReminderType) payload.reminder_type = this.actReminderType;
    if (this.actForm.type === 'meeting') {
      if (this.actForm.duration_min) payload.duration_min = +this.actForm.duration_min;
      payload.meeting_location = this.actForm.meeting_location || null;
      payload.participants = (this.actForm.participantList || []).join(', ') || null;
    }
    if (this.actForm.type === 'opportunity') {
      payload.opp_value    = this.actForm.opp_value != null && this.actForm.opp_value !== '' ? +this.actForm.opp_value : null;
      payload.opp_currency = this.actForm.opp_currency || 'PLN';
      payload.opp_status   = this.actForm.opp_status || 'new';
      payload.opp_due_date = this.actForm.opp_due_date || null;
    }
    // Snapshot przed resetem formularza
    const meetingSnap = this.actForm.type === 'meeting' ? { ...payload } : null;
    this.api.createPartnerActivity(this.pid, payload).subscribe({
      next: newAct => {
        this.uploadPendingActivityFiles(newAct);
        this.zone.run(() => {
          if (this.partner) {
            this.partner = { ...this.partner, activities: [newAct, ...(this.partner.activities || [])] };
          }
          this.actForm = { type: 'note', title: '', body: '', activity_at: '', duration_min: null, meeting_location: '', participantList: [], opp_value: null, opp_currency: 'PLN', opp_status: 'new', opp_due_date: '', assigned_to: '', priority: '' };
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
    const pad    = (n: number) => String(n).padStart(2, '0');
    const toGCal = (d: Date)  => `${d.getFullYear()}${pad(d.getMonth()+1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
    const start  = new Date(data.activity_at);
    const end    = new Date(start.getTime() + (data.duration_min || 60) * 60_000);
    const params = new URLSearchParams({ action: 'TEMPLATE', text: data.title, dates: `${toGCal(start)}/${toGCal(end)}` });
    if (data.body)             params.set('details',  data.body);
    if (data.meeting_location) params.set('location', data.meeting_location);
    if (data.participants)     params.set('add',      data.participants);
    window.open(`https://calendar.google.com/calendar/render?${params.toString()}`, '_blank');
  }

  openNewActivityForm(): void {
    if (this.showNewActivity) { this.showNewActivity = false; return; }
    const currentUserId = this.auth.user()?.id || '';
    const typeMap: Record<string, string> = {
      all: 'task', tasks: 'task', notes: 'note', calls: 'call', meetings: 'meeting', emails: 'note',
    };
    const actType = typeMap[this.midTab] ?? 'task';
    // Tytuł jest edytowalny tylko dla Spotkania (i Maila, obsługiwanego osobnym
    // formularzem) — dla pozostałych typów generujemy go automatycznie z nazwy typu.
    this.actForm = {
      type: actType, title: actType === 'meeting' ? '' : this.actTypeName(actType), body: '',
      activity_at: '', assigned_to: currentUserId,
      duration_min: null, meeting_location: '', participantList: [] as string[],
      opp_value: null, opp_currency: 'PLN', opp_status: 'new', opp_due_date: '',
      priority: '',
    };
    const now = new Date();
    this.actDueDateHour   = `${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}`;
    this.actDueDateOpen   = false;
    this.actReminderType  = '';
    this.actReminderAt    = '';
    this.participantQuery = '';
    if (actType === 'task' || actType === 'note') {
      // Zadanie: tylko data, bez konkretnej godziny (hidden w szablonie dla 'task').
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

  debugProcessEmail(): void {
    this.debugProcessing = true;
    this.cdr.markForCheck();
    this.api.debugProcessEmail().subscribe({
      next: (result: any) => this.zone.run(() => {
        this.debugProcessing = false;
        console.log('[Debug] processEmail result:', result);
        this.toast.info(this.transloco.translate('crm.email.debug.newMessages', { count: result.newMessages_found ?? 0 }));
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
      recipientList: this.partner?.email ? [this.partner.email] : (this.partner?.billing_email_address ? [this.partner.billing_email_address] : []),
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
    if (this.emailConnected) {
      this.loadEmailTemplates();
    }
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

  downloadAttachment(att: any, messageId: string): void {
    if (this.downloadingAttachment === att.attachmentId) return;
    this.downloadingAttachment = att.attachmentId;
    this.cdr.markForCheck();
    this.api.downloadGmailAttachment(messageId, att.attachmentId, att.filename, att.mimeType || 'application/octet-stream').subscribe({
      next: blob => {
        this.zone.run(() => {
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = att.filename;
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 10000);
          this.downloadingAttachment = '';
          this.cdr.markForCheck();
        });
      },
      error: () => this.zone.run(() => { this.downloadingAttachment = ''; this.cdr.markForCheck(); }),
    });
  }

  addRecipient(): void {
    const { added, rest } = takeTypedAddresses(this.recipientQuery);
    this.showRecipientSug = false;
    if (!added.length) return;
    for (const v of added) if (!this.emailForm.recipientList.includes(v)) this.emailForm.recipientList.push(v);
    this.recipientQuery = rest;
    this.cdr.markForCheck();
  }

  onRecipientInput(): void {
    const q = this.recipientQuery.toLowerCase();
    if (!q) { this.showRecipientSug = false; return; }
    this.recipientSuggestions = this.allSuggestions.filter(
      s => !this.emailForm.recipientList.includes(s.email) &&
           (s.email.toLowerCase().includes(q) || s.name.toLowerCase().includes(q))
    ).slice(0, 8);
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
    this.showCcSug = false;
    if (!added.length) return;
    for (const v of added) if (!this.emailForm.ccList.includes(v)) this.emailForm.ccList.push(v);
    this.ccQuery = rest;
    this.cdr.markForCheck();
  }

  onCcInput(): void {
    const q = this.ccQuery.toLowerCase();
    if (!q) { this.showCcSug = false; return; }
    this.ccSuggestions = this.allSuggestions.filter(
      s => !this.emailForm.ccList.includes(s.email) &&
           (s.email.toLowerCase().includes(q) || s.name.toLowerCase().includes(q))
    ).slice(0, 8);
    this.showCcSug = this.ccSuggestions.length > 0;
    this.cdr.markForCheck();
  }

  pickCcSug(s: { email: string; name: string }): void {
    if (!this.emailForm.ccList.includes(s.email)) {
      this.emailForm.ccList.push(s.email);
    }
    this.ccQuery   = '';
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
    if (files) this.emailAttachments = [...this.emailAttachments, ...Array.from(files)];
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

    Promise.all([
      this.api.getDrivePickerConfig().toPromise(),
      this.api.getDriveToken().toPromise(),
    ]).then(([cfg, tok]) => {
      if (!cfg || !tok) { this.drivePickerLoading = false; this.cdr.markForCheck(); return; }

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
          const folderMatch = folderUrl.match(/\/folders\/([a-zA-Z0-9_-]+)/);
          const folderId    = folderMatch ? folderMatch[1] : null;

          let view: any;
          if (folderId) {
            view = new google.picker.DocsView()
              .setParent(folderId)
              .setIncludeFolders(true);
          } else {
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
    if (!this.partner) return;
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
        if (!wasReply && this.partner) {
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
          this.partner = { ...this.partner, activities: [newAct, ...(this.partner.activities || [])] };
        } else if (replyThreadId && this.partner) {
          this.getPartnerThreadObs(replyThreadId).subscribe({
            next: res => this.zone.run(() => {
              this.threadMessages  = res.messages;
              this.threadCanReply  = res.canReply;
              this.threadOwnerEmail = res.ownerEmail;
              this.openThreadId    = replyThreadId;
              // Keep the card expanded under the newly-created activity's id —
              // emailActivities groups by gmail_thread_id and always shows the
              // highest-id row as the card's representative, so once
              // partner.activities refreshes (poller, tab switch, "Sprawdź nowe")
              // the card would otherwise collapse under the stale old id.
              this.expandedEmailId = result.activityId;
              this.cdr.markForCheck();
            }),
            error: () => {},
          });
        }
        this.sendingEmail          = false;
        this.showEmailCompose      = false;
        if (this.partner) {
          this.api.getPartner(this.pid).subscribe({
            next: (fresh: any) => this.zone.run(() => {
              if (this.partner) {
                (this.partner as any).extra_contacts = fresh.extra_contacts || [];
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
    this.api.sendPartnerEmailUnified(this.pid, fd).subscribe({ next: onSuccess, error: onError });
  }

  // Normalizes to GmailThreadResponse regardless of provider. All three
  // providers are per-user (same ownership model as Gmail) — every
  // provider's endpoint returns the wrapper shape natively.
  private getPartnerThreadObs(threadId: string) {
    const act = (this.partner?.activities || []).find((a: any) => a.gmail_thread_id === threadId && a.type === 'email');
    if (act?.email_provider === 'outlook') {
      return this.api.getPartnerEmailThreadOutlook(this.pid, threadId);
    }
    if (act?.email_provider === 'zoho') {
      return this.api.getPartnerEmailThreadZoho(this.pid, threadId);
    }
    return this.api.getPartnerEmailThread(this.pid, threadId);
  }

  openThread(threadId: string): void {
    if (!this.partner) return;
    if (this.openThreadId === threadId) {
      this.openThreadId = ''; this.threadMessages = []; this.cdr.markForCheck(); return;
    }
    this.openThreadId = threadId;
    this.getPartnerThreadObs(threadId).subscribe({
      next: res => this.zone.run(() => {
        this.threadMessages = res.messages;
        this.threadCanReply = res.canReply;
        this.threadOwnerEmail = res.ownerEmail;
        this.threadUnavailableReason = res.unavailable ? (res.reason || null) : null;
        const act = (this.partner?.activities || []).find((a: any) => a.gmail_thread_id === threadId && a.type === 'email');
        if (act && !act.is_read) act.is_read = true;
        this.cdr.markForCheck();
      }),
      error: () => {},
    });
  }

  replyToThread(a: any): void {
    if (this.openThreadId === a.gmail_thread_id && this.threadMessages.length > 0) {
      this._applyThreadReply(a.gmail_thread_id);
    } else {
      if (!this.partner) return;
      this.openThreadId = a.gmail_thread_id;
      this.getPartnerThreadObs(a.gmail_thread_id).subscribe({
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
      const fromAddrs   = this.parseAddressList(m.from);
      const toAddrs     = this.parseAddressList(m.to);
      const activeEmail = this.emailAddress;
      const isReceived  = fromAddrs.length > 0 && !isSameMailboxAddress(fromAddrs[0], activeEmail);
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

  markEmailsRead(): void {}

  toggleEmailExpand(a: any): void {
    if (!this.partner) return;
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
      this.api.patchPartnerActivityRead(this.pid, a.id, true).subscribe({ error: () => {} });
    }
    if (a.gmail_thread_id) {
      this.toggleThreadInline(a);
    }
  }

  startInlineReply(a: any): void {
    this.inlineReplySubmitted = false;
    if (!this.partner) return;
    const activeEmail = this.emailAddress;
    const lastMsg     = this.threadMessages.length > 0 ? this.threadMessages[this.threadMessages.length - 1] : null;

    let replyRecipients: string[];
    let replySubject: string;
    let replyInReplyTo = '';

    if (lastMsg) {
      const fromAddrs  = this.parseAddressList(lastMsg.from || '');
      const toAddrs    = this.parseAddressList(lastMsg.to   || '');
      const isIncoming = fromAddrs.length > 0 && !isSameMailboxAddress(fromAddrs[0], activeEmail);
      replyRecipients  = isIncoming ? fromAddrs : toAddrs;
      replySubject     = lastMsg.subject?.startsWith('Re:') ? lastMsg.subject : `Re: ${lastMsg.subject || a.title || ''}`;
      replyInReplyTo   = lastMsg.messageIdHeader || '';
    } else {
      const subj      = a.title || '';
      replySubject    = subj.startsWith('Re:') ? subj : `Re: ${subj}`;
      replyRecipients = this.partner.email ? [this.partner.email] : [];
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
    if (!this.partner) return;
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
      this.inlineReplySending = false;
      this.showReplyInline    = false;
      this.showReplyDetails   = false;
      if (replyThreadId && this.partner) {
        this.getPartnerThreadObs(replyThreadId).subscribe({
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

    this.api.sendPartnerEmailUnified(this.pid, fd).subscribe({ next: onSuccess, error: onError });
  }

  selectEmailForPanel(a: any): void { this.toggleEmailExpand(a); }

  toggleThreadInline(a: any): void {
    if (!this.partner || !a.gmail_thread_id) return;
    if (this.openThreadId === a.gmail_thread_id) {
      this.openThreadId = ''; this.threadMessages = []; this.cdr.markForCheck(); return;
    }
    this.openThreadId = a.gmail_thread_id;
    this.threadMessages = [];
    this.loadingThread = true;
    this.cdr.markForCheck();
    this.getPartnerThreadObs(a.gmail_thread_id).subscribe({
      next: res => this.zone.run(() => {
        if (this.openThreadId !== a.gmail_thread_id) return;
        this.threadMessages = res.messages;
        this.threadCanReply = res.canReply;
        this.threadOwnerEmail = res.ownerEmail;
        this.threadUnavailableReason = res.unavailable ? (res.reason || null) : null;
        this.loadingThread = false;
        this.markThreadRead(a.gmail_thread_id);
        // Auto-mark all unread incoming messages in the thread
        res.messages.forEach((m: any) => {
          if (m.is_read === false && m.created_by === null) {
            m.is_read = true;
            this.api.patchEmailMessageRead(m.id, true).subscribe({ error: () => {} });
          }
        });
        this.cdr.markForCheck();
      }),
      error: () => this.zone.run(() => {
        if (this.openThreadId !== a.gmail_thread_id) return;
        this.loadingThread = false;
        this.cdr.markForCheck();
      }),
    });
  }

  isMessageRead(m: any): boolean {
    return m.is_read !== false;
  }

  hasUnreadInActivity(a: any): boolean {
    return !a.is_read;
  }

  markMsgRead(m: any): void {
    if (!this.partner || m.is_read !== false || m.created_by !== null) return;
    m.is_read = true;
    this.cdr.markForCheck();
    this.api.patchEmailMessageRead(m.id, true).subscribe({ error: () => {} });
  }

  toggleMsgRead(m: any): void {
    if (!this.partner || m.created_by !== null) return;
    const newVal = !m.is_read;
    m.is_read = newVal;
    this.cdr.markForCheck();
    this.api.patchEmailMessageRead(m.id, newVal).subscribe({ error: () => {} });
  }

  loadHistory(): void {
    if (this.historyLoaded || !this.partner) return;
    this.historyLoading = true;
    this.cdr.markForCheck();
    this.api.getPartnerHistory(this.pid).subscribe({
      next: rows => this.zone.run(() => {
        this.history = rows;
        this.historyLoading = false;
        this.historyLoaded  = true;
        this.cdr.markForCheck();
      }),
      error: () => this.zone.run(() => { this.historyLoading = false; this.cdr.markForCheck(); }),
    });
  }

  histLabel(h: any): string {
    const a = h.action;
    const after  = h.after_state  || {};
    const before = h.before_state || {};
    if (a === 'crm_partner_create')  return this.transloco.translate('crm.partnerDetail.history.created');
    if (a === 'crm_partner_delete')  return this.transloco.translate('crm.partnerDetail.history.deleted');
    if (a === 'crm_partner_consent_update') {
      const m = h.metadata || {};
      const lbl = this.tenantLabels.label('consentLabels', m.consent_label) || after.consent_key || '';
      return '✅ ' + this.transloco.translate('crm.history.consentChanged', {
        label: lbl, from: before.label || before.value || '—', to: after.label || after.value || '—',
      });
    }
    if (a === 'crm_activity_create') return this.transloco.translate('crm.history.activityAdded', { title: after.title || '' });
    if (a === 'crm_activity_close')  return this.transloco.translate('crm.history.activityClosed', { title: after.title || '' });
    if (a === 'crm_activity_update') return this.transloco.translate('crm.history.activityUpdated', { title: after.title || '' });
    if (a === 'crm_partner_update') {
      if (after.activity_action === 'created') return this.transloco.translate('crm.history.activityAdded', { title: after.title || '' });
      if (after.activity_action === 'deleted') return this.transloco.translate('crm.history.activityDeleted', { title: before.title || '' });
      const changed = Object.keys(after).filter(k => k !== 'updated_at' && JSON.stringify(before[k]) !== JSON.stringify(after[k]));
      if (changed.length > 0) {
        const changes = changed.map(k => `${this._partnerFieldLabel(k)} → ${this._formatHistVal(k, after[k])}`).join('; ');
        return this.transloco.translate('crm.history.changed', { changes });
      }
      return this.transloco.translate('crm.partnerDetail.history.updated');
    }
    return this.transloco.translate('crm.partnerDetail.history.updated');
  }

  private _partnerFieldLabel(key: string): string {
    const KEYS: Record<string, string> = {
      company: 'company', status: 'status', nip: 'nip', contact_name: 'contactName',
      email: 'email', phone: 'phone', notes: 'notes', manager_id: 'assignedTo',
      billing_address: 'billingAddress', billing_city: 'billingCity', billing_country: 'country',
      subdomain: 'subdomain', language: 'language', partner_currency: 'partnerCurrency',
      dwh_partner_id: 'dwhPartnerId', contract_signed: 'contractSigned', contract_expires: 'contractExpires',
      contract_value: 'contractValue', active_users: 'activeUsers', tags: 'tags',
      industry: 'industry', group_id: 'group', commission_value: 'commission',
      credit_limit_value: 'creditLimit', deposit_value: 'deposit',
      contact_title: 'contactTitle', billing_email: 'billingEmail', billing_phone: 'billingPhone',
      online_pct: 'onlinePct', country: 'country', agent_name: 'agentName',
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
    if (key === 'status') return this.statusLabelStr(val);
    if (typeof val === 'string' && val.length > 60) return val.substring(0, 57) + '…';
    return String(val);
  }

  private buildReferences(messages: any[]): string {
    return (messages || []).map((m: any) => m.messageIdHeader).filter(Boolean).join(' ');
  }

  stripHtml(html: string): string {
    if (!html) return '';
    return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  }

  private focusEmailBodyTop(textareaId: string = 'partner-email-body-textarea'): void {
    setTimeout(() => {
      const el = document.getElementById(textareaId) as HTMLTextAreaElement | null;
      if (el) { el.focus(); el.setSelectionRange(0, 0); el.scrollTop = 0; }
    }, 50);
  }

  openMsgModal(msg: any): void {
    this.msgModalMsg    = msg;
    this.msgModalReply  = false;
    this.msgModalForm   = { subject: '', body: '', recipientList: [] as string[], ccList: [] as string[] };
    this.msgModalRecipientQuery = '';
    this.msgModalCcQuery        = '';
    this.msgModalError  = '';
    this.showMsgModal   = true;
    this.markMsgRead(msg);
    this.cdr.markForCheck();
  }

  closeMsgModal(): void {
    this.showMsgModal        = false;
    this.msgModalMsg         = null;
    this.msgModalReply       = false;
    this.msgModalAttachments = [];
    this.cdr.markForCheck();
  }

  startMsgReply(): void {
    this.msgReplySubmitted = false;
    const m = this.msgModalMsg;
    if (!m) return;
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
    this.focusEmailBodyTop('partner-msg-reply-textarea');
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
    this.pushMsgRecipient();
    this.pushMsgCc();
    if (!this.partner) return;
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
      this.closeMsgModal();
      if (replyThreadId && this.partner) {
        this.getPartnerThreadObs(replyThreadId).subscribe({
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
      if (this.partner) {
        this.api.getPartner(this.pid).subscribe({
          next: (fresh: any) => this.zone.run(() => {
            if (this.partner) {
              (this.partner as any).extra_contacts = fresh.extra_contacts || [];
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
    fd.append('body', (this.msgModalForm.body || ''));
    if (this.msgModalForm.threadId)   fd.append('threadId',   this.msgModalForm.threadId || this.msgModalMsg?.threadId);
    if (this.msgModalForm.inReplyTo)  fd.append('inReplyTo',  this.msgModalForm.inReplyTo);
    if (this.msgModalForm.references) fd.append('references', this.msgModalForm.references);
    this.msgModalAttachments.forEach(f => fd.append('attachments', f, f.name));
    this.api.sendPartnerEmailUnified(this.pid, fd).subscribe({ next: onSuccess, error: onError });
  }

  viewAttachment(att: any, msg: any): void {
    const base = `/api/crm/${this.emailProviderKey || 'gmail'}`;
    let url = '';
    if (att.attachmentId) {
      url = `${base}/attachment/${encodeURIComponent(msg.id)}/${att.attachmentId}?filename=${encodeURIComponent(att.filename)}&mime=${encodeURIComponent(att.mimeType||'')}`;
    } else if (att.blobPath !== undefined) {
      url = `${base}/sent-attachment/${encodeURIComponent(msg.id)}?filename=${encodeURIComponent(att.filename)}&mime=${encodeURIComponent(att.mimeType||'')}`;
    }
    if (url) window.open(url, '_blank');
  }

  async downloadAtt(att: any, msg: any): Promise<void> {
    const base = `/api/crm/${this.emailProviderKey || 'gmail'}`;
    let url = '';
    if (att.attachmentId) {
      url = `${base}/attachment/${encodeURIComponent(msg.id)}/${att.attachmentId}?filename=${encodeURIComponent(att.filename)}&mime=${encodeURIComponent(att.mimeType||'')}`;
    } else if (att.blobPath !== undefined) {
      url = `${base}/sent-attachment/${encodeURIComponent(msg.id)}?filename=${encodeURIComponent(att.filename)}&mime=${encodeURIComponent(att.mimeType||'')}`;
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

  pushMsgRecipient(): void {
    const { added, rest } = takeTypedAddresses(this.msgModalRecipientQuery);
    if (!added.length) return;
    for (const v of added) if (!this.msgModalForm.recipientList.includes(v)) this.msgModalForm.recipientList.push(v);
    this.msgModalRecipientQuery = rest;
  }

  pushMsgCc(): void {
    const { added, rest } = takeTypedAddresses(this.msgModalCcQuery);
    if (!added.length) return;
    for (const v of added) if (!this.msgModalForm.ccList.includes(v)) this.msgModalForm.ccList.push(v);
    this.msgModalCcQuery = rest;
  }

  // ─────────────────────────────────────────────────────────────────────────────

  statusLabelStr(s: string): string { return s in PARTNER_STATUS_LABELS ? this.transloco.translate('crm.labels.partnerStatuses.' + s) : s; }
  statusLabel(s: PartnerStatus) { return this.statusLabelStr(s); }

  churnLabel(risk: string | null | undefined): string {
    const known = ['critical', 'high', 'medium', 'low'];
    return risk && known.includes(risk) ? this.transloco.translate('crm.partnerDetail.churn.levels.' + risk) : '';
  }

  churnBadgeTitle(p: any): string {
    const parts: string[] = [];
    const part = (key: string, params: Record<string, string | number>) =>
      this.transloco.translate('crm.partnerDetail.churn.badge.' + key, params);
    if (p.churn_analyzed_at) parts.push(part('analyzedAt', { date: new Date(p.churn_analyzed_at).toLocaleDateString(this.locale.activeLocale()) }));
    if (p.churn_days_since_order != null) parts.push(part('daysSinceOrder', { days: p.churn_days_since_order }));
    if (p.churn_sales_drop_pct != null) parts.push(part('salesDrop', { percent: p.churn_sales_drop_pct }));
    return parts.join(' · ');
  }
  readonly softenNbsp = softenNonBreakingSpaces;
  commissionBasisLabel(basis: string | null): string {
    const keys: Record<string, string> = {
      segmenty:       'segments',
      rezerwacje:     'bookings',
      progi_obrotowe: 'turnoverThresholds',
      nie_dotyczy:    'notApplicable',
    };
    const key = keys[basis || 'nie_dotyczy'];
    return key ? this.transloco.translate('crm.partnerDetail.commissionBasis.' + key) : basis ?? '—';
  }

  priorityLabel(p: string): string {
    const known = ['asap', 'important', 'medium', 'low'];
    return known.includes(p) ? this.transloco.translate('crm.labels.priorities.' + p) : p;
  }

  actTypeName(type: string): string {
    const known = ['task', 'call', 'email', 'meeting', 'note', 'training', 'qbr', 'doc_sent', 'opportunity', 'marketing_email'];
    return known.includes(type) ? this.transloco.translate('crm.labels.activityTypes.' + type) : type;
  }

  canEditActivity(a: any): boolean {
    const u = this.auth.user();
    return !!(u?.is_admin || u?.crm_role === 'sales_manager' || a.created_by === u?.id || a.assigned_to === u?.id);
  }

  startEditActivity(a: any): void {
    this.editingActId = a.id;
    this.closingActId = null;
    this.actEditForm  = {
      type:             a.type,
      title:            a.title,
      body:             a.body || '',
      activity_at:      a.activity_at ? this.toLocalDT(a.activity_at) : '',
      duration_min:     a.duration_min ?? '',
      meeting_location: a.meeting_location || '',
      participants:     a.participants || '',
      opp_value:        a.opp_value ?? '',
      opp_currency:     a.opp_currency || 'PLN',
      opp_status:       a.opp_status || 'new',
      opp_due_date:     a.opp_due_date || '',
      assigned_to:      a.assigned_to || '',
    };
    if (!this.crmUsers.length) {
      this.api.getCrmUsers().subscribe({
        next: u => { this.zone.run(() => { this.crmUsers = u; this.cdr.markForCheck(); }); },
        error: () => {},
      });
    }
  }

  cancelEditActivity(): void {
    this.editingActId = null;
  }

  startCloseActivity(a: any): void {
    this.closingActId = a.id;
    this.editingActId = null;
    this.closeComment = a.close_comment || '';
  }

  cancelClose(): void {
    this.closingActId = null;
    this.closeComment = '';
  }

  confirmCloseActivity(a: any): void {
    if (!this.closeComment.trim() || !this.partner) return;
    this.savingActivity = true;
    this.api.updatePartnerActivity(this.pid, a.id, { status: 'closed', close_comment: this.closeComment }).subscribe({
      next: updated => {
        this.zone.run(() => {
          if (this.partner) {
            this.partner = {
              ...this.partner,
              activities: (this.partner.activities || []).map(x => x.id === a.id ? { ...x, ...updated } : x),
            };
          }
          this.closingActId   = null;
          this.closeComment   = '';
          this.savingActivity = false;
          this.cdr.markForCheck();
        });
      },
      error: () => { this.zone.run(() => { this.savingActivity = false; this.cdr.markForCheck(); }); },
    });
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

  saveEditActivity(a: any): void {
    if (!this.actEditForm.title || !this.partner) return;
    this.savingActivity = true;
    const payload: any = {
      type:  this.actEditForm.type,
      title: this.actEditForm.title,
      body:  this.actEditForm.body || null,
    };
    if (this.actEditForm.type !== 'email') {
      payload.activity_at = this.toUtcISO(this.actEditForm.activity_at);
      payload.assigned_to = this.actEditForm.assigned_to || null;
    }
    if (this.actEditForm.type === 'meeting') {
      if (this.actEditForm.duration_min !== '') payload.duration_min = +this.actEditForm.duration_min;
      payload.meeting_location = this.actEditForm.meeting_location || null;
      payload.participants     = this.actEditForm.participants || null;
    }
    if (this.actEditForm.type === 'opportunity') {
      payload.opp_value    = this.actEditForm.opp_value != null && this.actEditForm.opp_value !== '' ? +this.actEditForm.opp_value : null;
      payload.opp_currency = this.actEditForm.opp_currency || 'PLN';
      payload.opp_status   = this.actEditForm.opp_status || 'new';
      payload.opp_due_date = this.actEditForm.opp_due_date || null;
    }
    this.api.updatePartnerActivity(this.pid, a.id, payload).subscribe({
      next: (updated: PartnerActivity) => {
        this.zone.run(() => {
          if (this.partner) {
            this.partner = {
              ...this.partner,
              activities: (this.partner.activities || []).map(x => x.id === a.id ? { ...x, ...updated } : x),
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
    if (!this.partner) return;
    this.confirmDialog.ask(this.transloco.translate('crm.activity.deleteConfirm', { title: a.title }), { danger: true }).then(ok => {
      if (!ok) return;
      this.api.deletePartnerActivity(this.pid, a.id).subscribe({
        next: () => {
          this.zone.run(() => {
            if (this.partner) {
              this.partner = {
                ...this.partner,
                activities: (this.partner.activities || []).filter(x => x.id !== a.id),
              };
            }
            this.cdr.markForCheck();
          });
        },
        error: () => {},
      });
    });
  }

  filterSuggestions(): void {
    const q = this.participantQuery.toLowerCase();
    if (!q) { this.filteredSuggestions = []; this.cdr.markForCheck(); return; }
    // Załaduj sugestie jeśli jeszcze nie załadowane
    if (!this.allSuggestions.length && this.partner?.id) {
      this.api.getContactSuggestions(undefined, this.pid).subscribe({
        next: s => {
          this.allSuggestions = s;
          this._applyFilter(q);
        },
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

}
