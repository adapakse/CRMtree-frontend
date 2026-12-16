import { ChangeDetectionStrategy, Component, ElementRef, OnInit, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Observable, switchMap } from 'rxjs';
import { TranslocoDirective, TranslocoPipe, TranslocoService, provideTranslocoScope } from '@jsverse/transloco';
import { AuthService } from '../../core/auth/auth.service';
import { ToastService } from '../../core/services/toast.service';
import {
  MoneyValue, ProjectConfig, ProjectCustomValue, ProjectField, ProjectFinanceAccess, ProjectMember, ProjectReminderType, ProjectTask,
  ProjectTaskDetail, ProjectTaskHistoryEntry, ProjectTaskPayload, ProjectTaskPermissions, ProjectsApiService,
} from '../../core/services/projects-api.service';
import { AddToCalendarComponent } from '../../shared/components/add-to-calendar/add-to-calendar.component';
import { ProjectTaskDueDateComponent } from '../../shared/components/project-deadlines/project-task-due-date.component';
import { ProjectTaskTimelinessComponent } from '../../shared/components/project-deadlines/project-task-timeliness.component';
import { projectTaskCalendarEntry } from '../../shared/utils/calendar-export.util';
import { ProjectChatComponent } from './project-chat.component';
import { ProjectTaskCostsComponent } from './project-task-costs.component';
import { PROJECTS_SHARED_STYLES } from './projects-shared.styles';
import { EntityAttachmentsComponent } from '../../shared/components/entity-attachments/entity-attachments.component';
import { localizedApiErrorMessage } from '../../core/services/api-error.util';
import { FormErrorSummaryComponent } from '../../shared/forms/form-error-summary.component';
import { scrollToFirstError } from '../../shared/forms/form-errors';
import { TenantDefaultLabelPipe, TenantDefaultLabels } from '../../core/i18n/tenant-default-label.pipe';

const CURRENCIES = ['PLN', 'EUR', 'USD', 'GBP', 'CHF', 'CZK'];
const DEFAULT_CURRENCY = 'PLN';

const REMINDER_OPTIONS: { value: ProjectReminderType; labelKey: string }[] = [
  { value: 'at_due', labelKey: 'labels.reminders.at_due' },
  { value: '1d_before', labelKey: 'labels.reminders.1d_before' },
  { value: '2d_before', labelKey: 'labels.reminders.2d_before' },
  { value: '3d_before', labelKey: 'labels.reminders.3d_before' },
  { value: 'custom', labelKey: 'labels.reminders.custom' },
];

