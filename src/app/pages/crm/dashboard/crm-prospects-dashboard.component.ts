import {
  Component, OnInit, inject, ChangeDetectionStrategy, ChangeDetectorRef,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TranslocoDirective, TranslocoPipe, TranslocoService, provideTranslocoScope } from '@jsverse/transloco';
import {
  CrmApiService,
  ProspectDashLeadRow, ProspectDashScoreRow, ProspectDashAiTagRow,
  ProspectDashEnrichedRow, ProspectDashCallRow,
} from '../../../core/services/crm-api.service';
import { forkJoin } from 'rxjs';
import { LeadStagesService } from '../../../core/services/lead-stages.service';
import { AppSettingsService } from '../../../core/services/app-settings.service';

// ─── Typy pomocnicze ────────────────────────────────────────────────

interface BarSegment { label: string; value: number; pct: number; color: string; }
interface BarRow     { label: string; total: number; segments: BarSegment[]; }

// Paleta: zimne barwy (błękit) dla niskich scorów → ciepłe → czerwony dla najwyższych
const SCORE_PALETTE = [
  '#93c5fd', '#60a5fa', '#38bdf8',
  '#2dd4bf', '#34d399', '#a3e635',
  '#facc15', '#fb923c', '#ef4444',
];

// Wartości przychodzące z API, nie etykiety — porównania muszą zostać na nich,
// a tłumaczymy dopiero przy wyświetlaniu (scoreRangeLabel / aiTagLabel).
const SCORE_RANGE_NONE = 'brak';
const AI_TAG_NONE = 'bez taga AI';

function scoreSortKey(range: string): number {
  if (range === SCORE_RANGE_NONE) return -Infinity;
  const m = range.match(/\d+/);
  const num = m ? parseInt(m[0], 10) : 0;
  if (range.startsWith('<'))  return num - 0.5;
  if (range.startsWith('≥')) return num + 100.5; // po wszystkich przedziałach
  return num;
}

function buildScoreColorMap(ranges: string[]): Map<string, string> {
  const map = new Map<string, string>([[SCORE_RANGE_NONE, '#9ca3af']]);
  const sorted = [...ranges].filter(r => r !== SCORE_RANGE_NONE)
    .sort((a, b) => scoreSortKey(a) - scoreSortKey(b));
  sorted.forEach((r, i) => {
    const n = sorted.length;
    const idx = n <= 1 ? SCORE_PALETTE.length - 1
      : Math.round((i / (n - 1)) * (SCORE_PALETTE.length - 1));
    map.set(r, SCORE_PALETTE[idx]);
  });
  return map;
}

const CALL_STATUS_COLORS: Record<string, string> = {
  answered:     '#4ade80',
  missed:       '#f87171',
  not_answered: '#fb923c',
  rejected:     '#a78bfa',
  error:        '#9ca3af',
};

const AI_TAG_COLORS: Record<string, string> = {
  'AI70%': '#4ade80',
  'AI50%': '#60a5fa',
  'AI30%': '#fdba74',
  'AI0%':  '#9ca3af',
  [AI_TAG_NONE]: '#c4b5fd',
};


function aiPct(tag: string): number { return parseInt(tag.match(/\d+/)?.[0] ?? '0', 10); }

type Period = 'this_week' | 'this_month' | 'this_quarter' | 'ytd' | 'prev_week' | 'prev_month' | 'prev_quarter' | 'prev_year' | 'custom';
const PERIODS: Period[] = [
  'this_week', 'this_month', 'this_quarter', 'ytd',
  'prev_week', 'prev_month', 'prev_quarter', 'prev_year', 'custom',
];

function maxOf(rows: BarRow[]): number {
  return Math.max(1, ...rows.map(r => r.total));
}

