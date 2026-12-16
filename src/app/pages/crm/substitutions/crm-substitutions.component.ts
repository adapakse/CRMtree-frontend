import { Component, OnInit, inject, signal, computed, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TranslocoDirective, TranslocoPipe, TranslocoService, provideTranslocoScope } from '@jsverse/transloco';
import { AuthService } from '../../../core/auth/auth.service';
import {
  SubstitutionsService, Absence, AbsenceReason, CrmUserOption, CrmGroupOption,
} from '../../../core/services/substitutions.service';
import { localizedApiErrorMessage } from '../../../core/services/api-error.util';
import { ConfirmService } from '../../../core/services/confirm.service';

interface AbsenceForm {
  absent_user_id: string;
  substitute_user_id: string;
  starts_on: string;
  ends_on: string;
  reason: AbsenceReason;
  note: string;
}

interface FieldErrors {
  substitute?: string;
  dateFrom?: string;
  dateTo?: string;
  range?: string;
}

type ListState = 'loading' | 'error' | 'ready';

const REASON_LABEL: Record<AbsenceReason, string> = {
  vacation:   'crm.substitutions.reasons.vacation',
  sick_leave: 'crm.substitutions.reasons.sick_leave',
  other:      'crm.substitutions.reasons.other',
};

@Component({
  selector: 'wt-crm-substitutions',
  standalone: true,
  imports: [CommonModule, FormsModule, TranslocoDirective, TranslocoPipe],
  providers: [provideTranslocoScope('crm')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
<ng-container *transloco="let t; prefix: 'crm'">
<div class="card">
  <h2 class="card-title"><i class="ei ei-refresh"></i> {{ t('substitutions.title') }}</h2>
  <p class="card-hint">
    {{ t('substitutions.hint') }}
  </p>

  <div class="form-grid">
      <label>
        <span>{{ t('substitutions.fields.absentPerson') }}</span>
        <select *ngIf="canManageForOthers(); else absentSelf"
                [(ngModel)]="form.absent_user_id" (ngModelChange)="onAbsentChange()">
          <option [value]="myId()">{{ myName() }}</option>
          <option *ngFor="let u of selectableAbsentUsers()" [value]="u.id">{{ u.display_name }}</option>
        </select>
        <ng-template #absentSelf>
          <input type="text" [value]="myName()" disabled>
        </ng-template>
      </label>

      <label>
        <span>{{ t('substitutions.fields.reason') }}</span>
        <select [(ngModel)]="form.reason">
          <option value="vacation">{{ t('substitutions.reasons.vacation') }}</option>
          <option value="sick_leave">{{ t('substitutions.reasons.sick_leave') }}</option>
          <option value="other">{{ t('substitutions.reasons.other') }}</option>
        </select>
      </label>

      <label>
        <span>{{ t('substitutions.fields.dateFrom') }}</span>
        <input type="date" [(ngModel)]="form.starts_on"
               [class.invalid]="submitted() && !!errors().dateFrom">
        <span class="field-err" *ngIf="submitted() && errors().dateFrom">{{ errors().dateFrom }}</span>
      </label>

      <label>
        <span>{{ t('substitutions.fields.dateTo') }}</span>
        <input type="date" [(ngModel)]="form.ends_on" [attr.min]="form.starts_on || null"
               [class.invalid]="(submitted() || !!form.ends_on) && !!errors().dateTo">
        <span class="field-err" *ngIf="(submitted() || !!form.ends_on) && errors().dateTo">{{ errors().dateTo }}</span>
      </label>

      <label>
        <span>{{ t('substitutions.fields.substitute') }}</span>
        <select [(ngModel)]="form.substitute_user_id"
                [class.invalid]="(submitted() && !!errors().substitute) || substituteAbsentConflict()">
          <option value="">{{ t('substitutions.form.choose') }}</option>
          <option *ngFor="let u of substituteOptions()" [value]="u.id">{{ u.display_name }}</option>
        </select>
        <span class="field-err" *ngIf="substituteAbsentConflict()">
          {{ t('substitutions.form.substituteAbsentHint') }}
        </span>
        <span class="field-err"
              *ngIf="submitted() && errors().substitute && !substituteAbsentConflict()">
          {{ errors().substitute }}
        </span>
      </label>

      <label class="span-2">
        <span>{{ t('substitutions.form.noteOptional') }}</span>
        <textarea rows="2" maxlength="2000" [(ngModel)]="form.note"
                  [placeholder]="t('substitutions.form.notePlaceholder')"></textarea>
      </label>
    </div>

    <div class="form-actions">
      <button class="btn btn-p" (click)="submit()" [disabled]="saving()">
        {{ saving() ? t('leadsList.saving') : t('substitutions.form.submit') }}
      </button>
      <span *ngIf="rangeConflict()" class="msg-error">{{ errors().range }}</span>
      <span *ngIf="submitted() && hasErrors() && !saving() && !rangeConflict()" class="msg-error">
        {{ t('substitutions.form.fixErrors') }}
      </span>
      <span *ngIf="formError()" class="msg-error">{{ formError() }}</span>
      <span *ngIf="okMsg()" class="msg-ok">{{ okMsg() }}</span>
    </div>

  <div class="subs-section">
    <h3 class="sub-title">{{ canManageForOthers() ? t('substitutions.list.titleOwnAndTeam') : t('substitutions.list.titleOwn') }}</h3>

    <ng-container [ngSwitch]="listState()">
      <div *ngSwitchCase="'loading'" class="state">{{ 'states.loading' | transloco }}</div>

      <div *ngSwitchCase="'error'" class="state state-error">
        <span>{{ t('substitutions.list.loadFailed') }}</span>
        <button class="btn btn-g btn-sm" (click)="reload()">{{ t('substitutions.list.retry') }}</button>
      </div>

      <ng-container *ngSwitchCase="'ready'">
        <div *ngIf="cancelError()" class="msg-error block">{{ cancelError() }}</div>

        <div *ngIf="ownCurrentAbsences().length === 0" class="state muted">
          {{ t('substitutions.list.empty') }}
        </div>

        <div *ngIf="ownCurrentAbsences().length" class="table-wrap">
          <table class="subs-table">
            <thead>
              <tr>
                <th>{{ t('substitutions.fields.absentPerson') }}</th>
                <th class="period">{{ t('substitutions.fields.period') }}</th>
                <th>{{ t('substitutions.fields.substitute') }}</th>
                <th>{{ t('substitutions.fields.reason') }}</th>
                <th>{{ t('substitutions.fields.status') }}</th>
                <th class="col-action">{{ t('substitutions.fields.action') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr *ngFor="let a of ownCurrentAbsences()">
                <td class="strong">{{ a.absent_user_name }}</td>
                <td class="nowrap period">{{ fmtDate(a.starts_on) }} – {{ fmtDate(a.ends_on) }}</td>
                <td>{{ a.substitute_user_name }}</td>
                <td>{{ reasonLabel(a.reason) }}</td>
                <td><span class="badge" [class]="statusClass(a)">{{ statusLabel(a) }}</span></td>
                <td class="col-action">
                  <button *ngIf="canCancel(a); else noAction" type="button" class="btn btn-g btn-sm"
                          (click)="cancel(a)" [disabled]="cancellingId() === a.id">
                    {{ cancellingId() === a.id ? t('substitutions.cancel.inProgress') : t('substitutions.cancel.action') }}
                  </button>
                  <ng-template #noAction><span class="dash">—</span></ng-template>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div *ngIf="ownHistoryAbsences().length" class="history">
          <button type="button" class="history-toggle"
                  (click)="toggleHistory()"
                  [attr.aria-expanded]="historyOpen()">
            {{ historyOpen() ? '▾' : '▸' }} {{ t('substitutions.history.toggle', { count: ownHistoryAbsences().length }) }}
          </button>

          <ng-container *ngIf="historyOpen()">
            <div class="table-wrap">
              <table class="subs-table">
                <thead>
                  <tr>
                    <th>{{ t('substitutions.fields.absentPerson') }}</th>
                    <th class="period">{{ t('substitutions.fields.period') }}</th>
                    <th>{{ t('substitutions.fields.substitute') }}</th>
                    <th>{{ t('substitutions.fields.reason') }}</th>
                    <th>{{ t('substitutions.fields.status') }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr *ngFor="let a of historyPageRows()">
                    <td class="strong">{{ a.absent_user_name }}</td>
                    <td class="nowrap period">{{ fmtDate(a.starts_on) }} – {{ fmtDate(a.ends_on) }}</td>
                    <td>{{ a.substitute_user_name }}</td>
                    <td>{{ reasonLabel(a.reason) }}</td>
                    <td><span class="badge" [class]="statusClass(a)">{{ statusLabel(a) }}</span></td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div *ngIf="historyTotalPages() > 1" class="pager">
              <button type="button" class="pager-btn" [attr.aria-label]="t('substitutions.pager.previous')"
                      [disabled]="historyPageClamped() === 1"
                      (click)="historyGoto(historyPageClamped() - 1)">‹</button>
              <button type="button" class="pager-num" *ngFor="let p of historyPagesArray()"
                      [class.active]="p === historyPageClamped()"
                      (click)="historyGoto(p)">{{ p }}</button>
              <button type="button" class="pager-btn" [attr.aria-label]="t('substitutions.pager.next')"
                      [disabled]="historyPageClamped() === historyTotalPages()"
                      (click)="historyGoto(historyPageClamped() + 1)">›</button>
            </div>
          </ng-container>
        </div>
      </ng-container>
    </ng-container>
  </div>

  <div class="subs-section">
    <h3 class="sub-title">{{ t('substitutions.covering.title') }}</h3>

    <ng-container [ngSwitch]="listState()">
      <div *ngSwitchCase="'loading'" class="state">{{ 'states.loading' | transloco }}</div>

      <div *ngSwitchCase="'error'" class="state state-error">
        <span>{{ t('substitutions.list.loadFailed') }}</span>
        <button class="btn btn-g btn-sm" (click)="reload()">{{ t('substitutions.list.retry') }}</button>
      </div>

      <ng-container *ngSwitchCase="'ready'">
        <div *ngIf="coveringAbsences().length === 0" class="state muted">
          {{ t('substitutions.covering.empty') }}
        </div>

        <div *ngIf="coveringAbsences().length" class="table-wrap">
          <table class="subs-table">
            <thead>
              <tr>
                <th>{{ t('substitutions.fields.absentPerson') }}</th>
                <th>{{ t('substitutions.fields.period') }}</th>
                <th>{{ t('substitutions.fields.reason') }}</th>
                <th>{{ t('substitutions.fields.status') }}</th>
                <th class="col-note">{{ t('substitutions.fields.note') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr *ngFor="let a of coveringAbsences()">
                <td class="strong">{{ a.absent_user_name }}</td>
                <td class="nowrap">{{ fmtDate(a.starts_on) }} – {{ fmtDate(a.ends_on) }}</td>
                <td>{{ reasonLabel(a.reason) }}</td>
                <td><span class="badge" [class]="statusClass(a)">{{ statusLabel(a) }}</span></td>
                <td class="col-note">
                  <ng-container *ngIf="a.note; else noNote">
                    <span class="note-text">{{ (isNoteExpanded(a.id) || !isLongNote(a.note)) ? a.note : (a.note | slice:0:90) + '…' }}</span>
                    <button *ngIf="isLongNote(a.note)" type="button" class="note-toggle" (click)="toggleNote(a.id)">
                      {{ isNoteExpanded(a.id) ? t('substitutions.note.collapse') : t('substitutions.note.expand') }}
                    </button>
                  </ng-container>
                  <ng-template #noNote><span class="dash">—</span></ng-template>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </ng-container>
    </ng-container>
  </div>

</div>
</ng-container>
  `,
  styles: [`
    :host { display:block; }

    .card { padding:24px; }
    .card-title { font-family:'Sora',sans-serif; font-size:16px; font-weight:700; color:var(--gray-800); margin:0 0 4px; display:flex; align-items:center; gap:8px; }
    .card-hint { font-size:12px; color:var(--gray-500); margin:0 0 20px; line-height:1.5; }

    .subs-section { margin-top:24px; padding-top:20px; border-top:1px solid var(--gray-100); }
    .sub-title { font-family:'Sora',sans-serif; font-size:14px; font-weight:700; color:var(--gray-800); margin:0 0 12px; }

    .form-grid { display:grid; grid-template-columns:1fr 1fr; gap:16px; }
    .form-grid .span-2 { grid-column:1 / -1; }
    .form-grid label { display:flex; flex-direction:column; gap:4px; font-size:12px; font-weight:600;
      color:var(--gray-700); text-transform:uppercase; letter-spacing:.4px; }
    .form-grid input, .form-grid textarea {
      font:inherit; text-transform:none; letter-spacing:0; font-weight:400; font-size:14px;
      padding:8px 12px; border:1px solid var(--gray-200); border-radius:10px; color:var(--gray-800); outline:none; box-sizing:border-box; background:var(--surface); }
    .form-grid input { height:36px; }
    .form-grid select { text-transform:none; letter-spacing:0; height:36px; box-sizing:border-box; }
    .form-grid input:focus, .form-grid textarea:focus { border-color:var(--orange-strong); }
    /* salesperson: „Osoba nieobecna" to on sam — pole tylko do odczytu, lekko wyszarzone */
    .form-grid input:disabled { background:var(--gray-100); color:var(--gray-500); cursor:not-allowed; }
    .form-grid .invalid { border-color:#dc2626; }
    .field-err { font-size:12px; font-weight:400; text-transform:none; letter-spacing:0; color:oklch(from #dc2626 max(l, var(--text-min-l)) c h); }

    .form-actions { display:flex; gap:8px 12px; align-items:center; flex-wrap:wrap; margin-top:16px; }
    .msg-error { font-size:12px; color:oklch(from #dc2626 max(l, var(--text-min-l)) c h); }
    .msg-error.block { display:block; margin-bottom:12px; }
    .msg-ok { font-size:12px; color:oklch(from #16a34a max(l, var(--text-min-l)) c h); font-weight:600; }

    .state { font-size:12px; color:var(--gray-700); padding:8px 0; }
    .state.muted { color:var(--gray-400); font-style:italic; }
    .state-error { display:flex; align-items:center; gap:12px; color:oklch(from #b91c1c max(l, var(--text-min-l)) c h); }

    .table-wrap { overflow-x:auto; margin-top:4px; }
    .subs-table { width:100%; border-collapse:collapse; font-size:14px; }
    .subs-table th { text-align:left; font-size:10px; font-weight:700; color:var(--gray-500);
      text-transform:uppercase; letter-spacing:.4px; padding:8px 12px;
      border-bottom:1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface)); white-space:nowrap; }
    .subs-table td { padding:10px 12px; border-bottom:1px solid var(--gray-100); color:var(--gray-700); vertical-align:top; }
    .subs-table tbody tr:last-child td { border-bottom:none; }
    .subs-table tbody tr:hover td { background:var(--gray-50); }
    .subs-table .strong { font-weight:700; color:var(--gray-800); }
    .subs-table .nowrap { white-space:nowrap; }
    .subs-table th.period, .subs-table td.period { min-width:200px; }
    .subs-table th.col-action, .subs-table td.col-action { text-align:right; white-space:nowrap; }
    .subs-table .col-note { max-width:320px; }
    .subs-table .dash { color:var(--gray-400); }
    .note-text { white-space:pre-wrap; }
    .note-toggle { margin-left:6px; background:none; border:none; padding:0; cursor:pointer;
      color:var(--orange-text); font-size:12px; font-weight:600; }

    .history { margin-top:16px; }
    .history-toggle { background:none; border:none; padding:4px 0; cursor:pointer;
      font-size:12px; font-weight:700; color:var(--gray-500); letter-spacing:.3px; }
    .history-toggle:hover { color:var(--gray-700); }

    .pager { display:flex; align-items:center; gap:8px; margin-top:12px; }
    .pager-btn, .pager-num {
      min-width:32px; height:32px; padding:0 8px; border:1px solid var(--gray-200); border-radius:999px;
      background:var(--surface); color:var(--gray-700); font-size:12px; font-weight:600; cursor:pointer; }
    .pager-btn:disabled { opacity:.4; cursor:not-allowed; }
    .pager-num.active { background:var(--orange-strong); color:white; border-color:var(--orange-strong); }
    .pager-btn:hover:not(:disabled), .pager-num:hover:not(.active) { background:var(--gray-50); }

    .badge { display:inline-block; padding:2px 8px; border-radius:12px; font-size:12px; font-weight:600; white-space:nowrap; }
    .badge.upcoming  { background:color-mix(in srgb, #eff6ff var(--tint-mix), var(--surface)); color:oklch(from #1d4ed8 max(l, var(--text-min-l)) c h); }
    .badge.active    { background:color-mix(in srgb, #F0FDF4 var(--tint-mix), var(--surface)); color:oklch(from #15803d max(l, var(--text-min-l)) c h); }
    .badge.ended     { background:var(--gray-100); color:var(--gray-500); }
    .badge.cancelled { background:color-mix(in srgb, #FFF1F2 var(--tint-mix), var(--surface)); color:oklch(from #be123c max(l, var(--text-min-l)) c h); }

    @media (max-width: 640px) {
      .form-grid { grid-template-columns:1fr; }
    }
  `],
})
export class CrmSubstitutionsComponent implements OnInit {
  private svc  = inject(SubstitutionsService);
  private readonly confirmDialog = inject(ConfirmService);
  private auth = inject(AuthService);
  private transloco = inject(TranslocoService);

  loading      = signal(true);
  loadError    = signal(false);
  saving       = signal(false);
  submitted    = signal(false);
  formError    = signal('');
  okMsg        = signal('');
  cancellingId = signal<string | null>(null);
  cancelError  = signal('');

  absences = signal<Absence[]>([]);
  users    = signal<CrmUserOption[]>([]);
  groups   = signal<CrmGroupOption[]>([]);
  expandedNotes = signal<Set<string>>(new Set());

  private readonly NOTE_TRUNCATE = 90;

  form: AbsenceForm = this.blankForm();

  myId = computed(() => this.auth.currentUser?.id ?? '');
  myName = computed(() => {
    const u = this.auth.currentUser as any;
    return u?.display_name || u?.email || this.transloco.translate('crm.substitutions.selfFallback');
  });

  // Mirrors the backend CRM roles — no separate permission system on the frontend.
  isAdmin   = computed(() => this.auth.isAdmin());
  isManager = computed(() => !this.auth.isAdmin() && this.auth.currentUser?.crm_role === 'sales_manager');
  canManageForOthers = computed(() => this.isAdmin() || this.isManager());

  otherUsers = computed(() => this.users().filter(u => u.id !== this.myId()));

  // Active CRM user IDs from the manager's group(s) (union). Empty for other roles.
  private myGroupUserIds = computed(() => {
    const me = this.myId();
    const ids = new Set<string>();
    for (const g of this.groups()) {
      if (g.user_ids.includes(me)) g.user_ids.forEach(id => ids.add(id));
    }
    return ids;
  });

  // People selectable as "absent" (besides "me" — that is a separate, first option):
  //  admin   → every active CRM user in the company,
  //  manager → active CRM users from their group.
  selectableAbsentUsers = computed(() => {
    const base = this.otherUsers();
    if (this.isAdmin()) return base;
    if (this.isManager()) return base.filter(u => this.myGroupUserIds().has(u.id));
    return [];
  });

  ownAbsences = computed(() => this.absences().filter(a => a.substitute_user_id !== this.myId()));
  coveringAbsences = computed(() => this.absences().filter(a => a.substitute_user_id === this.myId()));

  // The main table only shows "Trwa" / "Nadchodzące" entries; ended and cancelled
  // go into the collapsible "Historia" (same already-fetched data — no new endpoint).
  private isHistoryAbsence(a: Absence): boolean {
    const cls = this.statusClass(a);
    return cls === 'ended' || cls === 'cancelled';
  }
  ownCurrentAbsences = computed(() => this.ownAbsences().filter(a => !this.isHistoryAbsence(a)));
  ownHistoryAbsences = computed(() => this.ownAbsences().filter(a => this.isHistoryAbsence(a)));

  // History — a single, collapsed-by-default section with pagination (5/page, newest first).
  historyOpen = signal(false);
  historyPage = signal(1);
  private readonly HISTORY_PAGE_SIZE = 5;

  private ownHistorySorted = computed(() =>
    [...this.ownHistoryAbsences()].sort((a, b) =>
      b.starts_on.localeCompare(a.starts_on) || b.created_at.localeCompare(a.created_at)));

  historyTotalPages = computed(() =>
    Math.max(1, Math.ceil(this.ownHistorySorted().length / this.HISTORY_PAGE_SIZE)));

  historyPageClamped = computed(() =>
    Math.min(Math.max(1, this.historyPage()), this.historyTotalPages()));

  historyPageRows = computed(() => {
    const start = (this.historyPageClamped() - 1) * this.HISTORY_PAGE_SIZE;
    return this.ownHistorySorted().slice(start, start + this.HISTORY_PAGE_SIZE);
  });

  historyPagesArray = computed(() =>
    Array.from({ length: this.historyTotalPages() }, (_, i) => i + 1));

  toggleHistory(): void {
    const opening = !this.historyOpen();
    this.historyOpen.set(opening);
    if (opening) this.historyPage.set(1);
  }

  historyGoto(p: number): void {
    this.historyPage.set(Math.min(Math.max(1, p), this.historyTotalPages()));
  }

  listState(): ListState {
    if (this.loading()) return 'loading';
    if (this.loadError()) return 'error';
    return 'ready';
  }

  // Substitute: active CRM users, excluding the absent person and anyone who is
  // themselves absent in an overlapping window (when both dates are set).
  substituteOptions(): CrmUserOption[] {
    const absentId = this.form.absent_user_id || this.myId();
    const from = this.form.starts_on;
    const to = this.form.ends_on;
    return this.users().filter(u => {
      if (u.id === absentId) return false;
      if (from && to && this.isUserAbsentInRange(u.id, from, to)) return false;
      return true;
    });
  }

  private isUserAbsentInRange(userId: string, from: string, to: string): boolean {
    return this.absences().some(a =>
      a.absent_user_id === userId &&
      !a.cancelled_at &&
      a.starts_on <= to &&
      a.ends_on >= from);
  }

  // "Today" computed like the backend (routes/crm-substitutions.js) — UTC date.
  private todayIso(): string {
    return new Date().toISOString().slice(0, 10);
  }

  // The chosen substitute is themselves absent in an overlapping window.
  // Catches "person first, then dates" (or dates changed after picking).
  substituteAbsentConflict(): boolean {
    const id = this.form.substitute_user_id;
    const { starts_on: from, ends_on: to } = this.form;
    return !!id && !!from && !!to && this.isUserAbsentInRange(id, from, to);
  }

  // Pre-check: the absent person already has an absence in an overlapping window.
  // The backend (409) stays the source of truth — this is only an earlier signal
  // from the already-fetched this.absences() list (no extra API call).
  rangeConflict(): boolean {
    const { starts_on: from, ends_on: to } = this.form;
    const absentId = this.form.absent_user_id || this.myId();
    return !!from && !!to && this.isUserAbsentInRange(absentId, from, to);
  }

  errors(): FieldErrors {
    const e: FieldErrors = {};
    const absentId = this.form.absent_user_id || this.myId();

    if (!this.form.substitute_user_id) {
      e.substitute = this.transloco.translate('crm.substitutions.errors.substituteRequired');
    } else if (this.form.substitute_user_id === absentId) {
      e.substitute = this.transloco.translate('crm.substitutions.errors.substituteSameAsAbsent');
    } else if (this.substituteAbsentConflict()) {
      e.substitute = this.transloco.translate('crm.substitutions.errors.substituteAbsent');
    }

    if (!this.form.starts_on) e.dateFrom = this.transloco.translate('crm.substitutions.errors.dateFromRequired');

    if (!this.form.ends_on) {
      e.dateTo = this.transloco.translate('crm.substitutions.errors.dateToRequired');
    } else if (this.form.starts_on && this.form.ends_on < this.form.starts_on) {
      e.dateTo = this.transloco.translate('crm.substitutions.errors.dateToBeforeFrom');
    } else if (this.form.ends_on < this.todayIso()) {
      e.dateTo = this.transloco.translate('crm.substitutions.errors.rangeInPast');
    }

    if (this.rangeConflict()) {
      e.range = this.transloco.translate('crm.substitutions.errors.rangeConflict');
    }

    return e;
  }

  hasErrors(): boolean {
    return Object.keys(this.errors()).length > 0;
  }

  ngOnInit(): void {
    this.form.absent_user_id = this.myId();
    this.svc.crmUsers().subscribe({ next: u => this.users.set(u), error: () => {} });
    if (this.isManager()) {
      this.svc.crmGroups().subscribe({ next: g => this.groups.set(g), error: () => {} });
    }
    this.reload();
  }

  reload(): void {
    this.loading.set(true);
    this.loadError.set(false);
    this.svc.list().subscribe({
      // A valid response (including an empty list) → "ready" + empty state.
      next: a => { this.absences.set(Array.isArray(a) ? a : []); this.loading.set(false); },
      // Only an actual request failure → "error" + "Spróbuj ponownie".
      error: () => { this.loading.set(false); this.loadError.set(true); },
    });
  }

  onAbsentChange(): void {
    // after changing the absent person the previously picked substitute may be invalid
    this.form.substitute_user_id = '';
  }

  // Whether the current user may cancel this entry (mirror of the backend canManageAbsenceFor):
  //   - the absent person → yes, admin → yes, manager → only a member of their group.
  //   - being a substitute alone does NOT grant the right to cancel.
  //   The backend is the source of truth — this only controls button visibility.
  canCancel(a: Absence): boolean {
    if (a.cancelled_at) return false;
    if (a.absent_user_id === this.myId()) return true;
    if (this.isAdmin()) return true;
    if (this.isManager()) return this.myGroupUserIds().has(a.absent_user_id);
    return false;
  }

  cancel(a: Absence): void {
    if (this.cancellingId()) return;
    this.confirmDialog.ask(this.transloco.translate('crm.substitutions.cancel.confirm'), { danger: true }).then(ok => {
      if (!ok) return;
      this.cancellingId.set(a.id);
      this.cancelError.set('');
      this.svc.cancel(a.id).subscribe({
        next: () => {
          this.cancellingId.set(null);
          this.reload(); // state from the backend — do not fake the cancel locally
        },
        error: err => {
          this.cancellingId.set(null);
          this.cancelError.set(localizedApiErrorMessage(err.error?.error, this.transloco) ?? this.transloco.translate('crm.substitutions.cancel.failed'));
        },
      });
    });
  }

  submit(): void {
    this.submitted.set(true);
    this.formError.set('');
    this.okMsg.set('');
    if (this.hasErrors()) return;

    this.saving.set(true);
    const absentId = this.form.absent_user_id || this.myId();
    this.svc.create({
      substitute_user_id: this.form.substitute_user_id,
      absent_user_id: absentId === this.myId() ? undefined : absentId,
      starts_on: this.form.starts_on,
      ends_on: this.form.ends_on,
      reason: this.form.reason,
      note: this.form.note.trim() || null,
    }).subscribe({
      next: () => {
        this.saving.set(false);
        this.submitted.set(false);
        this.okMsg.set(this.transloco.translate('crm.substitutions.form.saved'));
        this.form = this.blankForm();
        this.form.absent_user_id = this.myId();
        this.reload();
        setTimeout(() => this.okMsg.set(''), 4000);
      },
      error: err => {
        this.saving.set(false);
        this.formError.set(localizedApiErrorMessage(err.error?.error, this.transloco) ?? this.transloco.translate('crm.substitutions.form.saveFailed'));
      },
    });
  }

  reasonLabel(r: AbsenceReason): string {
    const key = REASON_LABEL[r];
    return key ? this.transloco.translate(key) : r;
  }

  // Date 'YYYY-MM-DD' → 'DD.MM.YYYY'
  fmtDate(s: string): string {
    if (!s) return '—';
    const [y, m, d] = s.split('-');
    return d && m && y ? `${d}.${m}.${y}` : s;
  }

  isLongNote(note: string | null): boolean {
    return !!note && note.length > this.NOTE_TRUNCATE;
  }

  isNoteExpanded(id: string): boolean {
    return this.expandedNotes().has(id);
  }

  toggleNote(id: string): void {
    const s = new Set(this.expandedNotes());
    s.has(id) ? s.delete(id) : s.add(id);
    this.expandedNotes.set(s);
  }

  statusLabel(a: Absence): string {
    return this.transloco.translate('crm.substitutions.statuses.' + this.statusClass(a));
  }

  statusClass(a: Absence): string {
    if (a.cancelled_at) return 'cancelled';
    const today = new Date().toISOString().slice(0, 10);
    if (a.ends_on < today) return 'ended';
    if (a.starts_on > today) return 'upcoming';
    return 'active';
  }

  private blankForm(): AbsenceForm {
    return {
      absent_user_id: '',
      substitute_user_id: '',
      starts_on: '',
      ends_on: '',
      reason: 'vacation',
      note: '',
    };
  }
}
