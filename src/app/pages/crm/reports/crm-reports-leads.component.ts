// src/app/pages/crm/reports/crm-reports-leads.component.ts
import {
  Component, OnInit, AfterViewInit, inject, ChangeDetectorRef,
  NgZone, ChangeDetectionStrategy, ElementRef, ViewChild,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import {
  CrmApiService, LeadsReport, LeadsReportKpi, LeadsReportStageVelocity, LeadsReportActivityByRep,
  CrmUser,
} from '../../../core/services/crm-api.service';
import { Router } from '@angular/router';
import { TooltipComponent } from '../../../shared/components/tooltip/tooltip.component';
import { forkJoin } from 'rxjs';
import { AuthService } from '../../../core/auth/auth.service';
import { TranslocoDirective, TranslocoService, provideTranslocoScope } from '@jsverse/transloco';
import { leadSourceLabelKey } from '../../../core/i18n/crm-label-keys';
import { LeadStagesService } from '../../../core/services/lead-stages.service';
import { TenantDefaultLabelPipe, TenantDefaultLabels } from '../../../core/i18n/tenant-default-label.pipe';

function getPeriodDates(preset: string): { from: string; to: string; periodEnd: string } {
  const now = new Date();
  const today = now.toISOString().substring(0, 10);
  const fmt = (d: Date) => d.toISOString().substring(0, 10);
  const shift = (n: number) => { const d = new Date(now); d.setMonth(d.getMonth() + n); return fmt(d); };
  switch (preset) {
    case '1m': {
      const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
      return { from: fmt(new Date(now.getFullYear(), now.getMonth(), 1)), to: today, periodEnd: fmt(end) };
    }
    case '3m':  return { from: shift(-3), to: today, periodEnd: today };
    case '6m':  return { from: shift(-6), to: today, periodEnd: today };
    case 'ytd': {
      const end = fmt(new Date(now.getFullYear(), 11, 31));
      return { from: `${now.getFullYear()}-01-01`, to: today, periodEnd: end };
    }
    case 'cq': {
      const q     = Math.floor(now.getMonth() / 3);
      const qFrom = new Date(now.getFullYear(), q * 3, 1);
      const qTo   = new Date(now.getFullYear(), q * 3 + 3, 0);  // ostatni dzień kwartału
      return {
        from:      fmt(qFrom),
        to:        today,          // filtr created_at do dziś
        periodEnd: fmt(qTo),       // koniec kwartału — dla close_date i budżetu
      };
    }
    default: {
      const end = fmt(new Date(now.getFullYear(), 11, 31));
      return { from: `${now.getFullYear()}-01-01`, to: today, periodEnd: end };
    }
  }
}

@Component({
  selector: 'wt-crm-reports-leads',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, FormsModule, RouterModule, TooltipComponent, TranslocoDirective, TenantDefaultLabelPipe],
  providers: [provideTranslocoScope('crm')],
  template: `
<ng-container *transloco="let t; prefix: 'crm'">
<div style="display:flex;flex-direction:column;height:100%;overflow:hidden">

<!-- TOPBAR -->
<div id="topbar" style="height:60px;background:var(--surface);border-bottom:1px solid var(--gray-200);display:flex;align-items:center;gap:12px;padding:0 24px;flex-shrink:0">
  <span class="page-title" style="font-family:'Sora',sans-serif;font-size:18px;font-weight:700;color:var(--gray-800)">{{ t('reports.common.title') }}</span>
  <span style="flex:1"></span>
  <button class="btn btn-g btn-sm" (click)="load()">
    {{ loading ? '…' : '↻ ' + t('reports.common.refresh') }}
  </button>
</div>

<!-- CONTENT -->
<div class="page-body" style="flex:1;overflow-y:auto;padding:20px 24px 24px">

  <!-- Filtry -->
  <div class="toolbar">
    <select class="sel" [(ngModel)]="periodPreset" (ngModelChange)="onPresetChange()">
      <option value="1m">{{ t('reports.common.periods.currentMonth') }}</option>
      <option value="cq">{{ t('reports.common.periods.currentQuarter') }}</option>
      <option value="3m">{{ t('reports.common.periods.last3Months') }}</option>
      <option value="6m">{{ t('reports.common.periods.last6Months') }}</option>
      <option value="ytd">{{ t('reports.common.periods.currentYear', { year: currentYear }) }}</option>
    </select>
    <select class="sel" *ngIf="isManager" [(ngModel)]="assignedTo" (ngModelChange)="onRepFilterChange($event)">
      <option value="">{{ t('leadsList.filters.allReps') }}</option>
      <option *ngFor="let u of crmUsers" [value]="u.id">{{ u.display_name }}</option>
    </select>
    <button *ngIf="persistRepName" class="btn btn-g btn-sm" (click)="clearRepFilter()">
      × {{ persistRepName }}
    </button>
  </div>

  <!-- loading bar -->
  <div *ngIf="loading" style="height:3px;background:linear-gradient(90deg,var(--orange-strong),#4DC671);border-radius:2px;margin-bottom:16px"></div>

  <!-- Brak danych -->
  <div *ngIf="!loading && !kpi" style="display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:300px;color:var(--gray-400)">
    <div class="ico-tile ico-tile--lg" style="margin:0 auto 12px"><i class="ei ei-chart"></i></div>
    <div style="font-size:16px;font-weight:600">{{ t('reports.leads.empty.title') }}</div>
    <div style="font-size:14px;margin-top:4px">{{ t('reports.leads.empty.hint') }}</div>
  </div>

  <ng-container *ngIf="kpi">

  <!-- KPI ROW -->
  <div style="display:grid;grid-template-columns:repeat(5,1fr);gap:16px;margin-bottom:20px">
    <div class="stat-card">
      <div class="stat-val" style="color:var(--orange-text);cursor:pointer"
           (click)="goToLeads({}, t('reports.leads.drilldown.pipelineAll'))"
           [title]="t('reports.leads.tooltips.viewLeads')">{{ kpi.pipeline_value | number:'1.0-0' }}</div>
      <div class="stat-lbl">{{ t('leadsList.stats.pipeline') }}<wt-tooltip key="crm.leads.kpi.pipeline"></wt-tooltip></div>
      <div class="stat-trend" *ngIf="kpi.active > 0" style="color:oklch(from #16a34a max(l, var(--text-min-l)) c h)">↑ {{ t('reports.leads.kpi.activeCount', { count: kpi.active }) }}</div>
      <div style="margin-top:6px;padding-top:6px;border-top:1px solid var(--gray-200);cursor:pointer"
           (click)="goToLeads({close_date_from: dateFrom, close_date_to: periodEnd}, t('reports.leads.drilldown.plannedInPeriod'))"
           [title]="t('reports.leads.tooltips.viewLeadsClosingInPeriod')">
        <div style="font-size:10px;color:var(--gray-400);font-weight:500">{{ t('reports.leads.kpi.plannedDelivery') }} ↗</div>
        <div style="font-size:14px;font-weight:700;color:var(--orange-text)">
          {{ (kpi.pipeline_in_period ?? 0) | number:'1.0-0' }} PLN
        </div>
      </div>
    </div>
    <!-- Kafelek wygranych tylko u tenanta, który ma etap wygranej -->
    <div class="stat-card" *ngIf="stages.wonKey() as wonKey">
      <div class="stat-val" style="color:oklch(from #22c55e max(l, var(--text-min-l)) c h);cursor:pointer"
           (click)="goToLeads({stage: wonKey}, t('reports.leads.drilldown.won'))"
           [title]="t('reports.leads.tooltips.viewWonLeads')">{{ kpi.won_value | number:'1.0-0' }}</div>
      <div class="stat-lbl">{{ t('reports.common.kpi.wonPln') }}<wt-tooltip key="crm.leads.kpi.won"></wt-tooltip></div>
      <div class="stat-trend" style="color:oklch(from #16a34a max(l, var(--text-min-l)) c h)">↑ {{ t('reports.leads.kpi.contractsCount', { count: kpi.won }) }}</div>
      <div style="margin-top:6px;padding-top:6px;border-top:1px solid var(--gray-200)">
        <div style="font-size:10px;color:var(--gray-400);font-weight:500;cursor:pointer"
             (click)="goToLeads({close_date_from: dateFrom, close_date_to: periodEnd}, t('reports.leads.drilldown.plannedBudget'))"
             [title]="t('reports.leads.tooltips.viewLeadsInPeriod')">{{ t('reports.leads.kpi.plannedBudget') }} ↗</div>
        <div style="font-size:14px;font-weight:700;color:oklch(from #7c3aed max(l, var(--text-min-l)) c h)">
          {{ budgetTotal | number:'1.0-0' }} PLN
        </div>
        <div *ngIf="budgetTotal > 0" style="height:4px;background:var(--gray-200);border-radius:2px;margin-top:4px;overflow:hidden">
          <div [style.width.%]="min100(kpi.won_value / budgetTotal * 100)"
               [style.background]="kpi.won_value >= budgetTotal ? '#22C55E' : '#7C3AED'"
               style="height:100%;border-radius:2px;transition:width .3s"></div>
        </div>
        <div *ngIf="budgetTotal === 0" style="font-size:10px;color:#d1d5db;margin-top:2px">{{ t('reports.leads.kpi.noPlan') }}</div>
      </div>
    </div>
    <div class="stat-card">
      <div class="stat-val">{{ kpi.win_rate || 0 }}%</div>
      <div class="stat-lbl">{{ t('reports.common.kpi.winRate') }}<wt-tooltip key="crm.leads.kpi.win_rate"></wt-tooltip></div>
      <div class="stat-trend" style="color:var(--gray-400)">{{ kpi.won }} / {{ kpi.won + kpi.lost }}</div>
    </div>
    <div class="stat-card">
      <div class="stat-val">{{ kpi.avg_cycle_days ? t('reports.common.days', { count: kpi.avg_cycle_days }) : '—' }}</div>
      <div class="stat-lbl">{{ t('reports.common.kpi.avgSalesCycle') }}<wt-tooltip key="crm.leads.kpi.avg_cycle"></wt-tooltip></div>
    </div>
    <div class="stat-card">
      <div class="stat-val" style="color:oklch(from #7c3aed max(l, var(--text-min-l)) c h)">{{ budgetTotal | number:'1.0-0' }}</div>
      <div class="stat-lbl">{{ t('reports.leads.kpi.plannedBudgetPln') }}<wt-tooltip key="crm.leads.kpi.budget"></wt-tooltip></div>
      <div class="stat-trend" *ngIf="budgetTotal > 0 && kpi.won_value > 0" [style.color]="kpi.won_value >= budgetTotal ? 'oklch(from #16a34a max(l, var(--text-min-l)) c h)' : 'oklch(from #dc2626 max(l, var(--text-min-l)) c h)'">
        {{ kpi.won_value >= budgetTotal ? '✓' : '' }} {{ t('reports.leads.kpi.budgetCompletion', { value: ((kpi.won_value / budgetTotal * 100) | number:'1.0-0') }) }}
      </div>
      <div class="stat-trend" *ngIf="budgetTotal === 0" style="color:var(--gray-400)">{{ t('reports.leads.kpi.noPlan') }}</div>
    </div>
  </div>

  <!-- ROW 1: Lejek + Bar chart -->
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:20px;margin-bottom:20px">

    <!-- Lejek sprzedażowy -->
    <div class="card" style="padding:20px">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:18px">
        <div style="font-family:'Sora',sans-serif;font-size:14px;font-weight:700;color:var(--gray-800)">{{ t('reports.common.funnel.title') }}<wt-tooltip key="crm.leads.funnel.title"></wt-tooltip></div>
        <span style="font-size:12px;color:var(--gray-400)">{{ t('reports.common.funnel.subtitle') }}<wt-tooltip key="crm.leads.funnel.pct"></wt-tooltip></span>
      </div>
      <div #funnelEl></div>
      <div class="keep-2col" style="margin-top:16px;display:grid;grid-template-columns:1fr 1fr;gap:8px;font-size:12px">
        <div style="background:var(--gray-50);border-radius:8px;padding:8px 10px">
          <div style="color:var(--gray-400);margin-bottom:2px">{{ t('reports.leads.funnel.conversionToWon') }}<wt-tooltip key="crm.leads.funnel.conversion"></wt-tooltip></div>
          <div style="font-weight:700;color:var(--gray-800);font-family:'Sora',sans-serif">{{ kpi.win_rate || 0 }}%</div>
        </div>
        <div style="background:var(--gray-50);border-radius:8px;padding:8px 10px">
          <div style="color:var(--gray-400);margin-bottom:2px">{{ t('reports.common.kpi.avgWonValue') }}<wt-tooltip key="crm.leads.funnel.avg_won"></wt-tooltip></div>
          <div style="font-weight:700;color:var(--gray-800);font-family:'Sora',sans-serif">{{ kpi.won > 0 ? ((kpi.won_value / kpi.won) | number:'1.0-0') : '—' }} PLN</div>
        </div>
        <div style="background:var(--gray-50);border-radius:8px;padding:8px 10px">
          <div style="color:var(--gray-400);margin-bottom:2px">{{ t('reports.common.kpi.activeLeads') }}<wt-tooltip key="crm.leads.funnel.active"></wt-tooltip></div>
          <div style="font-weight:700;color:var(--gray-800);font-family:'Sora',sans-serif">{{ kpi.active }}</div>
        </div>
        <div style="background:var(--gray-50);border-radius:8px;padding:8px 10px">
          <div style="color:var(--gray-400);margin-bottom:2px">{{ t('leadsList.stats.hot') }} <i class="ei ei-flame"></i><wt-tooltip key="crm.leads.funnel.hot"></wt-tooltip></div>
          <div style="font-weight:700;color:var(--orange-text);font-family:'Sora',sans-serif">{{ kpi.hot }}</div>
        </div>
      </div>
    </div>

    <!-- Przychody miesięczne (bar chart) -->
    <div class="card" style="padding:20px">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:18px">
        <div style="font-family:'Sora',sans-serif;font-size:14px;font-weight:700;color:var(--gray-800)">{{ t('reports.leads.trend.title') }}<wt-tooltip key="crm.leads.trend.title"></wt-tooltip></div>
        <div style="display:flex;gap:10px;font-size:12px;color:var(--gray-400)">
          <span style="display:flex;align-items:center;gap:4px">
            <span style="width:10px;height:10px;background:var(--orange-strong);border-radius:2px;display:inline-block"></span>{{ t('reports.leads.trend.won') }}
          </span>
          <span style="display:flex;align-items:center;gap:4px">
            <span style="width:10px;height:10px;background:color-mix(in srgb, #bfdbfe var(--tint-mix), var(--surface));border-radius:2px;display:inline-block"></span>{{ t('reports.leads.trend.new') }}
          </span>
        </div>
      </div>
      <div #barEl style="display:flex;align-items:flex-end;gap:6px;height:160px;padding-bottom:24px;position:relative;border-bottom:1px solid var(--gray-200)"></div>
      <div #barLabels style="display:flex;gap:6px;margin-top:6px"></div>
    </div>
  </div>

  <!-- ROW 2: Handlowcy + Aktywność -->
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:20px;margin-bottom:20px" *ngIf="isManager">

    <!-- Tabela handlowców -->
    <div class="card" style="padding:20px">
      <div style="font-family:'Sora',sans-serif;font-size:14px;font-weight:700;color:var(--gray-800);margin-bottom:14px">{{ t('reports.common.salespeopleResults') }}<wt-tooltip key="crm.leads.reps.title"></wt-tooltip></div>
      <table style="width:100%;border-collapse:collapse;font-size:12px">
        <thead>
          <tr style="border-bottom:1px solid var(--gray-200)">
            <th style="text-align:left;padding:6px 8px;font-size:10px;text-transform:uppercase;color:var(--gray-400);font-weight:600">{{ t('leadsList.fields.salesRep') }}</th>
            <th style="text-align:right;padding:6px 8px;font-size:10px;text-transform:uppercase;color:var(--gray-400);font-weight:600">{{ t('reports.common.columns.leads') }}<wt-tooltip key="crm.leads.reps.col.leads"></wt-tooltip></th>
            <th style="text-align:right;padding:6px 8px;font-size:10px;text-transform:uppercase;color:var(--gray-400);font-weight:600">{{ t('reports.common.columns.pipeline') }}<wt-tooltip key="crm.leads.reps.col.pipeline"></wt-tooltip></th>
            <th style="text-align:right;padding:6px 8px;font-size:10px;text-transform:uppercase;color:var(--gray-400);font-weight:600">{{ t('reports.common.columns.won') }}<wt-tooltip key="crm.leads.reps.col.won"></wt-tooltip></th>
            <th style="text-align:right;padding:6px 8px;font-size:10px;text-transform:uppercase;color:var(--gray-400);font-weight:600">{{ t('reports.common.columns.winRatePct') }}<wt-tooltip key="crm.leads.reps.col.win_rate"></wt-tooltip></th>
            <th style="padding:6px 8px;font-size:10px;text-transform:uppercase;color:var(--gray-400);font-weight:600">{{ t('reports.common.columns.progress') }}<wt-tooltip key="crm.leads.reps.col.progress"></wt-tooltip></th>
          </tr>
        </thead>
        <tbody>
          <tr *ngFor="let r of byRep; let last = last"
              [style.border-bottom]="last ? 'none' : '1px solid #f4f4f5'"
              style="cursor:pointer" [title]="t('reports.leads.tooltips.viewSalespersonLeads')"
              (click)="goToLeads({assigned_to: r.rep_id}, t('leadsList.filters.repChip', { name: r.rep_name }))">
            <td style="padding:8px 8px">
              <div style="display:flex;align-items:center;gap:8px">
                <div [style.background]="avatarColor(r.rep_name)" style="width:24px;height:24px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:700;color:white;flex-shrink:0">{{ initials(r.rep_name) }}</div>
                <span style="font-weight:600;color:var(--gray-800)">{{ r.rep_name }}</span>
              </div>
            </td>
            <td style="text-align:right;padding:8px 8px;color:var(--gray-500)">{{ r.total }}</td>
            <td style="text-align:right;padding:8px 8px;font-weight:600;color:var(--orange-text);font-family:'Sora',sans-serif">{{ r.pipeline_value | number:'1.0-0' }}</td>
            <td style="text-align:right;padding:8px 8px;color:oklch(from #22c55e max(l, var(--text-min-l)) c h);font-weight:600">{{ r.won_value > 0 ? (r.won_value | number:'1.0-0') : '—' }}</td>
            <td style="text-align:right;padding:8px 8px;color:var(--gray-500)">{{ r.win_rate || 0 }}%</td>
            <td style="padding:8px 8px">
              <div style="width:80px;height:6px;background:var(--gray-100);border-radius:3px;overflow:hidden">
                <div [style.width.%]="r.win_rate || 0" [style.background]="barColor(r.win_rate)" style="height:100%;border-radius:3px"></div>
              </div>
            </td>
          </tr>
          <tr *ngIf="!byRep.length">
            <td colspan="6" style="text-align:center;padding:20px;color:var(--gray-400);font-size:12px">{{ t('reports.common.noData') }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- Aktywność handlowców -->
    <div class="card" style="padding:20px">
      <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:14px">
        <div style="font-family:'Sora',sans-serif;font-size:14px;font-weight:700;color:var(--gray-800)">{{ t('reports.leads.activity.title') }}</div>
        <div style="display:flex;flex-wrap:wrap;gap:8px">
          <button class="fchip" [class.on]="activitySource==='all'"     (click)="setActivitySource('all')">{{ t('reports.leads.activity.sourceAll') }}</button>
          <button class="fchip" [class.on]="activitySource==='lead'"    (click)="setActivitySource('lead')">{{ t('reports.leads.activity.sourceLeads') }}</button>
          <button class="fchip" [class.on]="activitySource==='partner'" (click)="setActivitySource('partner')">{{ t('reports.leads.activity.sourcePartners') }}</button>
        </div>
      </div>
      <div class="act-types">
        <button *ngFor="let activityType of ACTIVITY_TYPES" class="fchip"
          [class.on]="activityTypeFilter.includes(activityType.key)"
          (click)="toggleActivityType(activityType.key)">
          <span class="act-dot" [style.background]="activityType.color"></span>
          {{ t(activityType.labelKey) }}
        </button>
      </div>
      <div #activityEl></div>
    </div>
  </div>

  <!-- ROW 2b: Źródła leadów (donut) — dla wszystkich -->
  <div style="display:grid;grid-template-columns:1fr;gap:20px;margin-bottom:20px">
    <div class="card" style="padding:20px">
      <div style="font-family:'Sora',sans-serif;font-size:14px;font-weight:700;color:var(--gray-800);margin-bottom:14px">{{ t('reports.common.leadSources.title') }}<wt-tooltip key="crm.leads.sources.title"></wt-tooltip></div>
      <div style="display:flex;align-items:center;gap:20px">
        <svg width="120" height="120" viewBox="0 0 120 120" #donutSvg>
          <circle cx="60" cy="60" r="44" fill="none" stroke="#F4F4F5" stroke-width="18"/>
        </svg>
        <div #donutLegend style="flex:1;display:flex;flex-direction:column;gap:8px;font-size:12px"></div>
      </div>
      <div style="margin-top:14px;padding-top:14px;border-top:1px solid var(--gray-200)">
        <div style="font-size:12px;font-weight:600;text-transform:uppercase;color:var(--gray-400);letter-spacing:.5px;margin-bottom:8px">{{ t('reports.leads.sourceQuality.title') }}<wt-tooltip key="crm.leads.sources.quality"></wt-tooltip></div>
        <div style="display:flex;flex-direction:column;gap:4px;font-size:12px">
          <div *ngFor="let s of topSourcesWin" style="display:flex;justify-content:space-between">
            <span>{{ s.label }}</span>
            <span [style.color]="s.wr >= 50 ? 'oklch(from #22c55e max(l, var(--text-min-l)) c h)' : s.wr >= 30 ? 'var(--orange-text)' : 'var(--gray-400)'" style="font-weight:700">{{ t('reports.common.leadSources.winRate', { value: s.wr }) }}</span>
          </div>
        </div>
      </div>
    </div>
  </div>

  <!-- ROW 2c: new leads by week -->
  <div class="card" style="padding:20px;margin-bottom:20px">
    <div style="font-family:'Sora',sans-serif;font-size:14px;font-weight:700;color:var(--gray-800);margin-bottom:16px">{{ t('reports.leads.weeklyNew') }}</div>
    <div class="weekly">
      <ng-container *ngFor="let week of newLeadsWeekly">
        <span class="weekly-lbl">{{ week.week_start | date:'d MMM' }} – {{ week.week_end | date:'d MMM y' }}</span>
        <div class="weekly-track"><div class="weekly-bar" [style.width.%]="week.count / weeklyMax * 100"></div></div>
        <span class="weekly-cnt">{{ week.count }}</span>
      </ng-container>
    </div>
    <div *ngIf="!newLeadsWeekly.length" style="color:var(--gray-400);font-size:12px;text-align:center;padding:12px">{{ t('reports.common.noData') }}</div>
  </div>

  <!-- ROW 3: Velocity + Lost reasons -->
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:20px">

    <!-- Czas w etapie -->
    <div class="card" style="padding:20px">
      <div style="font-family:'Sora',sans-serif;font-size:14px;font-weight:700;color:var(--gray-800);margin-bottom:16px">{{ t('reports.leads.velocity.title') }}<wt-tooltip key="crm.leads.velocity.title"></wt-tooltip></div>
      <div #velocityEl style="display:flex;flex-direction:column;gap:10px"></div>
      <div *ngIf="!velocityData.length" style="color:var(--gray-400);font-size:12px;text-align:center;padding:20px">{{ t('reports.common.noData') }}</div>
    </div>

    <!-- Powody przegranej -->
    <div class="card" style="padding:20px">
      <div style="font-family:'Sora',sans-serif;font-size:14px;font-weight:700;color:var(--gray-800);margin-bottom:16px">{{ t('reports.common.lostReasons') }}<wt-tooltip key="crm.leads.lost.title"></wt-tooltip></div>
      <div #lostEl style="display:flex;flex-direction:column;gap:10px"></div>
      <div *ngIf="!lostReasons.length" style="color:var(--gray-400);font-size:12px;text-align:center;padding:12px">{{ t('reports.leads.lostReasons.empty') }}</div>
      <div *ngIf="lostReasons.length" style="margin-top:16px;padding:12px 16px;background:var(--gray-50);border:1px solid color-mix(in srgb, #bbf7d0 var(--tint-mix), var(--surface));border-radius:12px;font-size:12px;color:oklch(from #166534 max(l, var(--text-min-l)) c h)">
        <i class="ei ei-bulb"></i><strong>{{ t('reports.leads.lostReasons.topReason') }}</strong> {{ lostReasons[0].reason | tenantLabel:'lostReasons' }} ({{ t('reports.leads.lostReasons.leadsCount', { count: lostReasons[0].count }) }})
      </div>
    </div>
  </div>

  </ng-container>
</div>
</div>
</ng-container>
  `,
  styles: [`
    .weekly { display:grid; grid-template-columns:max-content minmax(0, 1fr) max-content; align-items:center; gap:8px 12px; font-size:12px; }
    .weekly-lbl { color:var(--gray-600); font-variant-numeric:tabular-nums; }
    .weekly-track { height:8px; background:var(--gray-100); border-radius:4px; overflow:hidden; }
    .weekly-bar { height:100%; background:var(--orange); border-radius:4px; }
    .weekly-cnt { font-weight:700; color:var(--gray-800); text-align:right; }
    /* Filter card under the title bar — same as the leads list (shadow/radius/padding from global .toolbar). */
    .toolbar { background:var(--surface); display:flex; align-items:center; gap:8px 12px; flex-wrap:wrap; margin-bottom:16px; }
    .toolbar .btn-sm { height:36px; box-sizing:border-box; }
    .act-types { display:flex; flex-wrap:wrap; gap:8px; margin-bottom:12px; }
    .act-types .fchip:not(.on) { opacity:.55; }
    .act-dot { width:8px; height:8px; border-radius:50%; flex-shrink:0; }
  `],
})
export class CrmReportsLeadsComponent implements OnInit, AfterViewInit {
  @ViewChild('funnelEl', { static: false }) funnelEl!: ElementRef;
  @ViewChild('barEl',    { static: false }) barEl!:    ElementRef;
  @ViewChild('barLabels',{ static: false }) barLabels!:ElementRef;
  @ViewChild('donutSvg', { static: false }) donutSvg!: ElementRef;
  @ViewChild('donutLegend',{static:false}) donutLegend!:ElementRef;
  @ViewChild('velocityEl',{static:false}) velocityEl!:ElementRef;
  @ViewChild('lostEl',     { static: false }) lostEl!:     ElementRef;
  @ViewChild('activityEl', { static: false }) activityEl!: ElementRef;