@Component({
  selector: 'wt-crm-prospects-dashboard',
  standalone: true,
  imports: [CommonModule, FormsModule, TranslocoDirective, TranslocoPipe],
  providers: [provideTranslocoScope('prospects')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
<ng-container *transloco="let t; prefix: 'prospects'">
<div style="display:flex;flex-direction:column;height:100%;overflow:hidden">

<!-- TOPBAR -->
<div style="height:60px;background:var(--surface);border-bottom:1px solid var(--gray-200,color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface)));display:flex;align-items:center;gap:10px;padding:0 24px;flex-shrink:0">
  <span style="font-family:'Sora',sans-serif;font-size:18px;font-weight:700;color:var(--gray-800)">{{ t('dashboard.title') }}</span>
  <span style="font-size:12px;color:var(--gray-400)">{{ t('dashboard.subtitle') }}</span>
</div>

<!-- CONTENT -->
<div class="page-body" style="flex:1;overflow-y:auto;padding:20px 24px 24px;min-width:0">
<div class="pd-content">

  <!-- ══════════════════════════════════════════════════════
       #1 Leady per handlowiec / przedział score
  ══════════════════════════════════════════════════════ -->
  <div class="pd-panel">
    <div class="pd-panel-head">
      <h2>{{ t('dashboard.leadsBySalesperson') }}</h2>
      <div class="pd-filters">
        <select class="pd-sel" [(ngModel)]="period1" (ngModelChange)="onPeriod1Change()">
          <option *ngFor="let p of periods" [value]="p">{{ t('periods.' + p) }}</option>
        </select>
        <ng-container *ngIf="period1 === 'custom'">
          <input type="date" class="pd-sel" [(ngModel)]="customFrom1" (ngModelChange)="loadChart1()">
          <span style="font-size:12px;color:var(--gray-400,var(--gray-400));flex-shrink:0">–</span>
          <input type="date" class="pd-sel" [(ngModel)]="customTo1" (ngModelChange)="loadChart1()">
        </ng-container>
        <select class="pd-sel" [(ngModel)]="filter1Stage" (ngModelChange)="loadChart1()">
          <option value="">{{ t('dashboard.allStages') }}</option>
          @for (s of stages.selectable(); track s.key) {
            <option [value]="s.key">{{ stageLabel(s.key) }}</option>
          }
        </select>
      </div>
    </div>

    <div *ngIf="loading1" class="pd-loading">{{ t('dashboard.loading') }}</div>
    <div *ngIf="!loading1 && chart1Rows.length === 0" class="pd-empty">{{ t('dashboard.noDataForPeriod') }}</div>

    <div *ngIf="!loading1 && chart1Rows.length > 0" class="pd-chart-wrap">
      <!-- Słupki per handlowiec -->
      <div class="pd-bars">
        <div class="pd-bar-row" *ngFor="let row of chart1Rows">
          <span class="pd-bar-label" [title]="row.label">{{ row.label }}</span>
          <div class="pd-bar-track">
            <div class="pd-bar-stacked" role="img" [attr.aria-label]="row.label + ': ' + row.total" [style.width.%]="(row.total / chart1Max) * 100">
              <div
                *ngFor="let seg of row.segments"
                class="pd-seg"
                [style.flex]="seg.value"
                [style.background]="seg.color"
                [title]="seg.label + ': ' + seg.value">
              </div>
            </div>
            <span class="pd-bar-val">{{ row.total }}</span>
          </div>
        </div>
      </div>

      <!-- Legenda score -->
      <div class="pd-legend">
        <div *ngFor="let s of chart1ScoreRanges" class="pd-leg-item">
          <span class="pd-leg-dot" [style.background]="scoreColor(s)"></span>
          <span>{{ scoreRangeLabel(s) }}</span>
        </div>
      </div>
    </div>
  </div>

  <!-- ══════════════════════════════════════════════════════
       #2 Prospekty wg punktów i statusu
  ══════════════════════════════════════════════════════ -->
  <div class="pd-panel">
    <div class="pd-panel-head">
      <h2>{{ t('dashboard.prospectsInDatabase') }}</h2>
      <div class="pd-filters">
        <select class="pd-sel" [(ngModel)]="filter2Status" (ngModelChange)="loadChart2()">
          <option value="">{{ t('dashboard.allStatuses') }}</option>
          <option value="prospect">{{ t('prospectStatus.prospect') }}</option>
          <option value="lead">{{ t('prospectStatus.lead') }}</option>
          <option value="hold">{{ t('prospectStatus.hold') }}</option>
          <option value="archive">{{ t('prospectStatus.archive') }}</option>
        </select>
        <label class="pd-chk">
          <input type="checkbox" [(ngModel)]="show2NullScore" (ngModelChange)="buildChart2(); cdr.markForCheck()">
          <span>{{ t('dashboard.showNullScore') }}</span>
        </label>
        <label class="pd-chk">
          <input type="checkbox" [(ngModel)]="show2BelowThreshold" (ngModelChange)="buildChart2(); cdr.markForCheck()">
          <span>{{ belowThresholdLabel }}</span>
        </label>
        <!-- Multi-select bazy -->
        <div class="pd-ms-wrap">
          <div *ngIf="filter2DbDropdownOpen" class="pd-ms-overlay" (click)="filter2DbDropdownOpen = false"></div>
          <button type="button" class="pd-ms-trigger" (click)="filter2DbDropdownOpen = !filter2DbDropdownOpen">
            <span>{{ dbFilterLabel }}</span>
            <svg class="ic" viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>
          </button>
          <div *ngIf="filter2DbDropdownOpen" class="pd-ms-dropdown" (click)="$event.stopPropagation()">
            <input
              type="text"
              class="pd-ms-search"
              [(ngModel)]="filter2DbSearch"
              [placeholder]="t('dashboard.searchDatabase')"
              (click)="$event.stopPropagation()">
            <div class="pd-ms-actions">
              <button type="button" (click)="selectAllDbs()">{{ t('dashboard.selectAll') }}</button>
              <button type="button" (click)="clearDbs()">{{ t('dashboard.clear') }}</button>
            </div>
            <div class="pd-ms-list">
              <label *ngFor="let db of filteredDbOptions" class="pd-ms-item">
                <input type="checkbox"
                  [checked]="isDbSelected(db)"
                  (change)="toggleDb(db)">
                <span>{{ db }}</span>
              </label>
              <div *ngIf="filteredDbOptions.length === 0" class="pd-ms-empty">{{ t('dashboard.noResults') }}</div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div *ngIf="loading2" class="pd-loading">{{ t('dashboard.loading') }}</div>
    <div *ngIf="!loading2 && chart2Bars.length === 0" class="pd-empty">{{ t('dashboard.noData') }}</div>

    <div *ngIf="!loading2 && chart2Bars.length > 0" class="pd-bars">
      <div class="pd-bar-row" *ngFor="let row of chart2Bars">
        <span class="pd-bar-label" [title]="statusLabel(row.label)">{{ statusLabel(row.label) }}</span>
        <div class="pd-bar-track">
          <div class="pd-bar-stacked" role="img" [attr.aria-label]="statusLabel(row.label) + ': ' + row.total" [style.width.%]="(row.total / chart2Max) * 100">
            <div
              *ngFor="let seg of row.segments"
              class="pd-seg"
              [style.flex]="seg.value"
              [style.background]="seg.color"
              [title]="seg.label + ': ' + seg.value">
            </div>
          </div>
          <span class="pd-bar-val">{{ row.total }}</span>
        </div>
      </div>
      <div class="pd-legend">
        <div *ngFor="let s of chart2ScoreRanges" class="pd-leg-item">
          <span class="pd-leg-dot" [style.background]="scoreColor(s)"></span>
          <span>{{ scoreRangeLabel(s) }}</span>
        </div>
      </div>
    </div>
  </div>

  <!-- ══════════════════════════════════════════════════════
       #3 Leady wg tagu AI
  ══════════════════════════════════════════════════════ -->
  <div class="pd-panel pd-panel-sm">
    <div class="pd-panel-head">
      <h2>{{ t('dashboard.leadsByAiTag') }}</h2>
      <div class="pd-filters">
        <select class="pd-sel" [(ngModel)]="filter3Stage" (ngModelChange)="loadChart3()">
          <option value="">{{ t('dashboard.allStages') }}</option>
          @for (s of stages.selectable(); track s.key) {
            <option [value]="s.key">{{ stageLabel(s.key) }}</option>
          }
          <option value="onboarding">{{ stageLabel('onboarding') }}</option>
          <option value="onboarded">{{ stageLabel('onboarded') }}</option>
        </select>
      </div>
    </div>

    <div *ngIf="loading3" class="pd-loading">{{ t('dashboard.loading') }}</div>
    <div *ngIf="!loading3 && chart3Rows.length === 0" class="pd-empty">{{ t('dashboard.noData') }}</div>

    <div *ngIf="!loading3 && chart3Rows.length > 0">
      <div class="pd-bars">
        <div class="pd-bar-row" *ngFor="let row of chart3Rows">
          <span class="pd-bar-label pd-bar-label-tag" [style.color]="aiTagColor(row.label)" [title]="aiTagLabel(row.label)">{{ aiTagLabel(row.label) }}</span>
          <div class="pd-bar-track">
            <div class="pd-bar-stacked" role="img" [attr.aria-label]="aiTagLabel(row.label) + ': ' + row.total" [style.width.%]="(row.total / chart3Max) * 100">
              <div
                *ngFor="let seg of row.segments"
                class="pd-seg"
                [style.flex]="seg.value"
                [style.background]="seg.color"
                [title]="seg.label + ': ' + seg.value">
              </div>
            </div>
            <span class="pd-bar-val">{{ row.total }}</span>
          </div>
        </div>
      </div>
      <div *ngIf="chart3StageList.length > 1 && !filter3Stage" class="pd-legend">
        <div *ngFor="let s of chart3StageList" class="pd-leg-item">
          <span class="pd-leg-dot" [style.background]="stageColor(s)"></span>
          <span>{{ stageLabel(s) }}</span>
        </div>
      </div>
    </div>
  </div>

  <!-- ══════════════════════════════════════════════════════
       #4 Wzbogacone prospekty per baza
  ══════════════════════════════════════════════════════ -->
  <div class="pd-panel">
    <div class="pd-panel-head">
      <h2>{{ t('dashboard.enrichedByDatabase') }}</h2>
      <div class="pd-filters">
        <label class="pd-chk">
          <input type="checkbox" [(ngModel)]="show4BelowThreshold" (ngModelChange)="cdr.markForCheck()">
          <span>{{ belowThresholdLabel }}</span>
        </label>
        <div class="pd-search-wrap">
          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" width="13" height="13" class="pd-search-icon"><circle cx="8.5" cy="8.5" r="5.5"/><path d="M13.5 13.5l3 3"/></svg>
          <input
            type="text"
            class="pd-search-input"
            [(ngModel)]="filter4DbSearch"
            [placeholder]="t('dashboard.searchDatabase')"
            (ngModelChange)="cdr.markForCheck()">
          <button *ngIf="filter4DbSearch" type="button" class="pd-search-clear" (click)="filter4DbSearch=''" [attr.aria-label]="'actions.remove' | transloco">✕</button>
        </div>
      </div>
    </div>

    <div *ngIf="loading4" class="pd-loading">{{ t('dashboard.loading') }}</div>
    <div *ngIf="!loading4 && chart4Bars.length === 0" class="pd-empty">{{ t('dashboard.noData') }}</div>
    <div *ngIf="!loading4 && chart4Bars.length > 0 && displayedChart4Bars.length === 0" class="pd-empty">{{ t('dashboard.noDatabasesMatching', { query: filter4DbSearch }) }}</div>

    <div *ngIf="!loading4 && displayedChart4Bars.length > 0" class="pd-bars">
      <div class="pd-bar-row" *ngFor="let row of displayedChart4Bars">
        <span class="pd-bar-label" [title]="row.label">{{ row.label }}</span>
        <div class="pd-bar-track">
          <div class="pd-bar-stacked" role="img" [attr.aria-label]="row.label + ': ' + row.total" [style.width.%]="(row.total / chart4MaxFiltered) * 100">
            <div
              *ngFor="let seg of row.segments"
              class="pd-seg"
              [style.flex]="seg.value"
              [style.background]="seg.color"
              [title]="seg.label + ': ' + seg.value">
            </div>
          </div>
          <span class="pd-bar-val">{{ row.total }}</span>
        </div>
      </div>
      <div class="pd-legend">
        <div *ngFor="let s of displayedChart4ScoreRanges" class="pd-leg-item">
          <span class="pd-leg-dot" [style.background]="scoreColor(s)"></span>
          <span>{{ scoreRangeLabel(s) }}</span>
        </div>
      </div>
    </div>
  </div>

  <!-- ══════════════════════════════════════════════════════
       #5 Połączenia per handlowiec
  ══════════════════════════════════════════════════════ -->
  <div class="pd-panel">
    <div class="pd-panel-head">
      <h2>{{ t('dashboard.callsBySalesperson') }}</h2>
      <div class="pd-filters">
        <select class="pd-sel" [(ngModel)]="period5" (ngModelChange)="onPeriod5Change()">
          <option *ngFor="let p of periods" [value]="p">{{ t('periods.' + p) }}</option>
        </select>
        <ng-container *ngIf="period5 === 'custom'">
          <input type="date" class="pd-sel" [(ngModel)]="customFrom5" (ngModelChange)="loadChart5()">
          <span style="font-size:12px;color:var(--gray-400,var(--gray-400));flex-shrink:0">–</span>
          <input type="date" class="pd-sel" [(ngModel)]="customTo5" (ngModelChange)="loadChart5()">
        </ng-container>
        <select class="pd-sel" [(ngModel)]="filter5Direction" (ngModelChange)="loadChart5()">
          <option value="">{{ t('dashboard.bothDirections') }}</option>
          <option value="inbound">{{ t('callDirection.inbound') }}</option>
          <option value="outbound">{{ t('callDirection.outbound') }}</option>
        </select>
        <select class="pd-sel" [(ngModel)]="filter5Status" (ngModelChange)="loadChart5()">
          <option value="">{{ t('dashboard.allStatuses') }}</option>
          <option value="answered">{{ t('callStatus.answered') }}</option>
          <option value="missed">{{ t('callStatusShort.missed') }}</option>
          <option value="not_answered">{{ t('callStatusShort.not_answered') }}</option>
          <option value="rejected">{{ t('callStatus.rejected') }}</option>
          <option value="error">{{ t('callStatusShort.error') }}</option>
        </select>
        <label class="pd-chk">
          <input type="checkbox" [(ngModel)]="filterMinDuration" (ngModelChange)="loadChart5()">
          <span>≥ {{ minCallDurationSec }} s</span>
        </label>
      </div>
    </div>

    <div *ngIf="loading5" class="pd-loading">{{ t('dashboard.loading') }}</div>
    <div *ngIf="!loading5 && chart5Rows.length === 0" class="pd-empty">{{ t('dashboard.noDataForPeriodAndFilters') }}</div>

    <div *ngIf="!loading5 && chart5Rows.length > 0" class="pd-bars">
      <div class="pd-bar-row" *ngFor="let row of chart5Rows">
        <span class="pd-bar-label" [title]="row.label">{{ row.label }}</span>
        <div class="pd-bar-track">
          <div class="pd-bar-stacked" role="img" [attr.aria-label]="row.label + ': ' + row.total" [style.width.%]="(row.total / chart5Max) * 100">
            <div
              *ngFor="let seg of row.segments"
              class="pd-seg"
              [style.flex]="seg.value"
              [style.background]="seg.color"
              [title]="seg.label + ': ' + seg.value">
            </div>
          </div>
          <span class="pd-bar-val">{{ row.total }}</span>
        </div>
      </div>

      <div class="pd-legend">
        <div *ngFor="let s of chart5StatusList" class="pd-leg-item">
          <span class="pd-leg-dot" [style.background]="callStatusColor(s)"></span>
          <span>{{ callStatusLabel(s) }}</span>
        </div>
      </div>
    </div>
  </div>

</div>
</div>
</div>
</ng-container>
  `,
  styles: [`
    :host { display: flex; flex-direction: column; flex: 1; min-height: 0; }

    .pd-content { max-width: 1100px; }

    /* ── Panel ─────────────────────────────────────────────────── */
    .pd-panel {
      box-sizing: border-box; width: 100%;
      background: var(--surface);
      border-radius: 12px; box-shadow: var(--shadow-sm);
      padding: 20px;
      margin-bottom: 20px;
    }
    .pd-panel-sm { max-width: 600px; }

    /* ── Panel head ────────────────────────────────────────────── */
    .pd-panel-head {
      display: flex; align-items: center; gap: 8px 12px;
      flex-wrap: wrap; margin-bottom: 16px; min-width: 0;
    }
    .pd-panel-head h2 {
      font-size: 14px; font-weight: 600;
      color: var(--gray-800, var(--gray-800));
      flex: 1; min-width: 120px; margin: 0; line-height: 1.5;
    }
    .pd-filters { display: flex; align-items: center; gap: 8px 12px; flex-wrap: wrap; flex-shrink: 0; }
    @media (max-width: 1279px) { .pd-filters { flex-shrink: 1; min-width: 0; } }
    @media (max-width: 767px) {
      .pd-filters { flex: 1 1 100%; }
      /* every field in the bar on its own full row, checkboxes stay their own size */
      .pd-filters > select.pd-sel, .pd-filters > .pd-ms-wrap, .pd-filters > .pd-search-wrap, .pd-filters > input:not([type=checkbox]) { flex: 1 1 100%; max-width: 100%; min-width: 0; }
      .pd-filters > .pd-ms-wrap .pd-ms-trigger, .pd-filters > .pd-search-wrap .pd-search-input { width: 100%; max-width: 100%; }
    }

    /* ── Selects / inputs ──────────────────────────────────────── */
    .pd-sel { height: 36px; box-sizing: border-box; }
    select.pd-sel { max-width: 180px; }

    /* ── Multi-select dropdown ─────────────────────────────────── */
    .pd-ms-wrap { position: relative; }
    .pd-ms-overlay { position: fixed; inset: 0; z-index: 10; }
    .pd-ms-trigger {
      display: flex; align-items: center; gap: 8px; box-sizing: border-box;
      height: 36px; font-size: 12px; font-weight: 500; font-family: inherit; padding: 0 14px; border-radius: 12px;
      border: 1px solid var(--gray-200, color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface))); box-shadow: 0 1px 2px rgba(0,0,0,.05);
      background: var(--surface); cursor: pointer;
      color: var(--gray-800, var(--gray-800)); max-width: 200px;
    }
    .pd-ms-trigger span {
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; text-align: left;
    }
    .pd-ms-trigger:hover { border-color: var(--orange, var(--orange-strong)); }
    .pd-ms-trigger svg { flex-shrink: 0; color: var(--gray-500, var(--gray-500)); }
    /* Otwiera się w LEWĄ stronę — nie wychodzi poza prawą krawędź */
    .pd-ms-dropdown {
      position: absolute; top: calc(100% + 4px); right: 0; z-index: 20;
      background: var(--surface);
      width: 240px; padding: 8px 0;
    }
    .pd-ms-search {
      display: block; box-sizing: border-box;
      width: calc(100% - 16px); margin: 0 8px 6px;
      height: 32px; font-size: 12px; padding: 0 12px; border-radius: 10px;
      border: 1px solid var(--gray-200, color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface)));
      background: var(--surface); color: var(--gray-700, var(--gray-700)); outline: none;
    }
    .pd-ms-search:focus { border-color: var(--orange, var(--orange-strong)); }
    .pd-ms-actions {
      display: flex; gap: 4px; padding: 0 8px 6px;
      border-bottom: 1px solid var(--gray-100, var(--gray-100));
    }
    .pd-ms-actions button {
      font-size: 12px; padding: 4px 8px; border-radius: 8px; cursor: pointer; font-family: inherit;
      border: 1px solid var(--gray-200, color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface)));
      background: transparent; color: var(--gray-500, var(--gray-500));
    }
    .pd-ms-actions button:hover { background: var(--gray-100, var(--gray-100)); }
    .pd-ms-list { min-height: 0; max-height: 242px; overflow-y: auto; padding: 4px 0; }
    .pd-ms-item {
      display: flex; align-items: center; gap: 8px;
      padding: 8px 12px; cursor: pointer; font-size: 12px;
      color: var(--gray-700, var(--gray-700));
    }
    .pd-ms-item:hover { background: var(--gray-50, var(--gray-50)); }
    .pd-ms-item input[type="checkbox"] { flex-shrink: 0; }
    .pd-ms-item span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .pd-ms-empty { font-size: 12px; color: var(--gray-400, var(--gray-400)); padding: 8px 12px; }

    /* ── Stany ─────────────────────────────────────────────────── */
    .pd-loading { color: var(--gray-400, var(--gray-400)); font-size: 14px; padding: 16px 0; }
    .pd-empty   { color: var(--gray-400, var(--gray-400)); font-size: 14px; padding: 16px 0; }

    /* ── Period tabs ───────────────────────────────────────────── */
    .pd-period-tabs { display: flex; gap: 4px; flex-wrap: wrap; margin-bottom: 14px; }
    .pd-ptab {
      font-size: 12px; padding: 4px 12px; border-radius: 999px;
      border: 1px solid var(--gray-200, color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface)));
      background: var(--surface); cursor: pointer; box-shadow: var(--shadow-sm);
      color: var(--gray-600, var(--gray-600)); white-space: nowrap; font-family: inherit; font-weight: 500;
    }
    .pd-ptab.active {
      background: color-mix(in srgb, var(--orange-strong) 18%, transparent); color: var(--orange-dark, oklch(from #2f8f4d max(l, var(--text-min-l)) c h)); border-color: color-mix(in srgb, var(--orange-strong) 45%, transparent);
    }

    /* ── Słupki ────────────────────────────────────────────────── */
    .pd-chart-wrap { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
    .pd-bars { display: flex; flex-direction: column; gap: 8px; min-width: 0; }

    .pd-bar-row { display: flex; align-items: center; gap: 8px; min-width: 0; }
    .pd-bar-label {
      width: 130px; min-width: 70px; max-width: 130px;
      font-size: 12px; color: var(--gray-700, var(--gray-700)); text-align: right;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex-shrink: 0;
    }
    .pd-bar-track {
      flex: 1; display: flex; align-items: center; gap: 6px; min-width: 0;
    }
    .pd-bar-stacked {
      display: flex; height: 18px; border-radius: 4px; overflow: hidden;
      min-width: 4px; transition: width .3s; flex-shrink: 0;
      max-width: calc(100% - 44px);
    }
    .pd-seg { transition: flex .3s; min-width: 2px; }
    .pd-bar-single { height: 18px; border-radius: 4px; min-width: 4px; transition: width .3s; }
    .pd-bar-val {
      font-size: 12px; font-weight: 600; color: var(--gray-600, var(--gray-600));
      min-width: 26px; flex-shrink: 0;
    }

    /* ── Legenda ───────────────────────────────────────────────── */
    .pd-legend { display: flex; gap: 10px; flex-wrap: wrap; margin-top: 12px; }
    .pd-leg-item { display: flex; align-items: center; gap: 4px; font-size: 12px; color: var(--gray-600, var(--gray-600)); }
    .pd-leg-dot  { width: 10px; height: 10px; border-radius: 2px; flex-shrink: 0; }

    /* ── Checkbox filter ──────────────────────────────────────────── */
    .pd-chk {
      display: flex; align-items: center; gap: 4px; cursor: pointer;
      font-size: 12px; color: var(--gray-800, var(--gray-800)); white-space: nowrap;
      user-select: none;
    }
    .pd-chk input[type="checkbox"] { margin: 0; cursor: pointer; }

    /* AI tag label — kolorowy tekst */
    .pd-bar-label-tag { font-weight: 600; }

    /* ── Search input (chart #4) ──────────────────────────────────── */
    .pd-search-wrap {
      position: relative; display: flex; align-items: center;
    }
    .pd-search-icon {
      position: absolute; left: 12px; color: var(--gray-400, var(--gray-400)); pointer-events: none; flex-shrink: 0;
    }
    .pd-search-input {
      box-sizing: border-box; height: 36px; font-size: 12px; font-family: inherit;
      padding: 0 32px 0 34px; border-radius: 12px;
      border: 1px solid var(--gray-200, color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface))); box-shadow: var(--shadow-field);
      background: var(--surface); color: var(--gray-800, var(--gray-800));
      width: 220px; outline: none;
    }
    .pd-search-input:focus { border-color: var(--orange, var(--orange-strong)); box-shadow: var(--shadow-field), 0 0 2px 4px color-mix(in srgb, var(--orange-strong) 20%, transparent); }
    .pd-search-clear {
      position: absolute; right: 12px; background: none; border: none; display: inline-flex;
      font-size: 12px; color: var(--gray-400, var(--gray-400)); cursor: pointer; line-height: 1; padding: 0;
    }
    .pd-search-clear:hover { color: var(--gray-600, var(--gray-600)); }

  `],
})
export class CrmProspectsDashboardComponent implements OnInit {
  private api = inject(CrmApiService);
  private transloco = inject(TranslocoService);
  readonly stages = inject(LeadStagesService);
  readonly cdr = inject(ChangeDetectorRef);
  private settingsSvc = inject(AppSettingsService);

  // Dynamiczna mapa kolorów score: budowana na podstawie rzeczywistych zakresów z API
  private knownScoreRanges = new Set<string>();
  private scoreColorMap    = new Map<string, string>([['brak', '#9ca3af']]);

  private addScoreRanges(ranges: string[]): void {
    const before = this.knownScoreRanges.size;
    ranges.forEach(r => this.knownScoreRanges.add(r));
    if (this.knownScoreRanges.size !== before) {
      this.scoreColorMap = buildScoreColorMap([...this.knownScoreRanges]);
    }
  }

  // Filtry
  period1: Period = 'this_week';
  customFrom1 = '';
  customTo1   = '';
  filter1Stage         = '';
  period5: Period = 'this_week';
  customFrom5 = '';
  customTo5   = '';
  filter2Status        = '';
  filter2Dbs:  string[] = [];
  filter2DbSearch      = '';
  filter2DbDropdownOpen = false;
  filter3Stage         = '';
  filter4DbSearch      = '';
  show2BelowThreshold  = false;
  show2NullScore       = false;
  show4BelowThreshold  = false;
  filter5Direction     = '';
  filter5Status        = '';
  filterMinDuration    = true;
  minCallDurationSec   = 35;

  // Stany ładowania
  loading1 = true; loading2 = true; loading3 = true; loading4 = true; loading5 = true;

  // Dane surowe
  private raw1: ProspectDashLeadRow[]   = [];
  private raw2: ProspectDashScoreRow[]  = [];
  private raw5: ProspectDashCallRow[]   = [];

  // Tablice wykresu
  chart1Rows:        BarRow[] = [];
  chart1ScoreRanges: string[] = [];
  chart1Max = 1;

  chart2Bars:        BarRow[] = [];
  chart2ScoreRanges: string[] = [];
  chart2Databases:   string[] = [];
  chart2Max = 1;

  chart3Rows:       BarRow[] = [];
  chart3StageList:  string[] = [];
  chart3Max = 1;

  chart4Bars:        BarRow[] = [];
  chart4ScoreRanges: string[] = [];
  chart4Max = 1;

  chart5Rows:       BarRow[] = [];
  chart5StatusList: string[] = [];
  chart5Max = 1;

  readonly periods = PERIODS;

  ngOnInit(): void {
    this.loadChart1();
    this.loadChart2();
    this.loadChart3();
    this.loadChart4();
    this.minCallDurationSec = (this.settingsSvc.get('min_call_duration_sec') as number) || 35;
    this.loadChart5();
  }

  // ── #1 ──────────────────────────────────────────────────────────

  onPeriod1Change(): void {
    if (this.period1 !== 'custom') this.loadChart1();
  }

  loadChart1(): void {
    if (this.period1 === 'custom' && (!this.customFrom1 || !this.customTo1)) return;
    this.loading1 = true;
    this.api.getProspectDashLeadsBySalesperson({
      period:   this.period1,
      fromDate: this.customFrom1 || undefined,
      toDate:   this.customTo1   || undefined,
      stage:    this.filter1Stage || undefined,
    }).subscribe({
      next: rows => {
        this.raw1 = rows.map(r => ({ ...r, count: Number(r.count) }));
        const ranges = [...new Set(rows.map(r => r.score_range))];
        this.addScoreRanges(ranges);
        this.chart1ScoreRanges = ranges.sort((a, b) => scoreSortKey(a) - scoreSortKey(b));
        this.buildChart1Rows();
        this.loading1 = false;
        this.cdr.markForCheck();
      },
      error: () => { this.loading1 = false; this.cdr.markForCheck(); },
    });
  }

  private buildChart1Rows(): void {
    const byUser = new Map<string, { display_name: string; byScore: Map<string, number> }>();
    for (const r of this.raw1) {
      if (!byUser.has(r.user_id)) byUser.set(r.user_id, { display_name: r.display_name, byScore: new Map() });
      byUser.get(r.user_id)!.byScore.set(r.score_range, (byUser.get(r.user_id)!.byScore.get(r.score_range) ?? 0) + r.count);
    }
    const rows: BarRow[] = [];
    for (const [, u] of byUser) {
      const total = [...u.byScore.values()].reduce((a, b) => a + b, 0);
      rows.push({
        label: u.display_name,
        total,
        segments: this.chart1ScoreRanges
          .filter(s => u.byScore.has(s))
          .map(s => ({ label: s, value: u.byScore.get(s) ?? 0, pct: 0, color: this.scoreColor(s) })),
      });
    }
    this.chart1Rows = rows.sort((a, b) => b.total - a.total);
    this.chart1Max  = maxOf(this.chart1Rows);
  }

  // ── #2 ──────────────────────────────────────────────────────────

  loadChart2(): void {
    this.loading2 = true;
    this.api.getProspectDashProspectsByScore({ status: this.filter2Status }).subscribe({
      next: res => {
        if (res.databases.length) this.chart2Databases = res.databases;
        this.raw2 = res.data.map(r => ({ ...r, count: Number(r.count) }));
        this.buildChart2();
        this.loading2 = false;
        this.cdr.markForCheck();
      },
      error: () => { this.loading2 = false; this.cdr.markForCheck(); },
    });
  }

  buildChart2(): void {
    const data = (this.filter2Dbs.length
      ? this.raw2.filter(r => this.filter2Dbs.includes(r.source_database))
      : this.raw2)
      .filter(r => this.show2BelowThreshold || !r.score_range.startsWith('<'))
      .filter(r => this.show2NullScore || r.score_range !== SCORE_RANGE_NONE);
    const scoreRanges = [...new Set(data.map(r => r.score_range))]
      .sort((a, b) => scoreSortKey(a) - scoreSortKey(b));
    this.addScoreRanges(scoreRanges);
    this.chart2ScoreRanges = scoreRanges;
    const byStatus = new Map<string, Map<string, number>>();
    for (const r of data) {
      if (!byStatus.has(r.status)) byStatus.set(r.status, new Map());
      byStatus.get(r.status)!.set(r.score_range, (byStatus.get(r.status)!.get(r.score_range) ?? 0) + r.count);
    }
    this.chart2Bars = [...byStatus.entries()].map(([st, scoreMap]) => {
      const total = [...scoreMap.values()].reduce((a, b) => a + b, 0);
      return {
        label: st, total,
        segments: scoreRanges.filter(s => scoreMap.has(s)).map(s => ({
          label: s, value: scoreMap.get(s) ?? 0, pct: 0, color: this.scoreColor(s),
        })),
      };
    });
    this.chart2Max = maxOf(this.chart2Bars);
  }

  get dbFilterLabel(): string {
    if (this.filter2Dbs.length === 0) return this.transloco.translate('prospects.dashboard.allDatabases');
    if (this.filter2Dbs.length === 1) return this.filter2Dbs[0];
    return this.transloco.translate('prospects.dashboard.databasesSelected', { count: this.filter2Dbs.length });
  }

  get filteredDbOptions(): string[] {
    const q = this.filter2DbSearch.trim().toLowerCase();
    if (!q) return this.chart2Databases;
    return this.chart2Databases.filter(db => db.toLowerCase().includes(q));
  }

  isDbSelected(db: string): boolean { return this.filter2Dbs.includes(db); }

  toggleDb(db: string): void {
    const idx = this.filter2Dbs.indexOf(db);
    if (idx === -1) this.filter2Dbs = [...this.filter2Dbs, db];
    else            this.filter2Dbs = this.filter2Dbs.filter(d => d !== db);
    this.buildChart2();
    this.cdr.markForCheck();
  }

  selectAllDbs(): void {
    this.filter2Dbs = [...this.chart2Databases];
    this.buildChart2();
    this.cdr.markForCheck();
  }

  clearDbs(): void {
    this.filter2Dbs = [];
    this.buildChart2();
    this.cdr.markForCheck();
  }

  statusLabel(s: string): string {
    const key = `prospects.prospectStatus.${s}`;
    const label = this.transloco.translate(key);
    return label === key ? s : label;
  }

  // ── #3 ──────────────────────────────────────────────────────────

  loadChart3(): void {
    this.loading3 = true;
    this.api.getProspectDashLeadsByAiTag(this.filter3Stage || undefined).subscribe({
      next: rows => {
        this.chart3StageList = [...new Set(rows.map(r => r.stage))];
        const byTag = new Map<string, Map<string, number>>();
        for (const r of rows) {
          if (!byTag.has(r.tag)) byTag.set(r.tag, new Map());
          byTag.get(r.tag)!.set(r.stage, (byTag.get(r.tag)!.get(r.stage) ?? 0) + r.count);
        }
        const aiTags = [...byTag.keys()]
          .filter(t => t !== AI_TAG_NONE)
          .sort((a, b) => aiPct(b) - aiPct(a));
        const tagOrder = byTag.has(AI_TAG_NONE) ? [...aiTags, AI_TAG_NONE] : aiTags;

        this.chart3Rows = tagOrder.map(tag => {
            const stageMap = byTag.get(tag)!;
            const total = [...stageMap.values()].reduce((a, b) => a + b, 0);
            return {
              label: tag, total,
              segments: this.chart3StageList
                .filter(s => stageMap.has(s))
                .map(s => ({
                  label: this.stageLabel(s),
                  value: stageMap.get(s) ?? 0,
                  pct: 0,
                  color: this.stageColor(s),
                })),
            };
          });
        this.chart3Max = Math.max(1, ...this.chart3Rows.map(r => r.total));
        this.loading3 = false;
        this.cdr.markForCheck();
      },
      error: () => { this.loading3 = false; this.cdr.markForCheck(); },
    });
  }

  aiTagLabel(tag: string): string {
    return tag === AI_TAG_NONE ? this.transloco.translate('prospects.dashboard.noAiTag') : tag;
  }

  scoreRangeLabel(range: string): string {
    return range === SCORE_RANGE_NONE
      ? this.transloco.translate('prospects.dashboard.scoreNone')
      : range;
  }

  aiTagColor(tag: string): string {
    if (tag === AI_TAG_NONE) return AI_TAG_COLORS[AI_TAG_NONE];
    const pct = aiPct(tag);
    if (pct >= 70) return '#4ade80';
    if (pct >= 50) return '#60a5fa';
    if (pct >= 30) return '#fdba74';
    if (pct >  0)  return '#fca5a5';
    return '#9ca3af';
  }
  stageColor(s: string): string   { return this.stages.color(s); }
  stageLabel(s: string): string   { return this.stages.label(s); }

  get belowThresholdLabel(): string {
    const s = this.raw2.find(r => r.score_range.startsWith('<'))?.score_range
      ?? this.chart4Bars.flatMap(b => b.segments.map(seg => seg.label)).find(l => l.startsWith('<'));
    return s
      ? this.transloco.translate('prospects.dashboard.showBelowThreshold', { range: s })
      : this.transloco.translate('prospects.dashboard.showBelowThresholdFallback');
  }

  // ── #4 ──────────────────────────────────────────────────────────

  get displayedChart4Bars(): BarRow[] {
    let bars = this.chart4Bars;
    if (!this.show4BelowThreshold) {
      bars = bars.map(row => {
        const segs = row.segments.filter(s => !s.label.startsWith('<'));
        return { ...row, segments: segs, total: segs.reduce((a, s) => a + s.value, 0) };
      }).filter(row => row.total > 0);
    }
    const q = this.filter4DbSearch.trim().toLowerCase();
    if (q) bars = bars.filter(r => r.label.toLowerCase().includes(q));
    return bars;
  }

  get displayedChart4ScoreRanges(): string[] {
    if (this.show4BelowThreshold) return this.chart4ScoreRanges;
    return this.chart4ScoreRanges.filter(s => !s.startsWith('<'));
  }

  get chart4MaxFiltered(): number { return maxOf(this.displayedChart4Bars); }

  loadChart4(): void {
    this.loading4 = true;
    this.api.getProspectDashEnrichedByDatabase().subscribe({
      next: rows => {
        const data  = rows.map(r => ({ ...r, count: Number(r.count) }));
        const scoreRanges = [...new Set(data.map(r => r.score_range))]
          .sort((a, b) => scoreSortKey(a) - scoreSortKey(b));
        this.addScoreRanges(scoreRanges);
        this.chart4ScoreRanges = scoreRanges;
        const byDb = new Map<string, Map<string, number>>();
        for (const r of data) {
          if (!byDb.has(r.source_database)) byDb.set(r.source_database, new Map());
          byDb.get(r.source_database)!.set(r.score_range, (byDb.get(r.source_database)!.get(r.score_range) ?? 0) + r.count);
        }
        this.chart4Bars = [...byDb.entries()].map(([db, scoreMap]) => {
          const total = [...scoreMap.values()].reduce((a, b) => a + b, 0);
          return {
            label: db, total,
            segments: scoreRanges.filter(s => scoreMap.has(s)).map(s => ({
              label: s, value: scoreMap.get(s) ?? 0, pct: 0, color: this.scoreColor(s),
            })),
          };
        });
        this.chart4Max = maxOf(this.chart4Bars);
        this.loading4 = false;
        this.cdr.markForCheck();
      },
      error: () => { this.loading4 = false; this.cdr.markForCheck(); },
    });
  }

  // ── #5 ──────────────────────────────────────────────────────────

  onPeriod5Change(): void {
    if (this.period5 !== 'custom') this.loadChart5();
  }

  loadChart5(): void {
    if (this.period5 === 'custom' && (!this.customFrom5 || !this.customTo5)) return;
    this.loading5 = true;
    this.api.getProspectDashCallsBySalesperson({
      period:         this.period5,
      direction:      this.filter5Direction || undefined,
      status:         this.filter5Status    || undefined,
      fromDate:       this.customFrom5 || undefined,
      toDate:         this.customTo5   || undefined,
      minDurationSec: this.filterMinDuration ? this.minCallDurationSec : undefined,
    }).subscribe({
      next: rows => {
        this.raw5 = rows.map(r => ({ ...r, count: Number(r.count) }));
        this.chart5StatusList = [...new Set(rows.map(r => r.status))];
        this.buildChart5Rows();
        this.loading5 = false;
        this.cdr.markForCheck();
      },
      error: () => { this.loading5 = false; this.cdr.markForCheck(); },
    });
  }

  private buildChart5Rows(): void {
    const byUser = new Map<string, { display_name: string; byStatus: Map<string, number> }>();
    for (const r of this.raw5) {
      if (!byUser.has(r.user_id)) byUser.set(r.user_id, { display_name: r.display_name, byStatus: new Map() });
      const key = `${r.direction}/${r.status}`;
      byUser.get(r.user_id)!.byStatus.set(key, (byUser.get(r.user_id)!.byStatus.get(key) ?? 0) + r.count);
    }
    const rows: BarRow[] = [];
    for (const [, u] of byUser) {
      const total = [...u.byStatus.values()].reduce((a, b) => a + b, 0);
      rows.push({
        label: u.display_name, total,
        segments: [...u.byStatus.entries()].map(([key, val]) => {
          const status = key.split('/')[1];
          return { label: this.callStatusLabel(status), value: val, pct: 0, color: CALL_STATUS_COLORS[status] ?? 'var(--gray-400)' };
        }),
      });
    }
    this.chart5Rows = rows.sort((a, b) => b.total - a.total);
    this.chart5Max  = maxOf(this.chart5Rows);
  }

  callStatusColor(s: string): string { return CALL_STATUS_COLORS[s] ?? '#9ca3af'; }

  callStatusLabel(s: string): string {
    const key = `prospects.callStatus.${s}`;
    const label = this.transloco.translate(key);
    return label === key ? s : label;
  }

  scoreColor(s: string): string { return this.scoreColorMap.get(s) ?? '#e5e7eb'; }
}
