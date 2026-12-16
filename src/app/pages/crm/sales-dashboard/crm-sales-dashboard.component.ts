import { Component, OnInit, OnDestroy, inject, ChangeDetectorRef, ChangeDetectionStrategy, ElementRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule, Router, ActivatedRoute } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { forkJoin, Observable } from 'rxjs';
import { CrmApiService, ActivityTask, Lead, ChurnPartner, ChurnSettings, MyCallTypeRow } from '../../../core/services/crm-api.service';
import { ProjectTaskNavigationService } from '../../../core/services/project-task-navigation.service';
import { AddToCalendarComponent } from '../../../shared/components/add-to-calendar/add-to-calendar.component';
import { CalendarEntry, activityCalendarEntry } from '../../../shared/utils/calendar-export.util';
import { AuthService } from '../../../core/auth/auth.service';
import { AppSettingsService } from '../../../core/services/app-settings.service';
import { TooltipComponent } from '../../../shared/components/tooltip/tooltip.component';
import { PeriodFilterComponent, PeriodChangeEvent } from '../../../shared/components/period-filter/period-filter.component';
import { TranslocoDirective, TranslocoPipe, TranslocoService, provideTranslocoScope } from '@jsverse/transloco';
import { FormErrorSummaryComponent } from '../../../shared/forms/form-error-summary.component';
import { LocaleService } from '../../../core/i18n/locale.service';
import { LeadStagesService } from '../../../core/services/lead-stages.service';
import { ActivateDirective } from '../../../shared/utils/activate.directive';

const CHURN_RISK_LEVELS = ['critical', 'high', 'medium', 'low'];
// This dashboard words some stages differently than the shared CRM labels (e.g. "Lead", "Wygrane").
const DASHBOARD_STAGE_LABELS = ['new', 'closed_won', 'closed_lost', 'onboarding', 'onboarded'];
const SHARED_ACTIVITY_TYPE_LABELS = ['call', 'meeting', 'note', 'training', 'qbr', 'doc_sent', 'task'];

interface PipelineRow {
  stage: string;
  count: number;
  value: number;
  color: string;
  barPct: number;
}

interface CallBarRow {
  labelKey: string;
  count:    number;
  pct:      number;
  color:    string;
}

const MISSED_CALL_STATUSES = ['missed', 'not_answered', 'rejected', 'error'];
const MY_CALL_TYPES: { direction: string; statuses: string[]; labelKey: string; color: string }[] = [
  { direction: 'outbound', statuses: ['answered'],         labelKey: 'outboundAnswered', color: 'oklch(from #22c55e max(l, var(--text-min-l)) c h)' },
  { direction: 'outbound', statuses: MISSED_CALL_STATUSES, labelKey: 'outboundMissed',   color: 'oklch(from #f97316 max(l, var(--text-min-l)) c h)' },
  { direction: 'inbound',  statuses: ['answered'],         labelKey: 'inboundAnswered',  color: 'oklch(from #3b82f6 max(l, var(--text-min-l)) c h)' },
  { direction: 'inbound',  statuses: MISSED_CALL_STATUSES, labelKey: 'inboundMissed',    color: 'oklch(from #ef4444 max(l, var(--text-min-l)) c h)' },
];

// Daily calls goal. Once it is reached (Adam's feedback) only the gold medal is
// shown, with no intermediate bronze/silver thresholds. Ported 1:1 from WorkTrips.
const TODAY_CALLS_GOAL = 37;