  private api    = inject(CrmApiService);
  private auth   = inject(AuthService);
  private cdr    = inject(ChangeDetectorRef);
  private zone   = inject(NgZone);
  private router = inject(Router);
  private transloco = inject(TranslocoService);
  private readonly tenantLabels = inject(TenantDefaultLabels);
  readonly stages = inject(LeadStagesService);

  loading      = false;
  periodPreset = 'cq';        // pkt 3: domyślnie bieżący kwartał
  dateFrom     = '';
  dateTo       = '';
  periodEnd    = '';  // rzeczywisty koniec okresu (nie przycięty do dziś) — dla close_date i budżetu
  assignedTo   = '';
  persistRepName = '';
  private readonly REP_FILTER_KEY = 'crm_rep_filter';
  currentYear  = new Date().getFullYear();
  budgetTotal  = 0;           // pkt 4/5/8: planowany budżet

  kpi: LeadsReportKpi | null = null;
  byRep:       any[] = [];
  bySource:    any[] = [];
  lostReasons: any[] = [];
  funnel:      any[] = [];
  monthly:     any[] = [];
  velocityData:any[] = [];
  newLeadsWeekly: { week_start: string; week_end: Date; count: number }[] = [];
  weeklyMax = 1;
  stageVelocity: LeadsReportStageVelocity[] = [];
  crmUsers:    CrmUser[] = [];