// Value for <input type="datetime-local">: local time without a zone.
function toLocalDateTimeInput(iso: string): string {
  const date = new Date(iso);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const HISTORY_FIELD_LABEL_KEYS: Record<string, string> = {
  name: 'panel.history.fields.name', description: 'panel.history.fields.description',
  type_id: 'panel.history.fields.type', status_id: 'panel.history.fields.status',
  priority_id: 'panel.history.fields.priority', start_date: 'panel.history.fields.startDate',
  end_date: 'panel.history.fields.endDate', end_time: 'panel.history.fields.endTime', parent_task_id: 'panel.history.fields.parentTask',
  assignee_ids: 'panel.history.fields.assignees', custom_values: 'panel.history.fields.customFields',
  reminder_type: 'panel.history.fields.reminder',
};

interface TaskForm {
  name: string;
  description: string;
  type_id: string | null;
  status_id: string | null;
  priority_id: string | null;
  start_date: string | null;
  end_date: string | null;
  end_time: string | null;
  parent_task_id: string | null;
  assignee_ids: string[];
  reminder_type: ProjectReminderType | null;
  /** Only for the "custom" reminder; bound to a datetime-local input. */
  reminder_at: string;
  // Keyed by field definition id. Money fields keep amount and currency apart
  // so each can be bound to its own input.
  values: Record<string, string | number | null>;
  currencies: Record<string, string>;
}

// A new task is created by the PM, who may set everything.
const CREATE_PERMISSIONS: ProjectTaskPermissions = {
  can_edit_content: true, can_edit_structure: true, allowed_status_ids: [],
};

@Component({
  selector: 'wt-project-task-panel',
  standalone: true,
  imports: [
    FormsModule, DatePipe, ProjectChatComponent, ProjectTaskCostsComponent, AddToCalendarComponent, TranslocoDirective, TranslocoPipe,
    ProjectTaskDueDateComponent, ProjectTaskTimelinessComponent, EntityAttachmentsComponent, FormErrorSummaryComponent,
    TenantDefaultLabelPipe,
  ],
  providers: [provideTranslocoScope('projects')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ng-container *transloco="let t; prefix: 'projects'">
      <div class="overlay" (click)="closed.emit()">
        <aside class="panel" (click)="$event.stopPropagation()">
          <header class="panel-head">
            <div>
              <div class="mono">{{ taskLabel() }}</div>
              <div class="mot">{{ isCreating() ? t('panel.newTask') : form.name }}</div>
              @if (savedTask(); as saved) {
                <div class="deadline">
                  <wt-project-task-timeliness [task]="saved" />
                  @if (saved.end_date) {
                    <span class="deadline-label">{{ t('panel.fields.endDate') }}</span>
                    <wt-project-task-due-date class="inline" [task]="saved" />
                  }
                </div>
              }
            </div>
            <button class="mox" (click)="closed.emit()" [attr.aria-label]="'actions.close' | transloco">✕</button>
          </header>

          @if (isLoading()) {
            <div class="empty-state">{{ 'states.loading' | transloco }}</div>
          } @else {
            <div class="panel-body">
              @if (savedTask(); as saved) {
                @if (saved.is_in_review) {
                  <div class="review">
                    <div class="review-title">{{ permissions().can_review ? t('panel.review.waiting') : t('panel.review.waitingForPm') }}</div>
                    @if (permissions().can_review) {
                      @if (isReturning()) {
                        <label class="fl" for="f-projecttaskpan-1">{{ t('panel.review.commentLabel') }} <span class="req">*</span></label>
                        <textarea id="f-projecttaskpan-1" #returnBox class="fta" rows="3" maxlength="4000" [(ngModel)]="returnComment"
                                  [placeholder]="t('panel.review.commentPlaceholder')"
                                  [class.fi-err]="isReturnSubmitted && !returnComment.trim()"></textarea>
                        @if (isReturnSubmitted && !returnComment.trim()) {
                          <div class="review-error">{{ t('panel.review.commentRequired') }}</div>
                        }
                        <div class="review-actions">
                          <button class="btn btn-g" [disabled]="isReviewing()" (click)="isReturning.set(false)">{{ 'actions.cancel' | transloco }}</button>
                          <button class="btn btn-p" [disabled]="isReviewing()" (click)="review('return')">{{ t('panel.review.confirmReturn') }}</button>
                        </div>
                      } @else {
                        <div class="review-actions">
                          <button class="btn btn-g" [disabled]="isReviewing()" (click)="startReturn()">{{ t('panel.review.return') }}</button>
                          <button class="btn btn-p" [disabled]="isReviewing()" (click)="review('accept')">{{ t('panel.review.accept') }}</button>
                        </div>
                      }
                    }
                  </div>
                } @else if (saved.last_return && saved.status_category !== 'done') {
                  <div class="returned">
                    <span class="returned-avatar" aria-hidden="true">{{ initialsOf(saved.last_return.reviewer_name) }}</span>
                    <div class="returned-main">
                      <div class="returned-line">
                        <strong>{{ saved.last_return.reviewer_name ?? t('panel.history.systemUser') }}</strong>
                        <span>{{ t('panel.review.returnedBy') }}</span>
                        <span class="returned-time">· {{ saved.last_return.created_at | date:'d MMM y, HH:mm' }}</span>
                      </div>
                      <div class="returned-bubble">{{ saved.last_return.comment }}</div>
                      <div><span class="returned-count">{{ t('panel.review.returnedCount', { count: saved.return_count ?? 1 }) }}</span></div>
                    </div>
                  </div>
                }
                @if (submitStatusId(); as reviewStatusId) {
                  <div class="review submit">
                    <span class="muted">{{ t('panel.review.submitHint') }}</span>
                    <button class="btn btn-p" [disabled]="isReviewing()" (click)="submitForReview(reviewStatusId)">{{ t('panel.review.submit') }}</button>
                  </div>
                }
              }
              <div class="fg">
                <label class="fl" for="f-projecttaskpan-2">{{ t('panel.fields.name') }} <span class="req">*</span></label>
                <input id="f-projecttaskpan-2" class="fi" [(ngModel)]="form.name" maxlength="300" [disabled]="!permissions().can_edit_content" [class.fi-err]="isSaveSubmitted && !form.name.trim()" [attr.aria-invalid]="!!(isSaveSubmitted && !form.name.trim())" aria-describedby="f-projecttaskpan-2-err">
                @if (isSaveSubmitted && !form.name.trim()) { <span class="ferr" id="f-projecttaskpan-2-err" role="alert">{{ t('panel.errors.name') }}</span> }
              </div>
              <div class="fg">
                <label class="fl" for="f-projecttaskpan-3">{{ t('panel.fields.description') }}</label>
                <textarea id="f-projecttaskpan-3" class="fta" rows="4" [(ngModel)]="form.description" [disabled]="!permissions().can_edit_content"></textarea>
              </div>

              <div class="fgrid">
                <div class="fg">
                  <label class="fl" for="f-projecttaskpan-4">{{ t('panel.fields.status') }}</label>
                  <select id="f-projecttaskpan-4" class="fsel" [(ngModel)]="form.status_id" [disabled]="selectableStatuses().length < 2">
                    @for (status of selectableStatuses(); track status.id) {
                      <option [ngValue]="status.id">{{ status.name | tenantLabel:'projectStatuses' }}</option>
                    }
                  </select>
                </div>
                <div class="fg">
                  <label class="fl" for="f-projecttaskpan-5">{{ t('panel.fields.type') }}</label>
                  <select id="f-projecttaskpan-5" class="fsel" [(ngModel)]="form.type_id" [disabled]="!permissions().can_edit_content">
                    <option [ngValue]="null">—</option>
                    @for (type of selectableTypes(); track type.id) { <option [ngValue]="type.id">{{ type.name | tenantLabel:'projectTypes' }}</option> }
                  </select>
                </div>
                <div class="fg">
                  <label class="fl" for="f-projecttaskpan-6">{{ t('panel.fields.priority') }}</label>
                  <select id="f-projecttaskpan-6" class="fsel" [(ngModel)]="form.priority_id" [disabled]="!permissions().can_edit_content">
                    <option [ngValue]="null">—</option>
                    @for (priority of selectablePriorities(); track priority.id) {
                      <option [ngValue]="priority.id">{{ priority.name | tenantLabel:'projectPriorities' }}</option>
                    }
                  </select>
                </div>
                <div class="fg">
                  <label class="fl" for="f-projecttaskpan-7">{{ t('panel.fields.parentTask') }}</label>
                  <select id="f-projecttaskpan-7" class="fsel" [(ngModel)]="form.parent_task_id" [disabled]="!permissions().can_edit_structure">
                    <option [ngValue]="null">{{ t('panel.fields.noParent') }}</option>
                    @for (candidate of parentCandidates(); track candidate.id) {
                      <option [ngValue]="candidate.id">{{ projectKey() }}-{{ candidate.task_number }} {{ candidate.name }}</option>
                    }
                  </select>
                </div>
                <div class="fg">
                  <label class="fl" for="f-projecttaskpan-8">{{ t('panel.fields.startDate') }}</label>
                  <input id="f-projecttaskpan-8" class="fi" type="date" [(ngModel)]="form.start_date" [disabled]="!permissions().can_edit_content">
                </div>
                <div class="fg">
                  <label class="fl" for="f-projecttaskpan-9">{{ t('panel.fields.endDate') }}</label>
                  <input id="f-projecttaskpan-9" class="fi" type="date" [(ngModel)]="form.end_date" [disabled]="!permissions().can_edit_content">
                </div>
                <div class="fg">
                  <label class="fl" for="f-projecttaskpan-10">{{ t('panel.fields.endTime') }}</label>
                  <input id="f-projecttaskpan-10" class="fi" type="time" [(ngModel)]="form.end_time"
                         [disabled]="!permissions().can_edit_content || !form.end_date">
                  <span class="field-hint">{{ t('panel.fields.endTimeHint') }}</span>
                </div>
                @if (isEndDateChanged()) {
                  <div class="fg full">
                    <label class="fl" for="f-projecttaskpan-11">{{ t('panel.endDateChange.reason') }}</label>
                    <input id="f-projecttaskpan-11" class="fi" [(ngModel)]="endDateChangeReason" maxlength="500"
                           [placeholder]="t('panel.endDateChange.placeholder')">
                    <span class="field-hint">{{ t('panel.endDateChange.hint') }}</span>
                  </div>
                }
              </div>

              <div class="fgrid">
                <div class="fg">
                  <label class="fl" for="f-projecttaskpan-12">{{ t('panel.reminder.label') }}</label>
                  <select id="f-projecttaskpan-12" class="fsel" [(ngModel)]="form.reminder_type" [disabled]="!permissions().can_edit_content">
                    <option [ngValue]="null">{{ t('panel.reminder.none') }}</option>
                    @for (option of reminderOptions; track option.value) {
                      <option [ngValue]="option.value">{{ t(option.labelKey) }}</option>
                    }
                  </select>
                </div>
                @if (form.reminder_type === 'custom') {
                  <div class="fg">
                    <label class="fl" for="f-projecttaskpan-13">{{ t('panel.reminder.customDate') }}</label>
                    <input id="f-projecttaskpan-13" class="fi" type="datetime-local" [(ngModel)]="form.reminder_at" [disabled]="!permissions().can_edit_content">
                  </div>
                }
              </div>
              @if (form.reminder_type && form.reminder_type !== 'custom') {
                <div class="field-hint">
                  {{ t('panel.reminder.hint') }}
                </div>
              }

              <div class="fg">
                <label class="fl">{{ t('panel.fields.assignees') }}</label>
                <div class="assignee-list">
                  @for (member of members(); track member.user_id) {
                    <label class="assignee">
                      <input type="checkbox" [checked]="form.assignee_ids.includes(member.user_id)"
                             [disabled]="!permissions().can_edit_structure" (change)="toggleAssignee(member.user_id)">
                      {{ member.display_name }}
                    </label>
                  }
                </div>
              </div>

              @if (fields().length > 0 || canAddFields()) {
                <div class="sec-title">{{ t('panel.customFields.title') }}</div>
              }
              @if (fields().length > 0) {
                <div class="fgrid">
                  @for (field of fields(); track field.field_definition_id) {
                    <div class="fg">
                      <label class="fl">{{ field.name }} @if (field.is_required) { <span class="req">*</span> }</label>
                      @switch (field.field_type) {
                        @case ('text') {
                          <input class="fi" [(ngModel)]="form.values[field.field_definition_id]" [disabled]="!permissions().can_edit_content">
                        }
                        @case ('number') {
                          <input class="fi" type="number" [(ngModel)]="form.values[field.field_definition_id]" [disabled]="!permissions().can_edit_content">
                        }
                        @case ('date') {
                          <input class="fi" type="date" [(ngModel)]="form.values[field.field_definition_id]" [disabled]="!permissions().can_edit_content">
                        }
                        @case ('list') {
                          <select class="fsel" [(ngModel)]="form.values[field.field_definition_id]" [disabled]="!permissions().can_edit_content">
                            <option [ngValue]="null">—</option>
                            @for (option of field.options; track option) { <option [ngValue]="option">{{ option }}</option> }
                          </select>
                        }
                        @case ('money') {
                          <div class="money">
                            <input class="fi" type="number" step="0.01" [(ngModel)]="form.values[field.field_definition_id]"
                                   [disabled]="!permissions().can_edit_content">
                            <select class="fsel" [(ngModel)]="form.currencies[field.field_definition_id]"
                                    [disabled]="!permissions().can_edit_content">
                              @for (currency of currencies; track currency) { <option [ngValue]="currency">{{ currency }}</option> }
                            </select>
                          </div>
                        }
                      }
                    </div>
                  }
                </div>
              }

              @if (canAddFields()) {
                @if (availableFieldDefinitions().length > 0) {
                  <div class="add-field">
                    <select class="fsel" [(ngModel)]="newFieldId" [class.fi-err]="isFieldSubmitted && !newFieldId">
                      <option [ngValue]="null">{{ t('panel.customFields.selectField') }}</option>
                      @for (definition of availableFieldDefinitions(); track definition.id) {
                        <option [ngValue]="definition.id">{{ definition.name }}</option>
                      }
                    </select>
                    <button class="btn btn-g btn-sm" (click)="addField()">{{ t('panel.customFields.addButton') }}</button>
                  </div>
                  @if (isFieldSubmitted && !newFieldId) { <span class="ferr" role="alert">{{ t('card.errors.field') }}</span> }
                  <div class="field-hint">{{ t('panel.customFields.addHint') }}</div>
                } @else {
                  <div class="field-hint">
                    {{ t('panel.customFields.noneAvailable') }}
                  </div>
                }
              }

              @if (costsAccess(); as financeAccess) {
                <wt-project-task-costs
                  [projectId]="projectId()" [projectKey]="projectKey()" [taskId]="taskId()!" [access]="financeAccess"
                  [categories]="config().cost_categories" [tasks]="tasks()" (costsChanged)="costsChanged.emit()" />
              }

              @if (taskId(); as existingTaskId) {
                <wt-entity-attachments sourceType="project-task" [sourceId]="existingTaskId" />
                <div class="sec-title">{{ t('panel.chatTitle') }}</div>
                <wt-project-chat [projectId]="projectId()" [taskId]="existingTaskId" [canPost]="isProjectOpen()" />
              }

              @if (!isCreating()) {
                <button class="history-toggle" (click)="toggleHistory()">
                  {{ isHistoryOpen() ? '▾' : '▸' }} {{ t('panel.history.title') }}
                </button>
                @if (isHistoryOpen()) {
                  <ul class="history">
                    @for (entry of history(); track entry.id) {
                      <li>
                        <span class="muted">{{ entry.created_at | date:'d MMM y, HH:mm' }}</span>
                        <strong>{{ entry.user_name ?? t('panel.history.systemUser') }}</strong>
                        {{ describeHistoryEntry(entry) }}
                        @if (entry.review_comment; as comment) {
                          <div class="history-reason">{{ comment }}</div>
                        }
                        @if (entry.end_date_change_reason; as reason) {
                          <div class="history-reason">{{ t('panel.history.endDateChangeReason', { reason }) }}</div>
                        }
                      </li>
                    } @empty {
                      <li class="muted">{{ t('panel.history.empty') }}</li>
                    }
                  </ul>
                }
              }
            </div>

            <footer class="panel-foot">
              <wt-add-to-calendar [entry]="calendarEntry()" [showLabel]="true" />
              <span class="foot-spacer"></span>
              <button class="btn btn-g" (click)="closed.emit()">{{ 'actions.close' | transloco }}</button>
              @if (canSave()) {
                @if (isSaveSubmitted) { <wt-form-error-summary [count]="form.name.trim() ? 0 : 1" /> }
                <button class="btn btn-p" [disabled]="isSaving()" (click)="save()">
                  {{ isSaving() ? t('panel.saving') : (isCreating() ? t('panel.createTask') : ('actions.save' | transloco)) }}
                </button>
              }
            </footer>
          }
        </aside>
      </div>
    </ng-container>
  `,
  styles: [PROJECTS_SHARED_STYLES, `
    :host { display:block; height:auto; }
    .overlay { position:fixed; inset:0; background:rgba(0,0,0,.35); z-index:200; display:flex; justify-content:flex-end; }
    .panel { width:620px; max-width:100vw; height:100%; background:var(--surface); display:flex; flex-direction:column; box-shadow:var(--shadow-lg); }
    .panel-head { display:flex; align-items:flex-start; gap:12px; padding:18px 24px 14px; border-bottom:1px solid var(--gray-200); }
    .panel-body { flex:1; overflow-y:auto; padding:20px 24px; display:flex; flex-direction:column; gap:14px; }
    .panel-body > * { flex-shrink:0; }
    .deadline { display:flex; flex-wrap:wrap; align-items:center; gap:8px; margin-top:6px; }
    .deadline-label { font-size:12px; font-weight:700; text-transform:uppercase; letter-spacing:.4px; color:var(--gray-400); }
    .history-reason { color:var(--gray-500); font-style:italic; margin-top:1px; }
    /* The template's whitespace is collapsed, so the gap after the time is set here. */
    .history .muted { margin-right:6px; }
    .review { display:flex; flex-direction:column; gap:8px; padding:12px 14px; border-radius:8px; background:var(--orange-pale); border:1px solid var(--orange-muted); }
    /* A task the PM sent back reads like a message from them: who, when, and what to correct in a bubble. */
    .returned { display:flex; gap:12px; padding:14px 16px; border-radius:12px; background:#FFFBEB; border:1px solid #FDE68A; }
    .returned-avatar { flex:0 0 32px; width:32px; height:32px; border-radius:50%; background:#FEF3C7; color:#92400E; font-size:12px; font-weight:700; display:inline-flex; align-items:center; justify-content:center; }
    .returned-main { flex:1; min-width:0; display:flex; flex-direction:column; gap:8px; }
    .returned-line { display:flex; flex-wrap:wrap; align-items:baseline; gap:0 6px; font-size:14px; color:var(--gray-600); }
    .returned-line strong { color:var(--gray-800); }
    .returned-time { font-size:12px; color:var(--gray-500); white-space:nowrap; }
    .returned-bubble { background:var(--surface); border:1px solid #FDE68A; border-radius:4px 12px 12px 12px; padding:10px 14px; font-size:14px; color:var(--gray-900); white-space:pre-wrap; overflow-wrap:anywhere; }
    .returned-count { display:inline-block; font-size:12px; font-weight:600; color:#92400E; background:#FEF3C7; border:var(--pill-border); border-radius:10px; padding:2px 8px; }
    .review.submit { flex-direction:row; align-items:center; justify-content:space-between; gap:12px; background:var(--gray-50); border-color:var(--gray-200); }
    .review-title { font-size:14px; font-weight:700; color:var(--gray-800); }
    .review-comment { font-size:14px; color:var(--gray-800); white-space:pre-wrap; }
    .review-actions { display:flex; justify-content:flex-end; gap:8px; }
    .review-error { font-size:12px; color:#B91C1C; }
    .panel-foot { padding:14px 24px; border-top:1px solid var(--gray-200); display:flex; align-items:center; gap:8px; }
    .foot-spacer { flex:1; }
    .assignee-list { display:flex; flex-wrap:wrap; gap:6px 16px; }
    .assignee { display:flex; align-items:center; gap:6px; font-size:14px; color:var(--gray-700); }
    .money { display:grid; grid-template-columns:1fr 90px; gap:8px; }
    .add-field { display:flex; gap:8px; align-items:center; }
    .add-field .fsel { max-width:280px; }
    .field-hint { font-size:12px; color:var(--gray-400); }
    .history-toggle { align-self:flex-start; border:none; background:none; color:var(--gray-600); font-size:12px; font-weight:600; cursor:pointer; padding:0; font-family:inherit; }
    .history { list-style:none; padding:0; margin:0; display:flex; flex-direction:column; gap:6px; font-size:12px; color:var(--gray-700); }
    input:disabled, select:disabled, textarea:disabled { opacity:.75; cursor:not-allowed; }
  `],
})
export class ProjectTaskPanelComponent implements OnInit {
  private readonly api = inject(ProjectsApiService);
  private readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);
  private readonly transloco = inject(TranslocoService);
  private readonly tenantLabels = inject(TenantDefaultLabels);

  readonly projectId = input.required<string>();
  readonly projectKey = input.required<string>();
  readonly projectName = input('');
  /** null opens the panel for a new task. */
  readonly taskId = input.required<string | null>();
  readonly config = input.required<ProjectConfig>();
  readonly members = input.required<ProjectMember[]>();
  readonly fields = input.required<ProjectField[]>();
  readonly tasks = input.required<ProjectTask[]>();
  readonly isProjectOpen = input(true);
  /** The viewer's finance rights in this project; null hides every trace of costs. */
  readonly finance = input<ProjectFinanceAccess | null>(null);

  readonly closed = output<void>();
  readonly saved = output<void>();
  /** Emitted after the PM adds a custom field to the project from this panel. */
  readonly fieldsChanged = output<void>();
  /** Emitted after a cost item of this task was added, changed or deleted. */
  readonly costsChanged = output<void>();

  readonly currencies = CURRENCIES;
  readonly reminderOptions = REMINDER_OPTIONS;
  readonly isLoading = signal(true);
  readonly isSaving = signal(false);
  readonly isHistoryOpen = signal(false);
  readonly isReviewing = signal(false);
  readonly isReturning = signal(false);
  private readonly returnBox = viewChild<ElementRef<HTMLTextAreaElement>>('returnBox');
  returnComment = '';
  /** The form as sent for the task just loaded; a different one now means unsaved edits. */
  private loadedPayload = '';
  isReturnSubmitted = false;
  readonly history = signal<ProjectTaskHistoryEntry[]>([]);
  private readonly loadedTask = signal<ProjectTaskDetail | null>(null);
  /** The task as stored — the header shows its deadline state, not what is being typed. */
  readonly savedTask = this.loadedTask.asReadonly();

  readonly isCreating = computed(() => this.taskId() === null);
  readonly permissions = computed(() => this.loadedTask()?.permissions ?? CREATE_PERMISSIONS);
  readonly taskLabel = computed(() => {
    const task = this.loadedTask();
    return task ? `${this.projectKey()}-${task.task_number}` : this.projectKey();
  });

  // Dictionary items stay selectable when inactive only if the task already uses them.
  readonly selectableTypes = computed(() =>
    this.config().types.filter(type => type.is_active || type.id === this.loadedTask()?.type_id));
  readonly selectablePriorities = computed(() =>
    this.config().priorities.filter(priority => priority.is_active || priority.id === this.loadedTask()?.priority_id));
  readonly selectableStatuses = computed(() => {
    const task = this.loadedTask();
    if (!task) return this.config().statuses.filter(status => status.is_active);
    const allowed = new Set([task.status_id, ...task.permissions.allowed_status_ids]);
    return this.config().statuses.filter(status => allowed.has(status.id));
  });
  /**
   * The review status the user may hand the task over to — set only when they can and it is not there yet.
   * Not offered to whoever decides the review (the PM, the tenant admin): they would hand it over to themselves.
   */
  readonly submitStatusId = computed(() => {
    const task = this.loadedTask();
    if (!task || task.is_in_review || task.status_category === 'done' || task.permissions.can_edit_structure) return null;
    const allowed = new Set(task.permissions.allowed_status_ids);
    return this.config().statuses.find(status => status.is_review && status.is_active && allowed.has(status.id))?.id ?? null;
  });
  readonly parentCandidates = computed(() => {
    const excluded = this.descendantIdsOf(this.taskId());
    return this.tasks().filter(task => !excluded.has(task.id));
  });
  readonly canAddFields = computed(() => this.isProjectOpen() && this.permissions().can_edit_structure);
  readonly availableFieldDefinitions = computed(() => {
    const attachedIds = new Set(this.fields().map(field => field.field_definition_id));
    return this.config().field_definitions.filter(definition => definition.is_active && !attachedIds.has(definition.id));
  });
  // Built from the saved task, not the form: the export reflects what is stored.
  readonly calendarEntry = computed(() => {
    const task = this.loadedTask();
    if (!task) return null;
    return projectTaskCalendarEntry({
      projectId: this.projectId(), projectKey: this.projectKey(), projectName: this.projectName(),
      taskId: task.id, taskNumber: task.task_number, name: task.name, endDate: task.end_date,
    });
  });
  // Costs are shown to finance readers on every saved task. A participant who
  // may only add own costs gets the section just on tasks assigned to them —
  // the API refuses their cost on any other task.
  readonly costsAccess = computed(() => {
    const finance = this.finance();
    const task = this.loadedTask();
    if (!finance || !task) return null;
    if (finance.can_read) return finance;
    const myId = this.auth.user()?.id;
    const isAssignedToMe = task.assignees.some(assignee => assignee.user_id === myId);
    return finance.can_add_own_costs && isAssignedToMe ? finance : null;
  });
  readonly canSave = computed(() => {
    const permissions = this.permissions();
    return permissions.can_edit_content || permissions.can_edit_structure || permissions.allowed_status_ids.length > 0;
  });

  form: TaskForm = this.emptyForm();
  newFieldId: string | null = null;
  isSaveSubmitted = false;
  isFieldSubmitted = false;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  endDateChangeReason = '';

  ngOnInit(): void {
    const taskId = this.taskId();
    if (taskId === null) {
      const activeStatuses = this.config().statuses.filter(status => status.is_active);
      const initialStatus = activeStatuses.find(status => status.category === 'todo') ?? activeStatuses[0];
      this.form.status_id = initialStatus?.id ?? null;
      for (const field of this.fields()) {
        if (field.field_type === 'money') this.form.currencies[field.field_definition_id] = DEFAULT_CURRENCY;
      }
      this.isLoading.set(false);
      return;
    }
    this.api.getTask(this.projectId(), taskId).subscribe({
      next: task => {
        this.applyLoadedTask(task);
        this.isLoading.set(false);
      },
      error: err => {
        this.toast.error(localizedApiErrorMessage(err?.error?.error, this.transloco) ?? this.transloco.translate('projects.panel.loadFailed'));
        this.closed.emit();
      },
    });
  }

  // A reason is asked for only when an end date that already existed is moved or removed.
  isEndDateChanged(): boolean {
    const storedEndDate = this.loadedTask()?.end_date ?? null;
    return storedEndDate !== null && (this.form.end_date || null) !== storedEndDate;
  }

  toggleAssignee(userId: string): void {
    const selected = this.form.assignee_ids;
    this.form.assignee_ids = selected.includes(userId) ? selected.filter(id => id !== userId) : [...selected, userId];
  }

  addField(): void {
    const fieldId = this.newFieldId;
    if (!fieldId) {
      this.isFieldSubmitted = true;
      return;
    }
    this.isFieldSubmitted = false;
    const fields = [
      ...this.fields().map(field => ({ field_definition_id: field.field_definition_id, is_required: field.is_required })),
      { field_definition_id: fieldId, is_required: false },
    ];
    this.api.replaceProjectFields(this.projectId(), fields).subscribe({
      next: () => {
        this.newFieldId = null;
        this.form.currencies[fieldId] = DEFAULT_CURRENCY;
        this.fieldsChanged.emit();
      },
      error: err => this.toast.error(localizedApiErrorMessage(err?.error?.error, this.transloco) ?? this.transloco.translate('projects.panel.customFields.addFailed')),
    });
  }

  toggleHistory(): void {
    const willOpen = !this.isHistoryOpen();
    this.isHistoryOpen.set(willOpen);
    if (willOpen) this.loadHistory();
  }

  /** Up to two initials for the round badge next to a name; a dash for a deleted account. */
  initialsOf(name: string | null): string {
    const initials = (name ?? '').split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0].toUpperCase()).join('');
    return initials || '–';
  }

  startReturn(): void {
    this.isReturning.set(true);
    // The box exists only after the next render.
    setTimeout(() => this.returnBox()?.nativeElement.focus());
  }

  review(decision: 'accept' | 'return'): void {
    const taskId = this.taskId();
    if (taskId === null) return;
    if (decision === 'return' && !this.returnComment.trim()) {
      this.isReturnSubmitted = true;
      return;
    }
    if (!this.hasUnsavedEdits()) {
      this.finishReviewStep(this.sendDecision(taskId, decision), decision === 'accept' ? 'accepted' : 'returned');
      return;
    }
    if (!this.isNameFilled()) return;
    // What the reviewer changed in the form is saved first; the decision alone sets the status.
    const { status_id: _status, ...edits } = this.buildPayload();
    this.finishReviewStep(
      this.api.updateTask(this.projectId(), taskId, edits).pipe(switchMap(() => this.sendDecision(taskId, decision))),
      decision === 'accept' ? 'accepted' : 'returned',
    );
  }

  private sendDecision(taskId: string, decision: 'accept' | 'return'): Observable<ProjectTaskDetail> {
    return this.api.reviewTask(this.projectId(), taskId, decision, decision === 'return' ? this.returnComment.trim() : undefined);
  }

  /** True when the form differs from the task as it was loaded. */
  private hasUnsavedEdits(): boolean {
    return JSON.stringify(this.buildPayload()) !== this.loadedPayload;
  }

  private isNameFilled(): boolean {
    this.isSaveSubmitted = !this.form.name.trim();
    if (this.isSaveSubmitted) scrollToFirstError(this.host.nativeElement);
    return !this.isSaveSubmitted;
  }

  submitForReview(reviewStatusId: string): void {
    const taskId = this.taskId();
    if (taskId === null) return;
    // Edits made in the form go with the hand-over, so they are not lost when the panel closes.
    const hasEdits = this.hasUnsavedEdits();
    if (hasEdits && !this.isNameFilled()) return;
    const payload = hasEdits ? { ...this.buildPayload(), status_id: reviewStatusId } : { status_id: reviewStatusId };
    this.finishReviewStep(this.api.updateTask(this.projectId(), taskId, payload), 'submitted');
  }

  private finishReviewStep(request: Observable<ProjectTaskDetail>, doneKey: 'accepted' | 'returned' | 'submitted'): void {
    this.isReviewing.set(true);
    request.subscribe({
      next: () => {
        this.isReviewing.set(false);
        this.toast.success(this.transloco.translate(`projects.panel.review.${doneKey}`));
        this.saved.emit();
      },
      error: err => {
        this.isReviewing.set(false);
        this.toast.error(localizedApiErrorMessage(err?.error?.error, this.transloco) ?? this.transloco.translate('projects.panel.review.failed'));
      },
    });
  }

  describeHistoryEntry(entry: ProjectTaskHistoryEntry): string {
    if (entry.action === 'project_task_created') return this.transloco.translate('projects.panel.history.created');
    if (entry.review_decision === 'accepted') return this.transloco.translate('projects.panel.history.reviewAccepted');
    if (entry.review_decision === 'returned') return this.transloco.translate('projects.panel.history.reviewReturned');
    const fields = Object.keys(entry.after_state ?? {})
      .map(field => {
        const labelKey = HISTORY_FIELD_LABEL_KEYS[field];
        return labelKey ? this.transloco.translate(`projects.${labelKey}`) : field;
      })
      .join(', ');
    const statusChange = this.describeStatusChange(entry);
    return statusChange
      ? this.transloco.translate('projects.panel.history.changedWithStatus', { fields, ...statusChange })
      : this.transloco.translate('projects.panel.history.changed', { fields });
  }

  save(): void {
    if (!this.isNameFilled()) return;
    const taskId = this.taskId();
    const payload = this.buildPayload();
    const request = taskId === null
      ? this.api.createTask(this.projectId(), payload)
      : this.api.updateTask(this.projectId(), taskId, payload);

    this.isSaving.set(true);
    request.subscribe({
      next: () => {
        this.isSaving.set(false);
        this.toast.success(this.transloco.translate(taskId === null ? 'projects.panel.created' : 'projects.panel.saved'));
        this.saved.emit();
      },
      error: err => {
        this.isSaving.set(false);
        this.toast.error(localizedApiErrorMessage(err?.error?.error, this.transloco) ?? this.transloco.translate('projects.panel.saveFailed'));
      },
    });
  }

  private emptyForm(): TaskForm {
    return {
      name: '', description: '', type_id: null, status_id: null, priority_id: null,
      start_date: null, end_date: null, end_time: null, parent_task_id: null, assignee_ids: [],
      reminder_type: null, reminder_at: '',
      values: {}, currencies: {},
    };
  }

  private applyLoadedTask(task: ProjectTaskDetail): void {
    const values: TaskForm['values'] = {};
    const currencies: TaskForm['currencies'] = {};
    for (const field of this.fields()) {
      const stored = task.custom_values[field.field_definition_id] ?? null;
      if (field.field_type === 'money') {
        const money = stored as MoneyValue | null;
        values[field.field_definition_id] = money?.amount ?? null;
        currencies[field.field_definition_id] = money?.currency ?? DEFAULT_CURRENCY;
      } else {
        values[field.field_definition_id] = stored as string | number | null;
      }
    }
    this.form = {
      name: task.name,
      description: task.description ?? '',
      type_id: task.type_id,
      status_id: task.status_id,
      priority_id: task.priority_id,
      start_date: task.start_date,
      end_date: task.end_date,
      end_time: task.end_time,
      parent_task_id: task.parent_task_id,
      assignee_ids: task.assignees.map(assignee => assignee.user_id),
      reminder_type: task.reminder_type,
      reminder_at: task.reminder_type === 'custom' && task.reminder_at ? toLocalDateTimeInput(task.reminder_at) : '',
      values,
      currencies,
    };
    this.loadedTask.set(task);
    this.loadedPayload = JSON.stringify(this.buildPayload());
  }

  // Sends only the groups of fields this user may change; the backend rejects the rest.
  private buildPayload(): ProjectTaskPayload {
    const permissions = this.permissions();
    const payload: ProjectTaskPayload = {};
    if (permissions.can_edit_content) {
      payload.name = this.form.name.trim();
      payload.description = this.form.description.trim() || null;
      payload.type_id = this.form.type_id;
      payload.priority_id = this.form.priority_id;
      payload.start_date = this.form.start_date || null;
      payload.end_date = this.form.end_date || null;
      // An hour belongs to a due date; the browser may also hand back seconds.
      payload.end_time = payload.end_date && this.form.end_time ? this.form.end_time.slice(0, 5) : null;
      if (this.isEndDateChanged()) payload.end_date_change_reason = this.endDateChangeReason.trim() || null;
      payload.custom_values = this.collectCustomValues();
      payload.reminder_type = this.form.reminder_type;
      if (this.form.reminder_type === 'custom') {
        payload.reminder_at = this.form.reminder_at ? new Date(this.form.reminder_at).toISOString() : null;
      }
    }
    if (permissions.can_edit_structure) {
      payload.parent_task_id = this.form.parent_task_id;
      payload.assignee_ids = this.form.assignee_ids;
    }
    if (this.form.status_id) payload.status_id = this.form.status_id;
    return payload;
  }

  private collectCustomValues(): Record<string, ProjectCustomValue> {
    const collected: Record<string, ProjectCustomValue> = {};
    for (const field of this.fields()) {
      const fieldId = field.field_definition_id;
      const value = this.form.values[fieldId];
      const isEmpty = value === null || value === undefined || value === '';
      if (isEmpty) {
        collected[fieldId] = null;
      } else if (field.field_type === 'money') {
        collected[fieldId] = { amount: Number(value), currency: this.form.currencies[fieldId] ?? DEFAULT_CURRENCY };
      } else if (field.field_type === 'number') {
        collected[fieldId] = Number(value);
      } else {
        collected[fieldId] = String(value);
      }
    }
    return collected;
  }

  private descendantIdsOf(taskId: string | null): Set<string> {
    const excluded = new Set<string>();
    if (taskId === null) return excluded;
    excluded.add(taskId);
    let hasGrown = true;
    while (hasGrown) {
      hasGrown = false;
      for (const task of this.tasks()) {
        if (task.parent_task_id && excluded.has(task.parent_task_id) && !excluded.has(task.id)) {
          excluded.add(task.id);
          hasGrown = true;
        }
      }
    }
    return excluded;
  }

  private describeStatusChange(entry: ProjectTaskHistoryEntry): { from: string; to: string } | null {
    const fromId = entry.before_state?.['status_id'];
    const toId = entry.after_state?.['status_id'];
    if (typeof fromId !== 'string' || typeof toId !== 'string') return null;
    const nameOf = (id: string) => {
      const name = this.config().statuses.find(status => status.id === id)?.name;
      return name ? this.tenantLabels.label('projectStatuses', name) : '?';
    };
    return { from: nameOf(fromId), to: nameOf(toId) };
  }

  private loadHistory(): void {
    const taskId = this.taskId();
    if (taskId === null) return;
    this.api.listTaskHistory(this.projectId(), taskId).subscribe({
      next: history => this.history.set(history),
      error: err => this.toast.error(localizedApiErrorMessage(err?.error?.error, this.transloco) ?? this.transloco.translate('projects.panel.history.loadFailed')),
    });
  }
}