@Component({
  selector: 'wt-crm-sales-dashboard',
  standalone: true,
  imports: [ActivateDirective, CommonModule, RouterModule, FormsModule, TooltipComponent, AddToCalendarComponent, PeriodFilterComponent, TranslocoDirective, TranslocoPipe, FormErrorSummaryComponent],
  providers: [provideTranslocoScope('crm')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
<ng-container *transloco="let t; prefix: 'crm'">
<div class="crm-dash" *ngIf="!loading; else loadingTpl">

  <!-- ── TABS ── -->
  <div class="tabs">
    <button class="tab-btn" [class.active]="activeTab === 'dashboard'" (click)="activeTab = 'dashboard'">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14">
        <rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/>
        <rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/>
      </svg>
      {{ t('salesDashboard.tabs.dashboard') }}
    </button>
    <button class="tab-btn" [class.active]="activeTab === 'churn'"
            (click)="activeTab = 'churn'; loadChurn()">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14">
        <polyline points="22,7 13.5,15.5 8.5,10.5 2,17"/>
        <polyline points="16,7 22,7 22,13"/>
      </svg>
      {{ t('partnerDetail.churn.title') }}
      <span class="tab-badge-red" *ngIf="churnCriticalCount > 0">{{ churnCriticalCount }}</span>
    </button>
  </div>

  <!-- ── CHURN TAB ── -->
  <ng-container *ngIf="activeTab === 'churn'">
    <div class="churn-section">

      <!-- Filtry -->
      <div class="toolbar">
        <input type="search" class="churn-filter-inp" [(ngModel)]="churnFilterName"
               (ngModelChange)="onChurnFilter()" [placeholder]="t('salesDashboard.churn.searchPlaceholder')"/>
        <select [(ngModel)]="churnFilterRisk" (ngModelChange)="onChurnFilter()">
          <option value="">{{ t('salesDashboard.churn.allLevels') }}</option>
          <option value="critical">{{ t('partnerDetail.churn.levels.critical') }}</option>
          <option value="high">{{ t('partnerDetail.churn.levels.high') }}</option>
          <option value="medium">{{ t('partnerDetail.churn.levels.medium') }}</option>
          <option value="low">{{ t('partnerDetail.churn.levels.low') }}</option>
        </select>
        <select *ngIf="isCrmManager"
                [(ngModel)]="churnFilterSalesperson" (ngModelChange)="onChurnFilter()">
          <option value="">{{ t('leadsList.filters.allReps') }}</option>
          <option *ngFor="let u of churnSalespersons" [value]="u.id">{{ u.name }}</option>
        </select>
        <div class="churn-filter-spacer"></div>
        <button class="btn btn-p" *ngIf="isCrmManager"
                [disabled]="churnGenerating"
                (click)="generateChurnTasks()">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14">
            <circle cx="12" cy="12" r="10"/>
            <line x1="12" y1="8" x2="12" y2="16"/>
            <line x1="8" y1="12" x2="16" y2="12"/>
          </svg>
          {{ churnGenerating ? t('salesDashboard.churn.generating') : t('salesDashboard.churn.generateTasks') }}
        </button>
      </div>

      <!-- Wynik generowania -->
      <div class="churn-gen-result" *ngIf="churnGenResult">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14">
          <polyline points="20,6 9,17 4,12"/>
        </svg>
        {{ t('salesDashboard.churn.generateResult', { created: churnGenResult.created, skipped: churnGenResult.skipped }) }}
        <button class="churn-gen-close" (click)="churnGenResult = null" [attr.aria-label]="'actions.close' | transloco">✕</button>
      </div>

      <!-- Lista -->
      <div class="churn-list" *ngIf="!churnLoading; else churnLoadingTpl">
        <div class="churn-empty" *ngIf="churnFiltered.length === 0">
          {{ t('salesDashboard.churn.empty') }}
        </div>

        <div class="churn-item" *ngFor="let p of churnFiltered" (click)="goToPartner(p.partner_id)" wtActivate>
          <div class="churn-risk-bar" [class]="'risk-' + p.risk_level"></div>

          <div class="churn-main">
            <div class="churn-name">{{ p.display_name }}</div>
            <div class="churn-meta" *ngIf="p.salesperson_name">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="11" height="11">
                <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/>
                <circle cx="12" cy="7" r="4"/>
              </svg>
              {{ p.salesperson_name }}
            </div>
          </div>

          <div class="churn-stats">
            <div class="churn-stat" *ngIf="p.days_since_order !== null">
              <span class="churn-stat-val">{{ p.days_since_order }}</span>
              <span class="churn-stat-lbl">{{ t('salesDashboard.churn.daysSinceOrder') }}</span>
            </div>
            <div class="churn-stat" *ngIf="p.sales_drop_pct > 0">
              <span class="churn-stat-val churn-drop">−{{ p.sales_drop_pct }}%</span>
              <span class="churn-stat-lbl">{{ t('salesDashboard.churn.salesDrop') }}</span>
            </div>
          </div>

          <div class="churn-score-wrap">
            <div class="churn-badge" [class]="'risk-badge-' + p.risk_level">
              {{ riskLabel(p.risk_level) }}
            </div>
            <div class="churn-score">{{ t('partnerDetail.churn.score', { score: p.total_score }) }}</div>
          </div>

          <svg class="churn-chevron" viewBox="0 0 24 24" fill="none"
               stroke="currentColor" stroke-width="2" width="14" height="14">
            <polyline points="9,18 15,12 9,6"/>
          </svg>
        </div>
      </div>

      <ng-template #churnLoadingTpl>
        <div class="churn-loading"><div class="spinner"></div></div>
      </ng-template>
    </div>
  </ng-container>

  <!-- ── DASHBOARD TAB ── -->
  <ng-container *ngIf="activeTab === 'dashboard'">

  <!-- ── HEADER ── -->
  <div class="dash-top">
    <div class="dash-greeting">
      <h1>
        {{ t('salesDashboard.header.greeting', { name: firstName }) }}

        <!-- Independent of the period filter and the >=Xs checkbox of the "My phone calls"
             panel below. Always gold: faded before the goal, full colour once reached;
             the counter keeps growing past the goal. -->
        <span *ngIf="!todayCallsLoading && !todayCallsError"
              class="calls-goal"
              [title]="t('salesDashboard.callsGoal.tooltip', { seconds: todayMinDurationSec })">
          <span class="calls-goal-medal" [class.calls-goal-medal-reached]="todayGoalReached">
            <svg class="calls-goal-medal-svg" viewBox="0 0 44 52" aria-hidden="true">
              <path class="calls-goal-medal-ribbon" d="M16.5,38 L9,54.5 L13.5,52 L17.5,55.5 L22.5,40 Z"/>
              <path class="calls-goal-medal-ribbon" d="M27.5,38 L35,54.5 L30.5,52 L26.5,55.5 L21.5,40 Z"/>
              <circle class="calls-goal-medal-disc"   cx="22" cy="26" r="17.6"/>
              <circle class="calls-goal-medal-inline" cx="22" cy="26" r="14" fill="none"/>
            </svg>
            <span class="calls-goal-medal-count">{{ todayCallCount }}</span>
          </span>
          <span class="calls-goal-text">
            {{ t('salesDashboard.callsGoal.label', { count: todayCallCount, goal: todayCallsGoal }) }}<ng-container *ngIf="todayGoalReached"> — {{ t('salesDashboard.callsGoal.reached') }}</ng-container>
          </span>
        </span>
      </h1>
      <p>{{ t('salesDashboard.header.subtitle') }}</p>
    </div>
    <div class="date-chip">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14">
        <rect x="3" y="4" width="18" height="18" rx="2"/>
        <line x1="16" y1="2" x2="16" y2="6"/>
        <line x1="8" y1="2" x2="8" y2="6"/>
        <line x1="3" y1="10" x2="21" y2="10"/>
      </svg>
      {{ weekRange }}
    </div>
  </div>

  <!-- ── KPI ── -->
  <div class="kpi-row">

    <div class="kpi-card clickable" (click)="goToLeads({ created_from: weekNavStart, created_to: weekNavEnd, label: t('salesDashboard.kpi.filters.newLeadsThisWeek') })" wtActivate>
      <div class="kpi-icon">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="22" height="22">
          <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
          <circle cx="9" cy="7" r="4"/>
          <path d="M23 21v-2a4 4 0 0 0-3-3.87"/>
          <path d="M16 3.13a4 4 0 0 1 0 7.75"/>
        </svg>
      </div>
      <div class="kpi-info">
        <div class="kpi-label">{{ t('salesDashboard.kpi.newLeads') }} <wt-tooltip key="crm.sales.kpi.new_contacts"></wt-tooltip></div>
        <div class="kpi-value">{{ kpiNewLeads }}</div>
        <div class="kpi-trend" *ngIf="kpiNewLeadsChange !== null"
             [class.pos]="kpiNewLeadsChange >= 0" [class.neg]="kpiNewLeadsChange < 0">
          {{ kpiNewLeadsChange >= 0 ? '↑' : '↓' }} {{ kpiNewLeadsChange | number:'1.0-0' }}%
          <span>{{ t('salesDashboard.kpi.vsPreviousWeek') }}</span>
        </div>
      </div>
    </div>

    <div class="kpi-card clickable" (click)="goToLeads({ created_from: weekNavStart, created_to: weekNavEnd, label: t('salesDashboard.kpi.filters.newLeadsValueThisWeek') })" wtActivate>
      <div class="kpi-icon">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="22" height="22">
          <line x1="12" y1="1" x2="12" y2="23"/>
          <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>
        </svg>
      </div>
      <div class="kpi-info">
        <div class="kpi-label">{{ t('salesDashboard.kpi.newLeadsValue') }} <wt-tooltip key="crm.sales.kpi.new_leads_value"></wt-tooltip></div>
        <div class="kpi-value kpi-value-sm">{{ fmtValue(kpiNewLeadsValue) }}</div>
        <div class="kpi-trend" *ngIf="kpiNewLeadsValueChange !== null"
             [class.pos]="kpiNewLeadsValueChange >= 0" [class.neg]="kpiNewLeadsValueChange < 0">
          {{ kpiNewLeadsValueChange >= 0 ? '↑' : '↓' }} {{ kpiNewLeadsValueChange | number:'1.0-0' }}%
          <span>{{ t('salesDashboard.kpi.vsPreviousWeek') }}</span>
        </div>
      </div>
    </div>

    <div class="kpi-card clickable" (click)="goToLeads({ label: t('salesDashboard.kpi.filters.activeOpportunities') })" wtActivate>
      <div class="kpi-icon">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="22" height="22">
          <line x1="12" y1="1" x2="12" y2="23"/>
          <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>
        </svg>
      </div>
      <div class="kpi-info">
        <div class="kpi-label">{{ t('salesDashboard.kpi.newOpportunities') }} <wt-tooltip key="crm.sales.kpi.new_leads"></wt-tooltip></div>
        <div class="kpi-value">{{ kpiActiveLeads }}</div>
        <div class="kpi-trend pos" *ngIf="kpiActiveLeads > 0">
          <span>{{ t('salesDashboard.kpi.inPipeline') }}</span>
        </div>
      </div>
    </div>

    <div class="kpi-card clickable" (click)="goToLeads({ label: t('salesDashboard.kpi.filters.pipelineValue') })" wtActivate>
      <div class="kpi-icon">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="22" height="22">
          <polygon points="12,2 15.09,8.26 22,9.27 17,14.14 18.18,21.02 12,17.77 5.82,21.02 7,14.14 2,9.27 8.91,8.26 12,2"/>
        </svg>
      </div>
      <div class="kpi-info">
        <div class="kpi-label">{{ t('salesDashboard.kpi.opportunitiesValue') }} <wt-tooltip key="crm.sales.kpi.pipeline_value"></wt-tooltip></div>
        <div class="kpi-value kpi-value-sm">{{ fmtValue(kpiPipelineValue) }}</div>
        <div class="kpi-trend pos" *ngIf="chartChangePercent !== null && chartChangePercent > 0">
          ↑ {{ chartChangePercent }}% <span>{{ t('salesDashboard.kpi.vsPreviousMonth') }}</span>
        </div>
      </div>
    </div>

    <!-- Kafelek wygranych ma sens tylko u tenanta, który ma etap wygranej -->
    <div class="kpi-card clickable" *ngIf="stages.wonKey() as wonKey"
         (click)="goToLeads({ stage: wonKey, label: t('salesDashboard.kpi.wonOpportunities') })" wtActivate>
      <div class="kpi-icon">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="22" height="22">
          <polyline points="22,7 13.5,15.5 8.5,10.5 2,17"/>
          <polyline points="16,7 22,7 22,13"/>
        </svg>
      </div>
      <div class="kpi-info">
        <div class="kpi-label">{{ t('salesDashboard.kpi.wonOpportunities') }} <wt-tooltip key="crm.sales.kpi.won"></wt-tooltip></div>
        <div class="kpi-value">{{ kpiWonCount }}</div>
        <div class="kpi-trend pos" *ngIf="kpiWonCount > 0">
          <span>{{ t('salesDashboard.kpi.thisMonth') }}</span>
        </div>
      </div>
    </div>

  </div>

  <!-- ── ŚRODKOWY RZĄD ── -->
  <div class="mid-row">

    <!-- Pipeline -->
    <div class="panel">
      <div class="panel-head">
        <span class="panel-title">{{ t('salesDashboard.pipeline.title') }} <wt-tooltip key="crm.sales.pipeline"></wt-tooltip></span>
        <select class="mini-sel" [(ngModel)]="pipelineMode" (ngModelChange)="onPipelineModeChange()">
          <option value="value">{{ t('salesDashboard.pipeline.modeValue') }}</option>
          <option value="count">{{ t('salesDashboard.pipeline.modeCount') }}</option>
        </select>
      </div>

      <div class="pipeline-list" *ngIf="pipeline.length; else emptyPipe">
        <div class="pipe-row clickable" *ngFor="let row of pipeline" (click)="goToPipelineStage(row)">
          <div class="pipe-meta">
            <span class="pipe-label">{{ stageLabel(row.stage) }}</span>
            <span class="pipe-sub">{{ t('salesDashboard.pipeline.opportunityCount', { count: row.count }) }}</span>
          </div>
          <div class="pipe-bar-wrap">
            <div class="pipe-bar" [style.width.%]="row.barPct"></div>
          </div>
          <span class="pipe-val">
            {{ pipelineMode === 'value' ? t('salesDashboard.currency.pln', { value: (row.value | number:'1.0-0') }) : row.count }}
          </span>
        </div>
      </div>
      <ng-template #emptyPipe><div class="empty-msg">{{ t('salesDashboard.pipeline.empty') }}</div></ng-template>

      <div class="pipe-total">
        {{ t('salesDashboard.pipeline.total') }} <strong>{{ t('salesDashboard.currency.pln', { value: (pipelineTotal | number:'1.0-0') }) }}</strong>
      </div>
    </div>

    <!-- Wykres sprzedaży -->
    <div class="panel chart-panel">
      <div class="panel-head">
        <span class="panel-title">{{ t('salesDashboard.chart.title') }} <wt-tooltip key="crm.sales.chart"></wt-tooltip></span>
        <select class="mini-sel" [(ngModel)]="chartPeriod" (ngModelChange)="onChartPeriodChange()">
          <option value="7d">{{ t('salesDashboard.chart.periods.week') }}</option>
          <option value="30d">{{ t('salesDashboard.chart.periods.month') }}</option>
          <option value="90d">{{ t('salesDashboard.chart.periods.quarter') }}</option>
        </select>
      </div>

      <div class="chart-summary">
        <div class="chart-main-val">{{ fmtValueShort(chartCurrentValue) }}</div>
        <div class="chart-change pos" *ngIf="chartChangePercent !== null && chartChangePercent > 0">
          ↑ {{ chartChangePercent }}%
          <span class="chart-change-label">{{ t('salesDashboard.chart.vsPreviousPeriod') }}</span>
        </div>
        <div class="chart-change neg" *ngIf="chartChangePercent !== null && chartChangePercent <= 0">
          ↓ {{ chartChangePercent | number:'1.0-0' }}%
          <span class="chart-change-label">{{ t('salesDashboard.chart.vsPreviousPeriod') }}</span>
        </div>
      </div>

      <svg *ngIf="chartAreaPath" viewBox="0 0 400 110" preserveAspectRatio="none" class="chart-svg">
        <defs>
          <linearGradient id="sdGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#3BAA5D" stop-opacity="0.3"/>
            <stop offset="100%" stop-color="#3BAA5D" stop-opacity="0.02"/>
          </linearGradient>
        </defs>
        <path [attr.d]="chartAreaPath" fill="url(#sdGrad)"/>
        <polyline [attr.points]="chartPolyline" fill="none" stroke="#3BAA5D"
                  stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
      </svg>
      <div class="chart-empty" *ngIf="!chartAreaPath">{{ t('partnerDetail.sales.noData') }}</div>

      <div class="chart-x" *ngIf="chartXLabels.length">
        <span *ngFor="let lbl of chartXLabels">{{ lbl }}</span>
      </div>
    </div>

    <!-- Zadania na dziś -->
    <div class="panel tasks-panel">
      <div class="panel-head">
        <span class="panel-title">{{ t('salesDashboard.tasks.title') }} <wt-tooltip key="crm.sales.tasks"></wt-tooltip></span>
        <span class="count-badge" *ngIf="todayTasks.length">{{ todayTasks.length }}</span>
        <a routerLink="/crm/calendar" class="icon-btn" [title]="t('salesDashboard.tasks.calendar')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" width="14" height="14">
            <line x1="12" y1="5" x2="12" y2="19"/>
            <line x1="5" y1="12" x2="19" y2="12"/>
          </svg>
        </a>
      </div>

      <div class="task-list" *ngIf="todayTasks.length; else emptyTasks">
        <div *ngFor="let t of todayTasks; trackBy: trackById">
          <div class="task-item" [class.task-done]="t.status === 'closed'">
            @if (t.source_type === 'lead' || t.source_type === 'partner') {
              <span class="task-type-ic" aria-hidden="true">
                @switch (taskIconType(t)) {
                  @case ('call') { <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/></svg> }
                  @case ('email') { <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><polyline points="22,6 12,13 2,6"/></svg> }
                  @case ('meeting') { <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg> }
                  @case ('sms') { <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg> }
                  @default { <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9h6M10 13h7M7 17h5"/></svg> }
                }
              </span>
            } @else {
              <!-- Project tasks are read-only here (closed in Projects), so no checkbox. -->
              <span class="task-check task-check-static" aria-hidden="true">
                <svg class="ic" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9h6M10 13h7M7 17h5"/></svg>
              </span>
            }
            <div class="task-body clickable" (click)="goToTaskSource(t)">
              <div class="task-title">{{ t.title }}</div>
              <div class="task-sub">{{ t.source_name }}</div>
            </div>
            <span class="task-time" [class.task-overdue]="isOverdue(t)">{{ taskTime(t) }}</span>
            <wt-add-to-calendar [entry]="calendarEntryOf(t)" (click)="$event.stopPropagation()"></wt-add-to-calendar>
            @if (t.source_type === 'lead' || t.source_type === 'partner') {
              <button type="button" class="task-close-pill" [class.done]="t.status === 'closed'"
                      (click)="$event.stopPropagation(); toggleTask(t)">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20,6 9,17 4,12"/></svg>
                @if (t.status !== 'closed') { {{ 'actions.close' | transloco }} }
              </button>
            }
          </div>
          <div *ngIf="closingTask === t" class="task-close-form" (click)="$event.stopPropagation()">
            <textarea class="task-close-ta" [(ngModel)]="taskCloseComment"
                      [placeholder]="'crm.salesDashboard.tasks.closeCommentPlaceholder' | transloco" rows="2" autoFocus
                      [class.fi-err]="taskCloseSubmitted && !taskCloseComment.trim()"></textarea>
            @if (taskCloseSubmitted && !taskCloseComment.trim()) { <span class="ferr">{{ 'form.errors.closeComment' | transloco }}</span> }
            <div class="task-close-btns">
              @if (taskCloseSubmitted) { <wt-form-error-summary [count]="taskCloseComment.trim() ? 0 : 1" /> }
              <button class="btn btn-g btn-sm" (click)="cancelCloseTask()">{{ 'actions.cancel' | transloco }}</button>
              <button class="btn btn-p btn-sm"
                      (click)="confirmCloseTaskDash()">{{ 'actions.close' | transloco }}</button>
            </div>
          </div>
        </div>
      </div>
      <ng-template #emptyTasks>
        <div class="empty-msg">{{ t('salesDashboard.tasks.empty') }}</div>
      </ng-template>

      <a routerLink="/crm/calendar" class="panel-link">{{ t('salesDashboard.tasks.showAll') }}</a>
    </div>

  </div>

  <!-- ── DOLNY RZĄD ── -->
  <div class="bot-row">

    <!-- Tabela szans -->
    <div class="panel">
      <div class="panel-head">
        <span class="panel-title">{{ t('salesDashboard.opportunities.title') }} <wt-tooltip key="crm.sales.recent_leads"></wt-tooltip></span>
      </div>

      <div class="leads-scroll" *ngIf="recentLeads.length; else emptyLeads"><table class="leads-table">
        <thead>
          <tr>
            <th>{{ t('salesDashboard.opportunities.name') }}</th>
            <th>{{ t('leadsList.fields.company') }}</th>
            <th>{{ t('leadsList.detail.value') }}</th>
            <th>{{ t('leadsList.fields.stage') }}</th>
            <th>{{ t('leadsList.detail.closeDate') }}</th>
            <th>{{ t('salesDashboard.opportunities.probability') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr *ngFor="let lead of recentLeads; trackBy: trackById" class="clickable" (click)="goToLead(lead.id)">
            <td>
              <span class="lead-link">{{ lead.company }}</span>
            </td>
            <td class="text-muted">{{ lead.contact_name || lead.company }}</td>
            <td class="text-muted">
              {{ lead.value_pln ? t('salesDashboard.currency.pln', { value: (lead.value_pln | number:'1.0-0') }) : '—' }}
            </td>
            <td>
              <span class="stage-badge"
                    [style.background]="stages.pillBackground(lead.stage)"
                    [style.color]="stages.color(lead.stage)">
                {{ stageLabel(lead.stage) }}
              </span>
            </td>
            <td class="text-muted">
              {{ lead.close_date ? (lead.close_date | date:'d MMM y') : '—' }}
            </td>
            <td>
              <div class="prob-wrap" *ngIf="lead.probability !== null && lead.probability !== undefined">
                <div class="prob-bar">
                  <div class="prob-fill"
                       [style.width.%]="lead.probability"
                       [class.high]="(lead.probability || 0) >= 70"
                       [class.med]="(lead.probability || 0) >= 40 && (lead.probability || 0) < 70">
                  </div>
                </div>
                <span class="prob-label">{{ lead.probability }}%</span>
              </div>
              <span *ngIf="lead.probability === null || lead.probability === undefined" class="text-muted">—</span>
            </td>
          </tr>
        </tbody>
      </table></div>
      <ng-template #emptyLeads><div class="empty-msg">{{ t('salesDashboard.opportunities.empty') }}</div></ng-template>

      <a routerLink="/crm/leads" class="panel-link">{{ t('salesDashboard.opportunities.showAll') }}</a>
    </div>

    <!-- Feed aktywności -->
    <div class="panel">
      <div class="panel-head">
        <span class="panel-title">{{ t('salesDashboard.activity.title') }} <wt-tooltip key="crm.sales.activity"></wt-tooltip></span>
        <button class="panel-refresh-btn" (click)="refreshActivities()" [title]="t('salesDashboard.activity.refresh')" [attr.aria-label]="t('salesDashboard.activity.refresh')"><svg class="ic" viewBox="0 0 24 24"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg></button>
      </div>

      <div class="activity-feed" *ngIf="recentActivities.length; else emptyAct"
           (scroll)="onActivityScroll($event)">
        <div class="act-item clickable" *ngFor="let a of recentActivities" (click)="goToSource(a)" wtActivate>
          <div class="act-icon-wrap">
            <ng-container [ngSwitch]="a.type">
              <svg *ngSwitchCase="'task'" class="ic" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>
              <svg *ngSwitchCase="'call'" class="ic" viewBox="0 0 24 24"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/></svg>
              <svg *ngSwitchCase="'email'" class="ic" viewBox="0 0 24 24"><rect x="2" y="4" width="20" height="16" rx="2"/><polyline points="22 6 12 13 2 6"/></svg>
              <svg *ngSwitchCase="'meeting'" class="ic" viewBox="0 0 24 24"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
              <svg *ngSwitchCase="'note'" class="ic" viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>
              <svg *ngSwitchCase="'doc_sent'" class="ic" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
              <svg *ngSwitchCase="'training'" class="ic" viewBox="0 0 24 24"><path d="M22 10L12 5 2 10l10 5z"/><path d="M6 12v5c3 2 9 2 12 0v-5"/></svg>
              <svg *ngSwitchCase="'qbr'" class="ic" viewBox="0 0 24 24"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>
              <svg *ngSwitchDefault class="ic" viewBox="0 0 24 24"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
            </ng-container>
          </div>
          <div class="act-body">
            <div class="act-title">{{ a.title }}</div>
            <div class="act-sub">{{ a.source_name }}</div>
          </div>
          <span class="act-time">{{ actTime(a) }}</span>
        </div>
        <div *ngIf="activitiesLoading" class="act-loading">
          <div class="act-spinner"></div>
        </div>
        <div *ngIf="!activitiesHasMore && recentActivities.length > 0" class="act-end">
          {{ t('salesDashboard.activity.allLoaded') }}
        </div>
      </div>
      <ng-template #emptyAct><div class="empty-msg">{{ t('salesDashboard.activity.empty') }}</div></ng-template>
    </div>

    <!-- Widget: Ryzyko Churn -->
    <div class="panel">
      <div class="panel-head">
        <span class="panel-title">{{ t('partnerDetail.churn.title') }}</span>
        <span class="count-badge" *ngIf="churnCriticalCount > 0">{{ churnCriticalCount }}</span>
      </div>
      <div *ngIf="churnLoading" class="empty-msg">{{ 'states.loading' | transloco }}</div>
      <div *ngIf="!churnLoading && churnRows.length === 0" class="empty-msg">{{ t('salesDashboard.churn.noRisk') }}</div>
      <div *ngIf="!churnLoading && churnRows.length > 0"
           style="display:flex;flex-direction:column;gap:6px;flex:1">
        <div *ngFor="let p of churnRows.slice(0, 5)"
             (click)="goToPartner(p.partner_id)"
             style="display:flex;align-items:center;gap:8px;cursor:pointer;padding:8px 8px;border-radius:8px;transition:background .12s"
             (mouseenter)="$any($event.currentTarget).style.background='#F9FAFB'"
             (mouseleave)="$any($event.currentTarget).style.background=''">
          <span class="churn-badge" [class]="'risk-badge-' + p.risk_level">{{ riskLabel(p.risk_level) }}</span>
          <span style="flex:1;font-size:14px;font-weight:600;color:var(--gray-800);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{{ p.display_name }}</span>
          <span style="font-size:12px;font-weight:700;color:var(--gray-500);flex-shrink:0">{{ t('partnerDetail.churn.score', { score: p.total_score }) }}</span>
        </div>
      </div>
      <button class="panel-link" style="background:none;border:none;cursor:pointer;font-family:inherit;width:100%;text-align:left;padding:0"
              (click)="activeTab = 'churn'">{{ t('salesDashboard.churn.showAll') }}</button>
    </div>

  </div>

  <!-- ── MY PHONE CALLS ── -->
  <div class="panel my-calls-panel">
    <div class="panel-head">
      <span class="panel-title">{{ t('salesDashboard.myCalls.title') }}</span>
      <label class="mc-check-label">
        <input type="checkbox" [(ngModel)]="myCallsMinDuration" (ngModelChange)="loadMyCalls()" />
        &nbsp;≥&nbsp;{{ myCallsMinDurationSec }}s
      </label>
      <period-filter preset="cw" (periodChange)="onMyCallsPeriodChange($event)"></period-filter>
    </div>

    <div *ngIf="myCallsLoading" class="mc-loading"><span class="act-spinner"></span></div>

    <div *ngIf="!myCallsLoading" class="mc-bars">
      <div class="mc-bar-row" *ngFor="let bar of myCallsBars">
        <div class="mc-bar-label">{{ t('salesDashboard.myCalls.' + bar.labelKey) }}</div>
        <div class="mc-bar-track">
          <div class="mc-bar-fill" [style.width.%]="bar.pct" [style.background]="bar.color"></div>
        </div>
        <div class="mc-bar-count">{{ bar.count }}</div>
      </div>
      <div *ngIf="myCallsBars.length === 0" class="empty-msg">{{ t('salesDashboard.myCalls.empty') }}</div>
    </div>
  </div>

  </ng-container><!-- end dashboard tab -->
</div>

<ng-template #loadingTpl>
  <div class="dash-loading"><div class="spinner"></div></div>
</ng-template>
</ng-container>
  `,
  styles: [`
    .crm-dash { padding: 24px; overflow: auto; display: flex; flex-direction: column; gap: 20px; min-height: 100%; box-sizing: border-box; }

    /* Header */
    .dash-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
    .dash-greeting { min-width: 0; }
    /* Wraps so a long first name on a narrow screen pushes the medal below the
       greeting instead of overflowing into the date chip. */
    .dash-greeting h1 { font-size: 22px; font-weight: 800; margin: 0 0 4px; color: var(--gray-800); display: flex; align-items: center; gap: 4px 12px; flex-wrap: wrap; }
    .dash-greeting p { margin: 0; font-size: 14px; color: var(--gray-500); }
    /* A plain label, not a control: it only names the week the numbers cover. */
    .date-chip { display: flex; align-items: center; gap: 6px; padding: 8px 0; font-size: 12px; font-weight: 500; color: var(--gray-500); white-space: nowrap; }

    /* "Calls today" medal: ribbons + disc + count, always gold. */
    .calls-goal { display: inline-flex; align-items: center; align-self: center; margin-left: -2px; padding-left: 0; }
    .calls-goal-medal {
      position: relative; width: 35px; height: 27px; flex-shrink: 0;
      display: grid; place-items: center;
      opacity: .35; transition: opacity .2s;
      /* The ribbons (overflow: visible) reach further down than the disc, so centring
         the disc alone looks shifted down; compensate by moving it up. */
      transform: translateY(-10px);
    }
    .calls-goal-medal-reached { opacity: 1; }
    .calls-goal-medal-svg {
      grid-area: 1 / 1; width: 35px; height: 41px; overflow: visible;
      filter: drop-shadow(0 1px 2px rgba(17, 24, 39, .12));
    }
    .calls-goal-medal-count {
      grid-area: 1 / 1; z-index: 1; position: relative; top: 1px;
      font-size: 10px; font-weight: 800; line-height: 1; font-variant-numeric: tabular-nums;
      color: #fff; pointer-events: none; text-align: center;
    }
    .calls-goal-medal-disc   { stroke-width: 1.25; fill: #CB962A; stroke: #9C6E18; }
    .calls-goal-medal-inline { stroke-width: 1; stroke-opacity: .5; stroke: #F6E3AC; }
    .calls-goal-medal-ribbon { fill: #8A5E0E; fill-opacity: .62; }
    .calls-goal-text { margin-left: 4px; font-size: 14px; font-weight: 800; color: var(--gray-500); white-space: nowrap; }

    /* My phone calls */
    .mc-check-label { display: flex; align-items: center; font-size: 12px; color: var(--gray-700); white-space: nowrap; cursor: pointer; gap: 2px; }
    .mc-loading { display: flex; justify-content: center; padding: 24px 0; }
    .mc-bars { display: flex; flex-direction: column; gap: 14px; }
    .mc-bar-row { display: grid; grid-template-columns: 200px 1fr 36px; align-items: center; gap: 10px; }
    .mc-bar-label { font-size: 12px; color: var(--gray-700); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .mc-bar-track { height: 18px; background: var(--gray-100); border-radius: 4px; overflow: hidden; min-width: 0; }
    .mc-bar-fill { height: 100%; border-radius: 4px; transition: width .3s; }
    .mc-bar-count { font-size: 14px; font-weight: 700; color: var(--gray-800); text-align: right; font-variant-numeric: tabular-nums; }

    /* KPI */
    .kpi-row { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 14px; }
    .kpi-card { background: var(--surface); border-radius: 12px; padding: 16px 18px; display: flex; align-items: flex-start; gap: 14px; box-shadow: var(--shadow-sm); }
    .kpi-icon { width: 40px; height: 40px; border-radius: 12px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; background: var(--orange-pale); color: var(--orange-dark); }
    .kpi-info { flex: 1; min-width: 0; }
    .kpi-label { font-size: 12px; color: var(--gray-400); font-weight: 500; margin-bottom: 4px; }
    .kpi-value { font-size: 24px; font-weight: 600; color: var(--gray-900); line-height: 1.15; letter-spacing: -.01em; font-variant-numeric: tabular-nums; }
    .kpi-value-sm { font-size: 20px; }
    /* "↑ 140%" stays together; "vs poprzedni miesiąc" sits next to it or moves whole to the next line. */
    .kpi-trend { display: flex; flex-wrap: wrap; align-items: baseline; column-gap: 4px; margin-top: 4px; font-size: 12px; font-weight: 600; white-space: nowrap; }
    .kpi-trend.pos { color: var(--orange-text); }
    .kpi-trend.neg { color: oklch(from #ef4444 max(l, var(--text-min-l)) c h); }
    .kpi-trend span { font-weight: 400; color: var(--gray-400); }
    @media (max-width: 767px) {
      .kpi-card { flex-direction: column; gap: 8px; padding: 14px 16px; }
      .kpi-trend { white-space: normal; }
    }

    /* Grid layout */
    .mid-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.05fr) minmax(0, 0.85fr); gap: 16px; }
    .bot-row { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1.2fr) minmax(0, 1fr); gap: 16px; }

    /* Panel */
    .panel { background: var(--surface); border-radius: 12px; padding: 18px 20px; display: flex; flex-direction: column; box-shadow: var(--shadow-sm); }
    .panel-head { display: flex; align-items: center; gap: 8px; margin-bottom: 16px; }
    .panel-title { font-size: 14px; font-weight: 600; color: var(--gray-800); flex: 1; }
    select.mini-sel { height: 32px; font-size: 12px; }
    .panel-refresh-btn { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; background: var(--surface); border: 1px solid var(--gray-200); border-radius: 50%; cursor: pointer; color: var(--gray-500); padding: 0; transition: color .15s, border-color .15s; }
    .panel-refresh-btn:hover { color: var(--orange-dark); border-color: var(--orange); }
    .count-badge { background: var(--orange-strong); color: white; font-size: 12px; font-weight: 600; border-radius: 999px; padding: 2px 8px; }
    .icon-btn { display: flex; align-items: center; justify-content: center; width: 28px; height: 28px; border: 1px solid var(--gray-200); border-radius: 50%; color: var(--gray-500); text-decoration: none; background: var(--surface); }
    .icon-btn:hover { background: var(--gray-50); color: var(--orange, var(--orange-text)); }
    .empty-msg { color: var(--gray-400); font-size: 14px; padding: 16px 0; text-align: center; flex: 1; }
    .panel-link { display: block; margin-top: auto; padding-top: 14px; font-size: 12px; color: var(--orange, var(--orange-text)); text-decoration: none; font-weight: 600; }
    .panel-link:hover { text-decoration: underline; }

    /* Pipeline */
    .pipeline-list { display: flex; flex-direction: column; gap: 12px; flex: 1; }
    .pipe-row { display: flex; align-items: center; gap: 10px; }
    .pipe-meta { width: 136px; flex-shrink: 0; }
    .pipe-label { display: block; font-size: 12px; font-weight: 600; color: var(--gray-700); }
    .pipe-sub { font-size: 10px; color: var(--gray-400); white-space: nowrap; }
    .pipe-bar-wrap { flex: 1; height: 10px; background: var(--gray-100); border-radius: 5px; overflow: hidden; }
    .pipe-bar { height: 100%; min-width: 4px; background: var(--orange); border-radius: 5px; transition: width .4s ease; }
    .pipe-val { font-size: 12px; font-weight: 600; color: var(--gray-700); min-width: 76px; text-align: right; white-space: nowrap; }
    .pipe-total { margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--gray-100); font-size: 12px; color: var(--gray-500); }
    .pipe-total strong { color: var(--gray-800); }

    /* Chart */
    .chart-panel { }
    .chart-summary { margin-bottom: 10px; }
    .chart-main-val { font-size: 24px; font-weight: 600; color: var(--gray-900); font-variant-numeric: tabular-nums; }
    .chart-change { font-size: 14px; font-weight: 600; margin-top: 4px; }
    .chart-change.pos { color: var(--orange-text); }
    .chart-change.neg { color: oklch(from #ef4444 max(l, var(--text-min-l)) c h); }
    .chart-change-label { font-weight: 400; color: var(--gray-400); margin-left: 4px; }
    .chart-svg { width: 100%; height: 120px; display: block; flex: 1; }
    .chart-empty { flex: 1; display: flex; align-items: center; justify-content: center; color: var(--gray-400); font-size: 14px; min-height: 100px; }
    .chart-x { display: flex; justify-content: space-between; padding-top: 6px; }
    .chart-x span { font-size: 10px; color: var(--gray-400); }

    /* Tasks */
    .tasks-panel { }
    .task-list { display: flex; flex-direction: column; height: 288px; overflow-y: auto; overflow-x: hidden; flex-shrink: 0; scrollbar-width: none; }
    .task-list::-webkit-scrollbar { display: none; }
    .task-item { display: flex; align-items: center; gap: 10px; height: 48px; box-sizing: border-box; border-bottom: 1px solid var(--gray-50); flex-shrink: 0; overflow: hidden; }
    .task-item:last-child { border-bottom: none; }
    .task-done .task-title { text-decoration: line-through; color: var(--gray-400); }
    .task-check { display: flex; align-items: center; cursor: pointer; flex-shrink: 0; }
    .task-check-static { cursor: default; width: 18px; justify-content: center; color: var(--gray-400); }
    /* Same size and colour as the project-task icon above it: a bare icon, no circle. */
    .task-type-ic { width: 18px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; color: var(--gray-400); }
    .task-type-ic svg { width: 14px; height: 14px; stroke-width: 2; }
    .task-close-pill {
      display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0;
      padding: 4px 10px 4px 8px; border-radius: 14px; cursor: pointer;
      background: var(--surface); color: var(--gray-600); border: 1px solid var(--gray-200);
      font: inherit; font-size: 12px; font-weight: 500; white-space: nowrap;
      transition: background .15s, color .15s, border-color .15s;
    }
    /* Neutral until hovered, so it reads as an action and not as a "done" status. */
    .task-close-pill:hover { border-color: var(--orange, var(--orange-strong)); color: var(--orange-dark, oklch(from #2f8f4d max(l, var(--text-min-l)) c h)); background: color-mix(in srgb, var(--orange-strong) 6%, transparent); }
    .task-close-pill svg { width: 13px; height: 13px; }
    @media (pointer: coarse), (max-width: 767px) { .task-close-pill { min-height: 40px; } }
    .task-close-pill.done { padding: 4px 6px; background: var(--orange, var(--orange-strong)); color: #FFFFFF; }
    .task-body { flex: 1; min-width: 0; }
    .task-title { font-size: 12px; font-weight: 600; color: var(--gray-800); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .task-sub { font-size: 12px; color: var(--gray-400); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .task-time { font-size: 12px; font-weight: 600; color: oklch(from #3b82f6 max(l, var(--text-min-l)) c h); flex-shrink: 0; }
    .task-overdue { color: oklch(from #ef4444 max(l, var(--text-min-l)) c h); }

    /* Leads table */
    .leads-scroll { overflow-x: auto; flex: 1; }
    .leads-table .lead-link { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .leads-table { width: 100%; min-width: 560px; border-collapse: collapse; font-size: 12px; flex: 1; }
    .leads-table th { text-align: left; padding: 6px 10px; color: var(--gray-400); font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.3px; border-bottom: 1px solid var(--gray-100); white-space: nowrap; }
    .leads-table td { padding: 10px 10px; border-bottom: 1px solid var(--gray-50); vertical-align: middle; }
    .leads-table tr:last-child td { border-bottom: none; }
    .lead-link { color: var(--gray-800); font-weight: 600; text-decoration: none; }
    .lead-link:hover { color: var(--orange, var(--orange-text)); }
    .text-muted { color: var(--gray-400); }

    /* Stage badges */
    /* Kolor etapu idzie inline z LeadStagesService — etapy są konfigurowalne. */
    .stage-badge { display: inline-block; padding: 4px 10px; border-radius: 16px; font-size: 12px; font-weight: 600; white-space: nowrap; }

    /* Probability */
    .prob-wrap { display: flex; align-items: center; gap: 8px; }
    .prob-bar { flex: 1; height: 6px; background: var(--gray-100); border-radius: 3px; overflow: hidden; min-width: 50px; }
    .prob-fill { height: 100%; background: var(--gray-300); border-radius: 3px; }
    .prob-fill.high { background: var(--orange-strong); }
    .prob-fill.med  { background: #F59E0B; }
    .prob-label { font-size: 12px; color: var(--gray-500); min-width: 30px; }

    /* Activity */
    .activity-feed { display: flex; flex-direction: column; gap: 14px; height: 300px; overflow-y: auto; overflow-x: hidden; flex-shrink: 0; scrollbar-width: thin; scrollbar-color: #E5E7EB transparent; }
    .activity-feed::-webkit-scrollbar { width: 4px; }
    .activity-feed::-webkit-scrollbar-thumb { background: color-mix(in srgb, #E5E7EB var(--tint-mix), var(--surface)); border-radius: 2px; }
    .activity-feed::-webkit-scrollbar-track { background: transparent; }
    .act-item { display: flex; align-items: flex-start; gap: 12px; flex-shrink: 0; min-width: 0; }
    .act-icon-wrap { width: 36px; height: 36px; border-radius: 50%; display: flex; align-items: center; justify-content: center; flex-shrink: 0; color: var(--gray-700); background: var(--gray-100); }
    .act-icon-wrap svg { width: 16px; height: 16px; }
    .act-body { flex: 1; min-width: 0; overflow: hidden; }
    .act-title { font-size: 14px; font-weight: 500; color: var(--gray-800); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .act-sub { font-size: 12px; color: var(--gray-400); margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .act-time { font-size: 12px; color: var(--gray-400); flex-shrink: 0; }
    .act-loading { display: flex; justify-content: center; padding: 10px 0; flex-shrink: 0; }
    .act-spinner { width: 16px; height: 16px; border: 2px solid color-mix(in srgb, #E5E7EB var(--tint-mix), var(--surface)); border-top-color: var(--orange-strong); border-radius: 50%; animation: spin .7s linear infinite; }
    .act-end { font-size: 12px; color: #D1D5DB; text-align: center; padding: 8px 0; flex-shrink: 0; }
    @keyframes spin { to { transform: rotate(360deg); } }

    /* Clickable */
    .clickable { cursor: pointer; }
    .kpi-card.clickable:hover { border-color: var(--orange, var(--orange-strong)); box-shadow: 0 2px 12px color-mix(in srgb, var(--orange-strong) 12%, transparent); transform: translateY(-1px); transition: all .15s; }
    .pipe-row.clickable:hover { background: var(--gray-50); border-radius: 8px; margin: 0 -6px; padding: 0 6px; }
    .act-item.clickable:hover { background: var(--gray-50); border-radius: 8px; margin: 0 -8px; padding: 4px 8px; }
    .task-body.clickable:hover .task-title { color: var(--orange, var(--orange-text)); }
    .leads-table tr.clickable:hover td { background: var(--gray-50); }
    .leads-table tr.clickable:hover .lead-link { color: var(--orange, var(--orange-text)); }

    /* Task close form */
    .task-close-form { padding: 6px 0 8px 28px; display: flex; flex-direction: column; gap: 6px; }
    .task-close-ta { width: 100%; border: 1px solid var(--gray-300); border-radius: 6px; padding: 6px 10px; font-size: 12px; font-family: inherit; resize: vertical; box-sizing: border-box; outline: none; }
    .task-close-ta:focus { border-color: var(--orange, var(--orange-strong)); box-shadow: var(--ring-field); }
    .task-close-btns { display: flex; gap: 6px; justify-content: flex-end; }

    /* Loading */
    .dash-loading { display: flex; align-items: center; justify-content: center; height: 50vh; }

    /* Tabs */
    .tabs { margin-bottom: 4px; }
    .tab-btn { flex: none; display: inline-flex; align-items: center; justify-content: center; gap: 6px; padding: 10px 16px; }
    .tab-badge-red { background: #EF4444; color: white; font-size: 10px; font-weight: 700; border-radius: 10px; padding: 1px 6px; border:var(--pill-border); }

    /* Churn Section */
    .churn-section { display: flex; flex-direction: column; gap: 14px; }
    .toolbar { background: var(--surface); display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .toolbar select, .toolbar .btn, .toolbar input { height: 36px; box-sizing: border-box; }
    .churn-filter-inp { padding: 0 16px; min-width: 200px; }
    .churn-filter-spacer { flex: 1; }
    .churn-gen-result { display: flex; align-items: center; gap: 8px; background: var(--gray-50); border: 1px solid color-mix(in srgb, #bbf7d0 var(--tint-mix), var(--surface)); border-radius: 8px; padding: 10px 14px; font-size: 14px; color: oklch(from #166534 max(l, var(--text-min-l)) c h); }
    .churn-gen-close { background: none; border: none; cursor: pointer; color: oklch(from #166534 max(l, var(--text-min-l)) c h); font-size: 14px; padding: 0 0 0 8px; margin-left: auto; }
    .churn-list { display: flex; flex-direction: column; gap: 8px; }
    .churn-empty { text-align: center; color: var(--gray-400); font-size: 14px; padding: 40px 0; }
    .churn-loading { display: flex; align-items: center; justify-content: center; padding: 40px; }
    .churn-item { display: flex; align-items: center; gap: 14px; background: var(--surface); border-radius: 12px; padding: 14px 18px 14px 0; cursor: pointer; box-shadow: var(--shadow-sm); transition: box-shadow .15s, transform .15s; }
    .churn-item:hover { box-shadow: var(--shadow); transform: translateY(-1px); }
    .churn-risk-bar { width: 4px; height: 56px; border-radius: 0 2px 2px 0; flex-shrink: 0; }
    .risk-critical .churn-risk-bar, .churn-risk-bar.risk-critical { background: #EF4444; }
    .risk-high     .churn-risk-bar, .churn-risk-bar.risk-high     { background: #F97316; }
    .risk-medium   .churn-risk-bar, .churn-risk-bar.risk-medium   { background: #F59E0B; }
    .risk-low      .churn-risk-bar, .churn-risk-bar.risk-low      { background: #3B82F6; }
    .churn-main { flex: 1; min-width: 0; }
    .churn-name { font-size: 14px; font-weight: 700; color: var(--gray-800); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .churn-meta { display: flex; align-items: center; gap: 4px; font-size: 12px; color: var(--gray-400); margin-top: 4px; }
    .churn-stats { display: flex; gap: 20px; flex-shrink: 0; }
    .churn-stat { display: flex; flex-direction: column; align-items: flex-end; }
    .churn-stat-val { font-size: 16px; font-weight: 700; color: var(--gray-800); }
    .churn-drop { color: oklch(from #ef4444 max(l, var(--text-min-l)) c h); }
    .churn-stat-lbl { font-size: 10px; color: var(--gray-400); white-space: nowrap; }
    .churn-score-wrap { display: flex; flex-direction: column; align-items: center; gap: 4px; min-width: 90px; flex-shrink: 0; }
    .churn-badge { padding: 4px 10px; border-radius: 16px; font-size: 12px; font-weight: 700; white-space: nowrap; }
    .risk-badge-critical { background: color-mix(in srgb, #fee2e2 var(--tint-mix), var(--surface)); color: oklch(from #991b1b max(l, var(--text-min-l)) c h); border:var(--pill-border); }
    .risk-badge-high     { background: color-mix(in srgb, #fed7aa var(--tint-mix), var(--surface)); color: oklch(from #9a3412 max(l, var(--text-min-l)) c h); border:var(--pill-border); }
    .risk-badge-medium   { background: color-mix(in srgb, #fef3c7 var(--tint-mix), var(--surface)); color: oklch(from #92400e max(l, var(--text-min-l)) c h); border:var(--pill-border); }
    .risk-badge-low      { background: color-mix(in srgb, #dbeafe var(--tint-mix), var(--surface)); color: oklch(from #1e40af max(l, var(--text-min-l)) c h); border:var(--pill-border); }
    .churn-score { font-size: 12px; color: var(--gray-500); }
    .churn-chevron { color: #D1D5DB; flex-shrink: 0; }
  `],
})
export class CrmSalesDashboardComponent implements OnInit, OnDestroy {
  private api      = inject(CrmApiService);
  private auth     = inject(AuthService);
  private cdr      = inject(ChangeDetectorRef);
  private host     = inject<ElementRef<HTMLElement>>(ElementRef);
  private router   = inject(Router);
  private projectTaskNavigation = inject(ProjectTaskNavigationService);
  private route    = inject(ActivatedRoute);
  private settings = inject(AppSettingsService);
  private transloco = inject(TranslocoService);
  readonly stages = inject(LeadStagesService);
  private locale   = inject(LocaleService);

  private trainingRefreshInterval: ReturnType<typeof setInterval> | null = null;

  loading = true;

  // Tabs
  activeTab: 'dashboard' | 'churn' = 'dashboard';

  // Churn
  churnRows:       ChurnPartner[] = [];
  churnFiltered:   ChurnPartner[] = [];
  churnSettings:   ChurnSettings | null = null;
  churnLoading     = false;
  churnLoaded      = false;
  churnFilterName  = '';
  churnFilterRisk  = '';
  churnFilterSalesperson = '';
  churnGenerating  = false;
  churnGenResult:  { created: number; skipped: number; total: number } | null = null;
  churnSalespersons: { id: string; name: string }[] = [];

  get isCrmManager(): boolean {
    const u = this.auth.user();
    return !!(u?.is_admin || (u as any)?.crm_role === 'sales_manager');
  }

  get churnCriticalCount(): number {
    return this.churnRows.filter(r => r.risk_level === 'critical').length;
  }

// KPI
  kpiNewLeads           = 0;
  kpiNewLeadsChange:    number | null = null;
  kpiNewLeadsValue      = 0;
  kpiNewLeadsValueChange: number | null = null;
  kpiActiveLeads        = 0;
  kpiPipelineValue      = 0;
  kpiWonCount           = 0;

  weekNavStart = '';
  weekNavEnd   = '';

  // Pipeline
  pipelineMode: 'value' | 'count' = 'value';
  pipeline: PipelineRow[] = [];
  pipelineTotal = 0;

  // Chart
  chartPeriod: '7d' | '30d' | '90d' = '30d';
  chartPolyline  = '';
  chartAreaPath  = '';
  chartCurrentValue = 0;
  chartPrevValue    = 0;
  chartXLabels: string[] = [];

  todayTasks:       ActivityTask[] = [];
  recentLeads:      Lead[] = [];
  recentActivities: any[]  = [];

  activitiesOffset  = 0;
  activitiesLoading = false;
  activitiesHasMore = true;

  closingTask:       ActivityTask | null = null;
  taskCloseComment = '';
  taskCloseSubmitted = false;

  private allLeads: Lead[] = [];

  myCallsPeriod         = 'cw';
  myCallsMinDuration    = true;
  myCallsMinDurationSec = 35;
  myCallsBars: CallBarRow[] = [];
  myCallsLoading = false;
  private myCallsCustomFrom = '';
  private myCallsCustomTo   = '';

  // Independent of the panel's period filter and >=Xs checkbox.
  // "Longer than 35 s" => backend filter duration_sec >= 36.
  readonly todayMinDurationSec = 35;
  readonly todayCallsGoal      = TODAY_CALLS_GOAL;
  todayCallCount    = 0;
  todayCallsLoading = false;
  todayCallsError   = false;
  private todayCallsInterval: ReturnType<typeof setInterval> | null = null;

  // Reached from the goal inclusive; the counter keeps growing (e.g. 38/37) and the medal stays.
  get todayGoalReached(): boolean {
    return this.todayCallCount >= this.todayCallsGoal;
  }

  get firstName(): string {
    const name = this.auth.user()?.display_name || this.auth.user()?.email || '';
    return name.split(' ')[0] || this.transloco.translate('crm.salesDashboard.header.fallbackName');
  }

  get weekRange(): string {
    const now = new Date();
    const day = now.getDay() || 7;
    const mon = new Date(now);
    mon.setDate(now.getDate() - day + 1);
    const sun = new Date(mon);
    sun.setDate(mon.getDate() + 6);
    return `${mon.getDate()} – ${sun.toLocaleDateString(this.locale.activeLocale(), { day: 'numeric', month: 'long', year: 'numeric' })}`;
  }

  get chartChangePercent(): number | null {
    if (!this.chartPrevValue) return null;
    return Math.round((this.chartCurrentValue - this.chartPrevValue) / this.chartPrevValue * 100);
  }

  ngOnInit() {
    this.route.queryParams.subscribe(p => {
      if (p['tab'] === 'churn') {
        this.activeTab = 'churn';
        this.cdr.markForCheck();
      }
    });
    forkJoin({
      dashboard: this.api.getDashboard(),
      leads:     this.api.getLeads({ limit: 500, page: 1 }),
      tasks:     this.api.getCrmTasks(),
    }).subscribe({
      next: ({ dashboard, leads, tasks }) => {
        this.allLeads = (leads as any).data || [];
        this.processPipeline(dashboard.pipeline || []);
        this.processLeads(this.allLeads);
        this.processTasks(tasks);
        this.loading = false;
        this.cdr.markForCheck();
      },
      error: () => {
        this.loading = false;
        this.cdr.markForCheck();
      },
    });
    this.refreshActivities();
    this.loadChurn();
    this.myCallsMinDurationSec = (this.settings.get('min_call_duration_sec') as number) || 35;
    this.loadMyCalls();
    this.loadTodayCalls();
    this.todayCallsInterval = setInterval(() => this.loadTodayCalls(), 60_000);
    this.trainingRefreshInterval = setInterval(() => {
      if (this.settings.settings().crm_training_mode) {
        this.api.getCrmTasks().subscribe({ next: tasks => { this.processTasks(tasks); this.cdr.markForCheck(); } });
        this.refreshActivities();
      }
    }, 30_000);
  }

  ngOnDestroy() {
    if (this.trainingRefreshInterval) clearInterval(this.trainingRefreshInterval);
    if (this.todayCallsInterval) clearInterval(this.todayCallsInterval);
  }

  loadTodayCalls() {
    this.todayCallsLoading = true;
    this.todayCallsError   = false;
    this.cdr.markForCheck();
    this.api.getMyCalls({ period: 'today', minDurationSec: this.todayMinDurationSec + 1 }).subscribe({
      next: rows => {
        this.todayCallCount = rows
          .filter(r => r.status === 'answered')
          .reduce((sum, r) => sum + Number(r.count), 0);
        this.todayCallsLoading = false;
        this.cdr.markForCheck();
      },
      error: () => {
        this.todayCallsError   = true;
        this.todayCallsLoading = false;
        this.cdr.markForCheck();
      },
    });
  }

  onMyCallsPeriodChange(event: PeriodChangeEvent) {
    this.myCallsPeriod     = event.preset;
    this.myCallsCustomFrom = event.from;
    this.myCallsCustomTo   = event.to;
    this.loadMyCalls();
  }

  loadMyCalls() {
    this.myCallsLoading = true;
    this.cdr.markForCheck();
    this.api.getMyCalls({
      period:         this.myCallsPeriod,
      fromDate:       this.myCallsCustomFrom || undefined,
      toDate:         this.myCallsCustomTo   || undefined,
      minDurationSec: this.myCallsMinDuration ? this.myCallsMinDurationSec : 0,
    }).subscribe({
      next: rows => {
        this.myCallsBars    = this.buildMyCallsBars(rows);
        this.myCallsLoading = false;
        this.cdr.markForCheck();
      },
      error: () => { this.myCallsLoading = false; this.cdr.markForCheck(); },
    });
  }

  private buildMyCallsBars(rows: MyCallTypeRow[]): CallBarRow[] {
    const bars = MY_CALL_TYPES.map(type => ({
      labelKey: type.labelKey,
      count: rows.filter(r => r.direction === type.direction && type.statuses.includes(r.status))
                 .reduce((sum, r) => sum + Number(r.count), 0),
      pct:   0,
      color: type.color,
    }));
    const max = Math.max(...bars.map(b => b.count), 1);
    bars.forEach(b => b.pct = Math.round((b.count / max) * 100));
    return bars;
  }

  refreshActivities() {
    this.activitiesOffset  = 0;
    this.activitiesHasMore = true;
    this.activitiesLoading = true;
    this.cdr.markForCheck();
    this.api.getDashboardActivities(0, 20).subscribe({
      next: rows => {
        this.recentActivities  = rows;
        this.activitiesOffset  = rows.length;
        this.activitiesHasMore = rows.length === 20;
        this.activitiesLoading = false;
        this.cdr.markForCheck();
      },
      error: () => {
        this.activitiesLoading = false;
        this.cdr.markForCheck();
      },
    });
  }

  onActivityScroll(event: Event) {
    const el = event.target as HTMLElement;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 120) {
      this.loadMoreActivities();
    }
  }

  loadMoreActivities() {
    if (this.activitiesLoading || !this.activitiesHasMore) return;
    this.activitiesLoading = true;
    this.cdr.markForCheck();
    this.api.getDashboardActivities(this.activitiesOffset, 20).subscribe({
      next: rows => {
        this.recentActivities  = [...this.recentActivities, ...rows];
        this.activitiesOffset += rows.length;
        this.activitiesHasMore = rows.length === 20;
        this.activitiesLoading = false;
        this.cdr.markForCheck();
      },
      error: () => {
        this.activitiesLoading = false;
        this.cdr.markForCheck();
      },
    });
  }

  loadChurn() {
    if (this.churnLoaded) return;
    this.churnLoading = true;
    this.cdr.markForCheck();
    this.api.getChurnData().subscribe({
      next: ({ rows, settings }) => {
        this.churnRows     = rows;
        this.churnSettings = settings;
        this.churnLoaded   = true;
        this.buildChurnSalespersons();
        this.applyChurnFilters();
        this.churnLoading  = false;
        this.cdr.markForCheck();
      },
      error: () => {
        this.churnLoading = false;
        this.cdr.markForCheck();
      },
    });
  }

  private buildChurnSalespersons() {
    const seen = new Map<string, string>();
    for (const r of this.churnRows) {
      if (r.salesperson_id && r.salesperson_name && !seen.has(r.salesperson_id)) {
        seen.set(r.salesperson_id, r.salesperson_name);
      }
    }
    this.churnSalespersons = [...seen.entries()].map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name, this.locale.activeLocale()));
  }

  onChurnFilter() {
    this.applyChurnFilters();
    this.cdr.markForCheck();
  }

  private applyChurnFilters() {
    let rows = this.churnRows;
    if (this.churnFilterName.trim()) {
      const q = this.churnFilterName.trim().toLowerCase();
      rows = rows.filter(r => r.display_name.toLowerCase().includes(q));
    }
    if (this.churnFilterRisk) {
      rows = rows.filter(r => r.risk_level === this.churnFilterRisk);
    }
    if (this.churnFilterSalesperson) {
      rows = rows.filter(r => r.salesperson_id === this.churnFilterSalesperson);
    }
    this.churnFiltered = rows;
  }

  generateChurnTasks() {
    if (this.churnGenerating) return;
    this.churnGenerating = true;
    this.churnGenResult  = null;
    this.cdr.markForCheck();
    this.api.generateChurnTasks().subscribe({
      next: result => {
        this.churnGenerating = false;
        this.churnGenResult  = result;
        // Odśwież listę
        this.churnLoaded = false;
        this.loadChurn();
        this.cdr.markForCheck();
      },
      error: () => {
        this.churnGenerating = false;
        this.cdr.markForCheck();
      },
    });
  }

  riskLabel(level: string): string {
    return CHURN_RISK_LEVELS.includes(level) ? this.transloco.translate('crm.partnerDetail.churn.levels.' + level) : level;
  }

  private processPipeline(raw: any[]) {
    // Etapy lejka tenanta + wygrana na końcu. Wcześniej ta lista była wpisana na
    // sztywno i nie zawierała Prezentacji, więc wykres lejka cicho ją pomijał,
    // choć KPI obok ją liczyło.
    // Wygrana może nie istnieć — tenant mógł ją usunąć. Wtedy lejek po prostu
    // kończy się na ostatnim etapie, bez kolumny „wygrane".
    const wonKey = this.stages.wonKey();
    const stages = [
      ...this.stages.funnel().map(s => ({ stage: s.key, color: this.stages.color(s.key) })),
      ...(wonKey ? [{ stage: wonKey, color: this.stages.color(wonKey) }] : []),
    ];
    const activeKeys = [...this.stages.funnel().map(s => s.key), 'onboarding', 'onboarded'];

    const map = new Map(raw.map(r => [r.stage, r]));

    this.pipeline = stages.map(s => ({
      ...s,
      count:  Number(map.get(s.stage)?.count)          || 0,
      value:  Number(map.get(s.stage)?.weighted_value) || 0,
      barPct: 0,
    }));

    this.kpiPipelineValue = raw.filter(r => activeKeys.includes(r.stage))
      .reduce((s, r) => s + (Number(r.weighted_value) || 0), 0);
    this.kpiActiveLeads = raw.filter(r => activeKeys.includes(r.stage))
      .reduce((s, r) => s + (Number(r.count) || 0), 0);
    this.kpiWonCount = wonKey ? (Number(map.get(wonKey)?.count) || 0) : 0;
    this.pipelineTotal = this.pipeline.reduce((s, r) => s + r.value, 0);

    this.refreshBars();
  }

  private refreshBars() {
    const vals = this.pipeline.map(r => this.pipelineMode === 'value' ? r.value : r.count);
    const max  = Math.max(...vals, 1);
    this.pipeline = this.pipeline.map(r => ({
      ...r,
      barPct: Math.round((this.pipelineMode === 'value' ? r.value : r.count) / max * 100),
    }));
  }

  private processLeads(leads: Lead[]) {
    this.recentLeads = leads.slice(0, 5);

    const now     = new Date();
    const day     = now.getDay() || 7;
    const thisMon = new Date(now);
    thisMon.setDate(now.getDate() - day + 1);
    thisMon.setHours(0, 0, 0, 0);
    const thisSun = new Date(thisMon);
    thisSun.setDate(thisMon.getDate() + 6);
    thisSun.setHours(23, 59, 59, 999);
    const lastMon = new Date(thisMon);
    lastMon.setDate(thisMon.getDate() - 7);

    const pad = (n: number) => String(n).padStart(2, '0');
    this.weekNavStart = `${thisMon.getFullYear()}-${pad(thisMon.getMonth()+1)}-${pad(thisMon.getDate())}`;
    this.weekNavEnd   = `${thisSun.getFullYear()}-${pad(thisSun.getMonth()+1)}-${pad(thisSun.getDate())}`;

    // KPI 1 & 2: only leads assigned to the logged-in user, created this/last week
    const userId  = this.auth.user()?.id;
    const myLeads = userId ? leads.filter(l => l.assigned_to === userId) : leads;

    const thisW = myLeads.filter(l => {
      const d = new Date(l.created_at);
      return d >= thisMon && d <= thisSun;
    });
    const lastW = myLeads.filter(l => {
      const d = new Date(l.created_at);
      return d >= lastMon && d < thisMon;
    });

    this.kpiNewLeads       = thisW.length;
    this.kpiNewLeadsChange = lastW.length > 0
      ? Math.round((thisW.length - lastW.length) / lastW.length * 100) : null;

    const thisWValue = thisW.reduce((s, l) => s + Number(l.value_pln || 0), 0);
    const lastWValue = lastW.reduce((s, l) => s + Number(l.value_pln || 0), 0);
    this.kpiNewLeadsValue       = thisWValue;
    this.kpiNewLeadsValueChange = lastWValue > 0
      ? Math.round((thisWValue - lastWValue) / lastWValue * 100) : null;

    this.buildChart(leads, this.chartPeriod);
  }

  private processTasks(tasks: ActivityTask[]) {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const tmrw  = new Date(today); tmrw.setDate(today.getDate() + 1);
    this.todayTasks = tasks
      // Project tasks have only a due date, so an open overdue one still belongs to "today".
      .filter(t => {
        if (!t.activity_at || (t.source_type === 'project' && t.status === 'closed')) return false;
        const d = new Date(t.activity_at);
        return d < tmrw && (d >= today || t.source_type === 'project');
      })
      .sort((a, b) => new Date(a.activity_at!).getTime() - new Date(b.activity_at!).getTime())
      .slice(0, 6);
  }


  private buildChart(leads: Lead[], period: string) {
    const DAYS  = period === '7d' ? 7 : period === '90d' ? 90 : 30;
    const today = new Date();
    const daily = new Map<number, number>();

    leads.forEach(l => {
      const val = Number(l.value_pln);
      if (!val || !l.close_date) return;
      const da = Math.floor((today.getTime() - new Date(l.close_date).getTime()) / 86_400_000);
      if (da >= 0 && da < DAYS) daily.set(DAYS - 1 - da, (daily.get(DAYS - 1 - da) || 0) + val);
    });

    let cum = 0;
    const cumVals: number[] = [];
    for (let i = 0; i < DAYS; i++) { cum += (daily.get(i) || 0); cumVals.push(cum); }
    this.chartCurrentValue = cum;

    let prev = 0;
    leads.forEach(l => {
      const val = Number(l.value_pln);
      if (!val || !l.close_date) return;
      const da = Math.floor((today.getTime() - new Date(l.close_date).getTime()) / 86_400_000);
      if (da >= DAYS && da < DAYS * 2) prev += val;
    });
    this.chartPrevValue = prev;

    const W = 400, H = 110, PAD = 8;
    const maxV = Math.max(...cumVals, 1);
    const pts  = cumVals.map((v, i) => ({
      x: (i / Math.max(DAYS - 1, 1)) * W,
      y: H - PAD - (v / maxV) * (H - 2 * PAD),
    }));

    this.chartPolyline = pts.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    this.chartAreaPath = `M0,${H} ` + pts.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ') + ` L${W},${H} Z`;

    this.chartXLabels = [0, 1, 2, 3, 4].map(i => {
      const da = DAYS - 1 - Math.round(i * (DAYS - 1) / 4);
      const d  = new Date(today);
      d.setDate(today.getDate() - da);
      return d.getDate() + ' ' + d.toLocaleDateString(this.locale.activeLocale(), { month: 'short' });
    });
  }

  onPipelineModeChange() { this.refreshBars(); }

  onChartPeriodChange() {
    this.buildChart(this.allLeads, this.chartPeriod);
    this.cdr.markForCheck();
  }

  toggleTask(task: ActivityTask) {
    if (task.source_type !== 'lead' && task.source_type !== 'partner') return;
    if (task.status === 'closed') {
      const prev = task.status;
      task.status = 'open';
      const call: Observable<any> = task.source_type === 'lead'
        ? this.api.updateLeadActivity(+task.source_id, task.id, { status: 'open' })
        : this.api.updatePartnerActivity(+task.source_id, task.id, { status: 'open' });
      call.subscribe({ error: () => { task.status = prev; this.cdr.markForCheck(); } });
    } else {
      this.closingTask = task;
      this.taskCloseComment = '';
      this.taskCloseSubmitted = false;
      // The task list has a fixed height and a hidden scrollbar: without this the
      // comment form can open below the visible part and the click looks dead.
      setTimeout(() => this.host.nativeElement.querySelector('.task-close-form')
        ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
    }
    this.cdr.markForCheck();
  }

  cancelCloseTask() {
    this.closingTask = null;
    this.taskCloseComment = '';
    this.taskCloseSubmitted = false;
    this.cdr.markForCheck();
  }

  confirmCloseTaskDash() {
    const t = this.closingTask;
    if (!t) return;
    if (!this.taskCloseComment.trim()) {
      this.taskCloseSubmitted = true;
      return;
    }
    this.taskCloseSubmitted = false;
    if (t.source_type !== 'lead' && t.source_type !== 'partner') return;
    const comment = this.taskCloseComment.trim();
    const stamp = new Date().toLocaleString(this.locale.activeLocale(), { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    const closedNote = this.transloco.translate('crm.salesDashboard.tasks.closedNote', { date: stamp, comment });
    const newBody = t.body?.trim() ? `${closedNote}\n\n${t.body}` : closedNote;
    const prev = t.status;
    t.status = 'closed';
    const call: Observable<any> = t.source_type === 'lead'
      ? this.api.updateLeadActivity(+t.source_id, t.id, { status: 'closed', close_comment: comment, body: newBody })
      : this.api.updatePartnerActivity(+t.source_id, t.id, { status: 'closed', close_comment: comment, body: newBody });
    call.subscribe({
      next: () => {
        t.close_comment = comment;
        t.body = newBody;
        this.closingTask = null;
        this.taskCloseComment = '';
        this.taskCloseSubmitted = false;
        this.cdr.markForCheck();
      },
      error: () => {
        t.status = prev;
        this.closingTask = null;
        this.taskCloseComment = '';
        this.taskCloseSubmitted = false;
        this.cdr.markForCheck();
      },
    });
    this.cdr.markForCheck();
  }

  isOverdue(t: ActivityTask): boolean {
    if (t.all_day) return !!t.activity_at && !this.isDueToday(t) && new Date(t.activity_at) < new Date();
    return !!t.activity_at && new Date(t.activity_at) < new Date();
  }

  private isDueToday(t: ActivityTask): boolean {
    return !!t.activity_at && new Date(t.activity_at).toDateString() === new Date().toDateString();
  }

  /** Money in the unit that fits its size: zł, thousands, millions or billions. */
  fmtValue(v: number): string {
    const locale = this.locale.activeLocale();
    const key = 'crm.salesDashboard.currency.';
    const abs = Math.abs(v || 0);
    const short = (n: number) => n.toLocaleString(locale, { maximumFractionDigits: 1 });
    if (abs >= 1_000_000_000) return this.transloco.translate(key + 'billionsPln', { value: short(v / 1_000_000_000) });
    if (abs >= 1_000_000)     return this.transloco.translate(key + 'millionsPln', { value: short(v / 1_000_000) });
    if (abs >= 1_000)         return this.transloco.translate(key + 'thousandsPln', { value: Math.round(v / 1_000).toLocaleString(locale) });
    return this.transloco.translate(key + 'pln', { value: Math.round(v || 0).toLocaleString(locale) });
  }

  fmtValueShort(v: number): string {
    return this.fmtValue(v);
  }

  /** Which icon a task row shows. A task created by the call analyser ("Follow-up telefoniczny") is a
   *  call-back, so it gets the phone icon even though it is stored as a plain task. */
  taskIconType(task: ActivityTask): string {
    if (task.type === 'task' && /telefon|phone|call/i.test(task.title ?? '')) return 'call';
    return task.type;
  }

  calendarEntryOf(task: ActivityTask): CalendarEntry | null {
    return activityCalendarEntry(task);
  }

  taskTime(t: ActivityTask): string {
    if (t.all_day) return this.transloco.translate(this.isOverdue(t) && !this.isDueToday(t) ? 'crm.salesDashboard.tasks.overdue' : 'crm.salesDashboard.tasks.dueToday');
    return t.activity_at
      ? new Date(t.activity_at).toLocaleTimeString(this.locale.activeLocale(), { hour: '2-digit', minute: '2-digit' })
      : '';
  }

  actTime(a: any): string {
    if (!a.activity_at) return '';
    const d   = new Date(a.activity_at);
    const tod = new Date(); tod.setHours(0, 0, 0, 0);
    const yes = new Date(tod); yes.setDate(tod.getDate() - 1);
    if (d >= tod) return d.toLocaleTimeString(this.locale.activeLocale(), { hour: '2-digit', minute: '2-digit' });
    if (d >= yes) return this.transloco.translate('crm.salesDashboard.activity.yesterday');
    return d.toLocaleDateString(this.locale.activeLocale(), { day: '2-digit', month: '2-digit' });
  }

  actIcon(type: string): string {
    return ({ task:'check-circle', call:'phone', email:'mail', meeting:'handshake', note:'note', doc_sent:'file', training:'graduation', qbr:'chart' } as Record<string,string>)[type] || 'message';
  }

  actBg(type: string): string {
    return ({ task:'#D1FAE5', call:'#DCFCE7', email:'#DBEAFE', meeting:'#EDE9FE', note:'#FEF3C7', doc_sent:'#CFFAFE', training:'#F3E8FF' } as Record<string,string>)[type] || '#F3F4F6';
  }

  stageLabel(stage: string): string {
    // Nazwa wpisana przez tenanta wygrywa nad dashboardowym brzmieniem etapu;
    // dopóki tenant nie zmienił nazwy, zostaje dotychczasowe tłumaczenie.
    const own = this.stages.customLabel(stage);
    if (own) return own;
    if (DASHBOARD_STAGE_LABELS.includes(stage)) return this.transloco.translate('crm.salesDashboard.stages.' + stage);
    return this.stages.label(stage);
  }

  goToLeads(queryParams: Record<string, string> = {}) {
    this.router.navigate(['/crm/leads'], { queryParams: { view: 'table', mine: 'true', ...queryParams } });
  }

  goToLead(id: number) {
    this.router.navigate(['/crm/leads', id]);
  }

  goToPartner(id: string | number) {
    this.router.navigate(['/crm/partners', id]);
  }

  goToSource(a: any) {
    if (a.source_type === 'lead')       this.router.navigate(['/crm/leads',    a.source_id]);
    if (a.source_type === 'partner')    this.router.navigate(['/crm/partners', a.source_id]);
    if (a.source_type === 'onboarding') this.router.navigate(['/crm/onboarding'], { queryParams: { partner: a.source_id } });
    if (a.source_type === 'document')   this.router.navigate(['/documents', a.source_id]);
  }

  goToTaskSource(t: ActivityTask) {
    if (t.source_type === 'lead')       this.router.navigate(['/crm/leads',    t.source_id]);
    if (t.source_type === 'partner')    this.router.navigate(['/crm/partners', t.source_id]);
    if (t.source_type === 'onboarding') this.router.navigate(['/crm/onboarding'], { queryParams: { partner: t.source_id } });
    if (t.source_type === 'document')   this.router.navigate(['/documents', t.source_id]);
    if (t.source_type === 'project') {
      this.projectTaskNavigation.open(String(t.source_id), t.project_task_id ?? null, {
        label: this.transloco.translate('crm.salesDashboard.tabs.dashboard'), route: ['/crm/dashboard'],
      });
    }
  }

  goToPipelineStage(row: PipelineRow) {
    this.router.navigate(['/crm/leads'], { queryParams: { stage: row.stage, label: this.stageLabel(row.stage) } });
  }

  trackById(_: number, item: { uid?: string; id?: any }) { return item.uid ?? item.id; }

  actTypeName(type: string): string {
    if (type === 'email') return this.transloco.translate('crm.salesDashboard.activity.incomingEmail');
    return SHARED_ACTIVITY_TYPE_LABELS.includes(type) ? this.transloco.translate('crm.labels.activityTypes.' + type) : type;
  }

  actStatusLabel(s: string): string {
    return this.transloco.translate('crm.labels.activityStatuses.' + (s === 'closed' ? 'closed' : s === 'open' ? 'open' : 'new'));
  }

  stripHtml(html: string): string {
    if (!html) return '';
    return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  }
}