  activityByRep:    LeadsReportActivityByRep[] = [];
  activitySource:   'all' | 'lead' | 'partner' = 'all';
  readonly ACTIVITY_TYPES = [
    { key: 'call',    labelKey: 'activity.tabs.calls',                  color: 'oklch(from #3b82f6 max(l, var(--text-min-l)) c h)' },
    { key: 'meeting', labelKey: 'activity.tabs.meetings',               color: 'oklch(from #22c55e max(l, var(--text-min-l)) c h)' },
    { key: 'email',   labelKey: 'reports.leads.activity.types.email',   color: 'var(--orange-text)' },
    { key: 'task',    labelKey: 'activity.tabs.tasks',                  color: '#A855F7' },
    { key: 'note',    labelKey: 'activity.tabs.notes',                  color: 'oklch(from #f59e0b max(l, var(--text-min-l)) c h)' },
  ];
  activityTypeFilter: string[] = ['call', 'meeting', 'email', 'task', 'note'];

  private chartsBuilt = false;

  min100(v: number): number { return Math.min(100, Math.max(0, v || 0)); }

  /** Przejdź do listy leadów z odpowiednimi filtrami */
  goToLeads(filters: Record<string, string>, label: string): void {
    const qp: any = { label };
    // Przekaż handlowca jeśli jest wybrany
    if (this.assignedTo) qp['assigned_to'] = this.assignedTo;
    // Przekaż filtry
    Object.assign(qp, filters);
    this.router.navigate(['/crm/leads'], { queryParams: qp });
  }

  get isManager() {
    const u = this.auth.user();
    return u?.is_admin || u?.crm_role === 'sales_manager';
  }

  get topSourcesWin() {
    return this.bySource.slice(0, 4).map(s => ({
      label: this.sourceLabel(s.source),
      wr: s.count > 0 ? Math.round(s.won_count / s.count * 100) : 0,
    })).sort((a, b) => b.wr - a.wr);
  }

  ngOnInit(): void {
    if (this.isManager) {
      this.api.getCrmUsers().subscribe({ next: u => { this.crmUsers = u; this.cdr.markForCheck(); }, error: () => {} });
    }
    // Załaduj dynamiczne źródła z app_settings
    this.api.getLeadSources().subscribe({
      next: sources => { this.zone.run(() => { this._dynamicSources = sources; this.cdr.markForCheck(); }); },
      error: () => {},
    });
    // Persistowany filtr handlowca
    try {
      const saved = sessionStorage.getItem(this.REP_FILTER_KEY);
      if (saved) {
        const { userId, displayName } = JSON.parse(saved);
        this.assignedTo    = userId;
        this.persistRepName = displayName;
      }
    } catch { }
    // The charts are drawn from TypeScript into elements of the translated template,
    // so the crm texts must be loaded before the first report arrives.
    this.transloco.load(`crm/${this.transloco.getActiveLang()}`).subscribe(() => this.onPresetChange());
  }

  onRepFilterChange(userId: string): void {
    const user = this.crmUsers.find(u => u.id === userId);
    const displayName = user?.display_name || '';
    this.persistRepName = userId ? displayName : '';
    try {
      if (userId) sessionStorage.setItem(this.REP_FILTER_KEY, JSON.stringify({ userId, displayName }));
      else        sessionStorage.removeItem(this.REP_FILTER_KEY);
    } catch { }
    this.load();
  }

  clearRepFilter(): void {
    this.assignedTo     = '';
    this.persistRepName = '';
    try { sessionStorage.removeItem(this.REP_FILTER_KEY); } catch { }
    this.load();
  }

  ngAfterViewInit(): void {}

  onPresetChange(): void {
    const { from, to, periodEnd } = getPeriodDates(this.periodPreset);
    this.dateFrom   = from;
    this.dateTo     = to;
    this.periodEnd  = periodEnd;
    this.load();
  }

  load(): void {
    this.loading = true;
    this.chartsBuilt = false;
    const p: any = {};
    if (this.dateFrom)  p.date_from  = this.dateFrom;
    if (this.dateTo)    p.date_to    = this.dateTo;
    if (this.periodEnd) p.period_end = this.periodEnd; // koniec okresu dla close_date
    if (this.assignedTo && this.isManager) p.assigned_to = this.assignedTo;

    // Pobierz raport + planowany budżet równolegle (pkt 4/8)
    const budgetP: any = { year: this.currentYear };
    if (this.dateFrom)  budgetP.date_from = this.dateFrom;
    if (this.periodEnd) budgetP.date_to   = this.periodEnd; // budżet wg pełnego okresu
    if (this.assignedTo && this.isManager) budgetP.assigned_to = this.assignedTo;

    this.api.getLeadsReport(p).subscribe({
      next: (report: LeadsReport) => {
        this.zone.run(() => {
          this.kpi         = report.kpi;
          this.funnel      = report.funnel || [];
          this.monthly     = report.monthly || [];
          this.byRep       = report.by_rep || [];
          this.bySource    = report.by_source || [];
          this.lostReasons = report.lost_reasons || [];
          this.stageVelocity = report.stage_velocity || [];
          this.activityByRep = report.activity_by_rep || [];
          this.velocityData = this.buildVelocityData();
          this.newLeadsWeekly = (report.new_leads_weekly ?? []).map(week => {
            const weekEnd = new Date(`${week.week_start}T00:00:00`);
            weekEnd.setDate(weekEnd.getDate() + 6);
            return { ...week, week_end: weekEnd };
          });
          this.weeklyMax = Math.max(1, ...this.newLeadsWeekly.map(week => week.count));
          this.loading     = false;
          this.cdr.markForCheck();
          setTimeout(() => this.buildCharts(), 80);
        });
      },
      error: () => { this.zone.run(() => { this.loading = false; this.cdr.markForCheck(); }); },
    });

    // Budżet (pkt 4/5/8)
    this.api.getSalesBudgetTotal(budgetP).subscribe({
      next: b => this.zone.run(() => { this.budgetTotal = b.total || 0; this.cdr.markForCheck(); }),
      error: () => this.zone.run(() => { this.budgetTotal = 0; this.cdr.markForCheck(); }),
    });
  }

  private buildVelocityData(): any[] {
    if (!this.stageVelocity?.length) return [];
    // Kolejność etapów jest konfigurowalna per tenant, więc sortujemy po jego
    // konfiguracji, nie po liście w tym pliku.
    const stageOrder = this.stages.all().map(s => s.key);
    const sorted = [...this.stageVelocity].sort(
      (a, b) => stageOrder.indexOf(a.stage) - stageOrder.indexOf(b.stage)
    );
    return sorted.map(v => ({
      stage: v.stage,
      label: this.stageLabel(v.stage),
      days:  v.avg_days ?? 0,
      count: v.count,
    }));
  }

  private buildCharts(): void {
    if (this.chartsBuilt) return;
    this.chartsBuilt = true;
    this.buildFunnel();
    this.buildBarChart();
    this.buildDonut();
    this.buildVelocity();
    this.buildLostBars();
    this.buildActivityChart();
  }

  setActivitySource(src: 'all' | 'lead' | 'partner'): void {
    this.activitySource = src;
    this.cdr.markForCheck();
    this.buildActivityChart();
  }

  toggleActivityType(key: string): void {
    const active = this.activityTypeFilter.includes(key);
    if (active && this.activityTypeFilter.length === 1) {
      this.activityTypeFilter = this.ACTIVITY_TYPES.map(t => t.key);
    } else if (active) {
      this.activityTypeFilter = this.activityTypeFilter.filter(k => k !== key);
    } else {
      this.activityTypeFilter = [...this.activityTypeFilter, key];
    }
    this.cdr.markForCheck();
    this.buildActivityChart();
  }

  private buildActivityChart(): void {
    const el = this.activityEl?.nativeElement;
    if (!el) return;
    el.innerHTML = '';

    const srcData = this.activitySource === 'all'
      ? this.activityByRep
      : this.activityByRep.filter((r: any) => r.source === this.activitySource);
    const allTypesSelected = this.activityTypeFilter.length === this.ACTIVITY_TYPES.length;
    const data = allTypesSelected
      ? srcData
      : srcData.filter((r: any) => this.activityTypeFilter.includes(r.type));

    if (!data?.length) {
      el.innerHTML = '<div style="color:var(--gray-400);font-size:12px;text-align:center;padding:32px 0">' + this.transloco.translate('crm.reports.leads.activity.empty') + '</div>';
      return;
    }

    const TYPE_COLORS: Record<string, string> = {
      call: '#3B82F6', meeting: '#22C55E', email: '#3BAA5D', task: '#A855F7', note: '#F59E0B',
    };
    const TYPE_LABELS: Record<string, string> = {};
    for (const type of this.ACTIVITY_TYPES) TYPE_LABELS[type.key] = this.transloco.translate('crm.' + type.labelKey);
    const TYPE_ORDER = ['call', 'meeting', 'email', 'task', 'note'];

    const repMap = new Map<string, { rep_name: string; types: Record<string, number>; total: number }>();
    for (const row of data) {
      const key = row.rep_id ?? row.rep_name;
      if (!repMap.has(key)) repMap.set(key, { rep_name: row.rep_name, types: {}, total: 0 });
      const entry = repMap.get(key)!;
      entry.types[row.type] = (entry.types[row.type] || 0) + (row.count || 0);
      entry.total += (row.count || 0);
    }

    const reps = Array.from(repMap.values()).sort((a, b) => b.total - a.total);
    const typesPresent = TYPE_ORDER.filter(t => reps.some(r => r.types[t]));
    if (!typesPresent.length) {
      el.innerHTML = '<div style="color:var(--gray-400);font-size:12px;text-align:center;padding:32px 0">' + this.transloco.translate('crm.reports.leads.activity.empty') + '</div>';
      return;
    }
    const maxTotal = reps[0].total || 1;

    const legendDiv = document.createElement('div');
    legendDiv.style.cssText = 'display:flex;flex-wrap:wrap;gap:4px 10px;margin-bottom:12px;font-size:12px';
    typesPresent.forEach(t => {
      const item = document.createElement('span');
      item.style.cssText = 'display:flex;align-items:center;gap:4px;color:var(--gray-600)';
      item.innerHTML = `<span style="width:8px;height:8px;background:${TYPE_COLORS[t]};border-radius:2px;display:inline-block;flex-shrink:0"></span>${TYPE_LABELS[t] || t}`;
      legendDiv.appendChild(item);
    });
    el.appendChild(legendDiv);

    const rowsDiv = document.createElement('div');
    rowsDiv.style.cssText = 'display:flex;flex-direction:column;gap:4px';

    reps.forEach(rep => {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:center;gap:6px';

      const parts = rep.rep_name.split(' ').filter(Boolean);
      const shortName = parts.length >= 2
        ? parts[0] + ' ' + parts[parts.length - 1][0] + '.'
        : rep.rep_name;

      const nameEl = document.createElement('div');
      nameEl.style.cssText = 'width:90px;font-size:12px;color:var(--gray-700);font-weight:600;text-align:right;flex-shrink:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
      nameEl.title       = rep.rep_name;
      nameEl.textContent = shortName;

      const barOuter = document.createElement('div');
      barOuter.style.cssText = 'flex:1;background:var(--gray-100);border-radius:4px;height:18px;overflow:hidden';

      const widthPct = Math.max(2, Math.round(rep.total / maxTotal * 100));
      const barInner = document.createElement('div');
      barInner.style.cssText = `width:${widthPct}%;height:100%;display:flex`;

      typesPresent.forEach(t => {
        const val = rep.types[t] || 0;
        if (!val) return;
        const seg = document.createElement('div');
        seg.style.cssText = `flex:${val};height:100%;background:${TYPE_COLORS[t]};opacity:.88`;
        seg.title = `${TYPE_LABELS[t] || t}: ${val}`;
        barInner.appendChild(seg);
      });
      barOuter.appendChild(barInner);

      const totalEl = document.createElement('div');
      totalEl.style.cssText = 'width:24px;font-size:12px;font-weight:700;color:var(--gray-700);text-align:right;flex-shrink:0';
      totalEl.textContent = String(rep.total);

      row.appendChild(nameEl);
      row.appendChild(barOuter);
      row.appendChild(totalEl);
      rowsDiv.appendChild(row);
    });

    el.appendChild(rowsDiv);
  }

  private buildFunnel(): void {
    const el = this.funnelEl?.nativeElement;
    if (!el) return;
    el.innerHTML = '';

    // Onboarding wydzielone poza główny lejek — liczymy tylko aktywny onboarding, nie zakończony
    const onbRows  = this.funnel.filter(f => f.stage === 'onboarding');
    const mainRows = this.funnel.filter(f => !['onboarding','onboarded'].includes(f.stage));
    const active   = mainRows.filter(f => !this.stages.isClosed(f.stage));
    const all      = [...active, ...mainRows.filter(f => this.stages.isClosed(f.stage))];
    const onbCount = onbRows.reduce((s, d) => s + d.count, 0);
    const onbValue = onbRows.reduce((s, d) => s + parseFloat(d.value), 0);

    if (!all.length && !onbCount) { el.innerHTML = '<div style="color:var(--gray-400);font-size:12px;text-align:center;padding:20px">' + this.transloco.translate('crm.reports.common.noData') + '</div>'; return; }
    const maxVal = Math.max(...all.map(d => d.value), onbValue, 1);
    all.forEach((d, i) => {
      const pct = Math.round(d.value / maxVal * 100);
      const label = this.stageLabel(d.stage);
      const color = this.stages.color(d.stage);
      const conv = (i < active.length - 1 && all[i+1])
        ? `<div style="width:34px;text-align:center;font-size:10px;color:var(--gray-400);flex-shrink:0">${d.count>0?Math.round(all[i+1].count/d.count*100):0}%↓</div>`
        : '<div style="width:34px"></div>';
      const sep = i === active.length - 1 && active.length < all.length
        ? '<div style="height:1px;background:var(--gray-100);margin:4px 0"></div>' : '';
      const row = document.createElement('div');
      row.style.cssText = 'margin-bottom:6px;cursor:pointer';
      row.title = this.transloco.translate('crm.reports.leads.tooltips.viewStageLeads', { stage: label });
      row.addEventListener('click', () => this.goToLeads({ stage: d.stage }, this.transloco.translate('crm.reports.leads.drilldown.funnel', { stage: label })));
      row.innerHTML = `${sep}<div style="display:flex;align-items:center;gap:8px">
        <div style="width:88px;font-size:12px;color:var(--gray-500);text-align:right;flex-shrink:0">${label}</div>
        <div style="flex:1;position:relative;height:26px">
          <div style="position:absolute;inset:0;background:var(--gray-100);border-radius:4px"></div>
          <div style="position:absolute;top:0;left:0;width:${pct}%;height:100%;background:${color};border-radius:4px;opacity:.85"></div>
          <div style="position:absolute;inset:0;display:flex;align-items:center;padding:0 8px">
            <span style="font-size:10px;font-weight:700;color:var(--gray-700)">${this.transloco.translate('crm.reports.common.leadsShort', { count: d.count })}</span>
            <span style="font-size:10px;font-weight:600;color:var(--gray-700);margin-left:auto">${(d.value/1000).toFixed(0)}k PLN</span>
          </div>
        </div>${conv}</div>`;
      el.appendChild(row);
    });

    // Pasek "W onboardingu" — łączy onboarding + onboarded, prowadzi do sekcji Onboarding
    if (onbCount > 0) {
      const pct = Math.round(onbValue / maxVal * 100);
      const sep = document.createElement('div');
      sep.style.cssText = 'height:1px;background:var(--gray-100);margin:6px 0 6px 0';
      el.appendChild(sep);
      const row = document.createElement('div');
      row.style.cssText = 'margin-bottom:6px;cursor:pointer';
      row.title = this.transloco.translate('crm.reports.leads.tooltips.goToOnboarding');
      row.addEventListener('click', () => this.router.navigate(['/crm/onboarding']));
      row.innerHTML = `<div style="display:flex;align-items:center;gap:8px">
        <div style="width:88px;font-size:12px;color:oklch(from #0891b2 max(l, var(--text-min-l)) c h);text-align:right;flex-shrink:0;font-weight:600">${this.stageLabel('onboarding')}</div>
        <div style="flex:1;position:relative;height:26px">
          <div style="position:absolute;inset:0;background:var(--gray-100);border-radius:4px"></div>
          <div style="position:absolute;top:0;left:0;width:${pct}%;height:100%;background:#06B6D4;border-radius:4px;opacity:.85"></div>
          <div style="position:absolute;inset:0;display:flex;align-items:center;padding:0 8px">
            <span style="font-size:10px;font-weight:700;color:var(--gray-700)">${this.transloco.translate('crm.reports.common.leadsShort', { count: onbCount })}</span>
            <span style="font-size:10px;font-weight:600;color:var(--gray-700);margin-left:auto">${(onbValue/1000).toFixed(0)}k PLN</span>
          </div>
        </div>
        <div style="width:34px;text-align:center;font-size:12px;color:oklch(from #0891b2 max(l, var(--text-min-l)) c h);flex-shrink:0">→</div>
      </div>`;
      el.appendChild(row);
    }
  }

  private buildBarChart(): void {
    const el = this.barEl?.nativeElement;
    const labels = this.barLabels?.nativeElement;
    if (!el || !labels) return;
    el.innerHTML = ''; labels.innerHTML = '';
    if (!this.monthly.length) { el.innerHTML = '<div style="color:var(--gray-400);font-size:12px;text-align:center;padding:40px 0;width:100%">' + this.transloco.translate('crm.reports.common.noData') + '</div>'; return; }
    const data = this.monthly.slice(-12);
    const maxVal = Math.max(...data.map(d => Math.max(d.active_leads, d.won)), 1);
    data.forEach(d => {
      const wonH    = d.won          ? Math.max(4, Math.round(d.won          / maxVal * 140)) : 0;
      const activeH = d.active_leads ? Math.max(4, Math.round(d.active_leads / maxVal * 140)) : 0;
      const col   = document.createElement('div');
      col.style.cssText = 'flex:1;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:100%;gap:2px';
      col.innerHTML = `
        <div style="width:100%;display:flex;gap:2px;align-items:flex-end;justify-content:center">
          ${d.active_leads ? `<div style="flex:1;height:${activeH}px;background:color-mix(in srgb, #bfdbfe var(--tint-mix), var(--surface));border-radius:3px 3px 0 0" title="${this.transloco.translate('crm.reports.leads.trend.activeTooltip', { count: d.active_leads })}"></div>` : '<div style="flex:1"></div>'}
          ${d.won ? `<div style="flex:1;height:${wonH}px;background:var(--orange-strong);border-radius:3px 3px 0 0" title="${this.transloco.translate('crm.reports.leads.trend.wonTooltip', { count: d.won })}"></div>` : '<div style="flex:1"></div>'}
        </div>
        ${d.won ? `<div style="font-size:10px;color:var(--orange-text);font-weight:700">${d.won}</div>` : '<div style="height:14px"></div>'}`;
      el.appendChild(col);
      const lbl = document.createElement('div');
      lbl.style.cssText = 'flex:1;text-align:center;font-size:12px;color:var(--gray-400)';
      lbl.textContent = d.month.substring(5, 7) + '/' + d.month.substring(2, 4);
      labels.appendChild(lbl);
    });
  }

  private buildDonut(): void {
    const svg = this.donutSvg?.nativeElement;
    const legend = this.donutLegend?.nativeElement;
    if (!svg || !legend) return;
    // remove old segments
    svg.querySelectorAll('.seg').forEach((s: Element) => s.remove());
    svg.querySelectorAll('text').forEach((s: Element) => s.remove());
    svg.querySelectorAll('circle.hole').forEach((s: Element) => s.remove());
    legend.innerHTML = '';
    if (!this.bySource.length) return;

    const data = this.bySource.slice(0, 5);
    const total = data.reduce((s, d) => s + d.count, 0) || 1;
    const colors = ['#3BAA5D','#22C55E','#3B82F6','#A855F7','#F59E0B'];
    const r = 44, cx = 60, cy = 60;
    let angle = -Math.PI / 2;
    data.forEach((d, i) => {
      const sweep = (d.count / total) * 2 * Math.PI;
      const x1 = cx + r * Math.cos(angle), y1 = cy + r * Math.sin(angle);
      angle += sweep;
      const x2 = cx + r * Math.cos(angle), y2 = cy + r * Math.sin(angle);
      const large = d.count / total > 0.5 ? 1 : 0;
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('class', 'seg');
      path.setAttribute('d', `M${cx} ${cy} L${x1} ${y1} A${r} ${r} 0 ${large} 1 ${x2} ${y2}Z`);
      path.setAttribute('fill', colors[i]); path.setAttribute('opacity', '0.9');
      svg.appendChild(path);
    });
    const hole = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    hole.setAttribute('cx', '60'); hole.setAttribute('cy', '60'); hole.setAttribute('r', '30');
    hole.setAttribute('fill', 'white'); hole.setAttribute('class', 'hole');
    svg.appendChild(hole);
    const t1 = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    t1.setAttribute('x', '60'); t1.setAttribute('y', '57'); t1.setAttribute('text-anchor', 'middle');
    t1.setAttribute('font-size', '13'); t1.setAttribute('font-weight', '700'); t1.setAttribute('fill', '#18181B');
    t1.textContent = String(total);
    svg.appendChild(t1);
    const t2 = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    t2.setAttribute('x', '60'); t2.setAttribute('y', '69'); t2.setAttribute('text-anchor', 'middle');
    t2.setAttribute('font-size', '9'); t2.setAttribute('fill', '#A1A1AA');
    t2.textContent = this.transloco.translate('crm.reports.common.leadSources.totalCaption');
    svg.appendChild(t2);
    data.forEach((d, i) => {
      const item = document.createElement('div');
      item.style.cssText = 'display:flex;align-items:center;gap:6px';
      item.style.cursor = 'pointer';
      item.title = this.transloco.translate('crm.reports.leads.tooltips.viewSourceLeads', { source: this.sourceLabel(d.source) });
      item.addEventListener('click', () => this.goToLeads({ source: d.source }, this.transloco.translate('crm.reports.leads.drilldown.source', { source: this.sourceLabel(d.source) })));
      item.innerHTML = `<span style="width:10px;height:10px;border-radius:2px;background:${colors[i]};flex-shrink:0;display:inline-block"></span><span style="color:var(--gray-600);font-size:12px">${this.sourceLabel(d.source)}</span><span style="margin-left:auto;font-weight:700;color:var(--gray-800);font-size:12px">${Math.round(d.count/total*100)}%</span>`;
      legend.appendChild(item);
    });
  }

  private buildVelocity(): void {
    const el = this.velocityEl?.nativeElement;
    if (!el) return;
    el.innerHTML = '';
    if (!this.velocityData.length) return;
    const max = Math.max(...this.velocityData.map(d => d.days), 1);
    // Legend: show max scale
    const legend = document.createElement('div');
    legend.style.cssText = 'font-size:10px;color:var(--gray-400);text-align:right;margin-bottom:8px';
    legend.textContent = this.transloco.translate('crm.reports.leads.velocity.scale', { count: max });
    el.appendChild(legend);
    this.velocityData.forEach((d: any) => {
      const pct   = Math.round(d.days / max * 100);
      const color = pct > 80 ? '#EF4444' : pct > 60 ? '#F59E0B' : '#22C55E';
      const count = d.count ? `<span style="font-size:10px;color:var(--gray-500);font-weight:400">&nbsp;(${this.transloco.translate('crm.reports.common.leadsShort', { count: d.count })})</span>` : '';
      const row = document.createElement('div');
      row.style.cssText = 'margin-bottom:10px;cursor:pointer';
      row.title = this.transloco.translate('crm.reports.leads.tooltips.viewStageLeads', { stage: d.label });
      row.addEventListener('click', () => this.goToLeads({ stage: d.stage }, this.transloco.translate('crm.reports.leads.drilldown.velocity', { stage: d.label })));
      row.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:4px">
          <span style="font-size:12px;color:var(--gray-700);font-weight:600">${d.label}${count}</span>
          <span style="font-size:14px;font-weight:700;color:${color}">${this.transloco.translate('crm.reports.common.days', { count: d.days })}</span>
        </div>
        <div style="height:8px;background:color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface));border-radius:4px;overflow:hidden">
          <div style="width:${pct}%;height:100%;background:${color};border-radius:4px;transition:width .3s"></div>
        </div>`;
      el.appendChild(row);
    });
  }

  private buildLostBars(): void {
    const el = this.lostEl?.nativeElement;
    if (!el) return;
    el.innerHTML = '';
    const colors = ['#EF4444','#F59E0B','#94A3B8','#3B82F6','#A855F7'];
    const max = this.lostReasons[0]?.count || 1;
    this.lostReasons.slice(0, 5).forEach((d, i) => {
      const pct = Math.round(d.count / max * 100);
      const row = document.createElement('div');
      row.style.cursor = 'pointer';
      const reasonLabel = this.tenantLabels.label('lostReasons', d.reason);
      row.title = this.transloco.translate('crm.reports.leads.tooltips.viewLostLeads', { reason: reasonLabel });
      const lostReason = d.reason === '— brak powodu —' ? '' : d.reason;
      row.addEventListener('click', () => this.goToLeads(
        lostReason ? { stage: 'closed_lost', lost_reason: lostReason } : { stage: 'closed_lost' },
        this.transloco.translate('crm.reports.leads.drilldown.lost', { reason: reasonLabel })
      ));
      row.innerHTML = `<div style="display:flex;justify-content:space-between;margin-bottom:4px"><span style="font-size:12px;color:var(--gray-600)">${reasonLabel}</span><span style="font-size:12px;font-weight:700;color:${colors[i]}">${d.count}</span></div><div style="height:8px;background:var(--gray-100);border-radius:4px;overflow:hidden"><div style="width:${pct}%;height:100%;background:${colors[i]};border-radius:4px;opacity:.8"></div></div>`;
      el.appendChild(row);
    });
  }

  private _dynamicSources: { value: string; label: string }[] = [];
  sourceLabel(v: string): string {
    const key = leadSourceLabelKey(v);
    if (key) return this.transloco.translate('crm.' + key);
    return this._dynamicSources.find(s => s.value === v)?.label ?? v;
  }
  private stageLabel(stage: string): string { return this.stages.label(stage); }
  barColor(wr: number): string { return wr >= 50 ? '#22C55E' : wr >= 30 ? '#3BAA5D' : '#3B82F6'; }
  initials(name: string): string { return (name || '?').split(' ').map(w => w[0]).slice(0,2).join('').toUpperCase(); }
  avatarColor(name: string): string { let h = 0; for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360; return `hsl(${h},55%,48%)`; }
}
