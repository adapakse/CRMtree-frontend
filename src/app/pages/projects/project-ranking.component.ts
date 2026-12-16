import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { TranslocoDirective, TranslocoPipe, TranslocoService, provideTranslocoScope } from '@jsverse/transloco';
import { localizedApiErrorMessage } from '../../core/services/api-error.util';
import {
  ProjectRanking, ProjectRankingRow, ProjectRankingSummary, ProjectsApiService,
} from '../../core/services/projects-api.service';
import { ToastService } from '../../core/services/toast.service';
import { PROJECTS_SHARED_STYLES } from './projects-shared.styles';
import { ProjectsViewSwitchComponent } from './projects-view-switch.component';

type PeriodPreset = 'this-month' | 'previous-month' | 'custom';
type RankingColumn = 'display_name' | 'completed' | 'on_time_percent' | 'overdue' | 'returns' | 'moved' | 'open';

const COLUMNS: { key: RankingColumn; labelKey: string; legendKey?: string; isNumber: boolean }[] = [
  { key: 'display_name', labelKey: 'ranking.person', isNumber: false },
  { key: 'completed', labelKey: 'ranking.completed', legendKey: 'ranking.legendCompleted', isNumber: true },
  { key: 'on_time_percent', labelKey: 'ranking.onTime', legendKey: 'ranking.legendOnTime', isNumber: true },
  { key: 'overdue', labelKey: 'ranking.overdue', legendKey: 'ranking.legendOverdue', isNumber: true },
  { key: 'returns', labelKey: 'ranking.returns', legendKey: 'ranking.legendReturns', isNumber: true },
  { key: 'moved', labelKey: 'ranking.moved', legendKey: 'ranking.legendMoved', isNumber: true },
  { key: 'open', labelKey: 'ranking.open', legendKey: 'ranking.legendOpen', isNumber: true },
];

/** Below this many finished tasks with a deadline a punctuality percentage is shown as uncertain. */
const MINIMUM_SAMPLE = 5;

// The legend also explains what is not a column of the people's table.
const EXTRA_LEGEND = [
  { labelKey: 'ranking.smallSample', legendKey: 'ranking.smallSampleHint' },
  { labelKey: 'ranking.progress', legendKey: 'ranking.legendProgress' },
  { labelKey: 'ranking.previousPeriod', legendKey: 'ranking.legendPrevious' },
];

interface Tile {
  titleKey: string;
  value: number;
  noteKey: string;
  noteParams: Record<string, number>;
  /** Difference to the period before; null where the number is a state of now. */
  delta: number | null;
  /** Whether a rise of this number is good news — decides the colour of the change. */
  isRiseGood: boolean;
}

const isoDay = (date: Date): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

/** First and last day of the month `offset` months away from the current one. */
function monthRange(offset: number): { from: string; to: string } {
  const today = new Date();
  return {
    from: isoDay(new Date(today.getFullYear(), today.getMonth() + offset, 1)),
    to: isoDay(new Date(today.getFullYear(), today.getMonth() + offset + 1, 0)),
  };
}

/**
 * The team ranking of the Projects module with the picture of the period
 * around it: what was finished on time and late, moved due dates, what is
 * overdue and open now, the weekly trend, the projects and the latest moved
 * due dates. Every number and its rule comes from the server; the few rows
 * of the ranking are sorted here by the column the user picks.
 */
@Component({
  selector: 'wt-project-ranking',
  standalone: true,
  imports: [FormsModule, DatePipe, RouterLink, TranslocoDirective, TranslocoPipe, ProjectsViewSwitchComponent],
  providers: [provideTranslocoScope('projects')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ng-container *transloco="let t; prefix: 'projects'">
      <div id="topbar">
        <span class="page-title">{{ t('list.title') }}</span>
        <wt-projects-view-switch active="ranking" [showsPortfolio]="hasCrossProjectView()" />
      </div>

      <div id="content">
        <div class="period">
          <label class="period-lbl" for="ranking-period">{{ t('ranking.period') }}</label>
          <select id="ranking-period" class="sel preset" [ngModel]="preset()" (ngModelChange)="setPreset($event)">
            <option value="this-month">{{ t('ranking.thisMonth') }}</option>
            <option value="previous-month">{{ t('ranking.previousMonth') }}</option>
            <option value="custom">{{ t('ranking.customRange') }}</option>
          </select>
          @if (preset() === 'custom') {
            <span class="date-range">
              <input class="sel" type="date" [attr.aria-label]="t('ranking.from')" [ngModel]="from()" [max]="to()" (ngModelChange)="setPeriod($event, to())">
              <span class="date-range-sep">–</span>
              <input class="sel" type="date" [attr.aria-label]="t('ranking.to')" [ngModel]="to()" [min]="from()" (ngModelChange)="setPeriod(from(), $event)">
            </span>
          }
          <label class="period-lbl" for="ranking-project">{{ t('ranking.project') }}</label>
          <select id="ranking-project" class="sel project" [ngModel]="projectId()" (ngModelChange)="setProject($event)">
            <option [ngValue]="null">{{ t('ranking.allProjects') }}</option>
            @for (project of projects(); track project.id) {
              <option [ngValue]="project.id">{{ project.key }} · {{ project.name }}</option>
            }
          </select>
        </div>

        @if (tiles().length) {
          <div class="tiles">
            @for (tile of tiles(); track tile.titleKey) {
              <div class="tile">
                <div class="tile-title">{{ t(tile.titleKey) }}</div>
                <div class="tile-value">{{ tile.value }}</div>
                <div class="tile-note">{{ t(tile.noteKey, tile.noteParams) }}</div>
                @if (tile.delta !== null) {
                  <div class="tile-delta" [class.good]="isGood(tile)" [class.bad]="isBad(tile)">
                    @if (tile.delta > 0) { {{ t('ranking.deltaMore', { count: tile.delta }) }} }
                    @else if (tile.delta < 0) { {{ t('ranking.deltaFewer', { count: -tile.delta }) }} }
                    @else { {{ t('ranking.deltaSame') }} }
                  </div>
                }
              </div>
            }
          </div>
        }

        <h3 class="section">{{ t('ranking.peopleTitle') }}</h3>
        <div class="card">
          <table class="grid">
            <thead>
              <tr>
                <th class="num">{{ t('ranking.position') }}</th>
                @for (column of columns; track column.key) {
                  <th [class.num]="column.isNumber" [attr.aria-sort]="ariaSort(column.key)">
                    <button type="button" class="sort" (click)="sortBy(column.key)">
                      {{ t(column.labelKey) }}
                      <span class="arrow" aria-hidden="true">{{ sortColumn() === column.key ? (isAscending() ? '▲' : '▼') : '' }}</span>
                    </button>
                  </th>
                }
              </tr>
            </thead>
            <tbody>
              @for (row of sortedRows(); track row.user_id; let index = $index) {
                <tr>
                  <td class="num muted">{{ index + 1 }}</td>
                  <td class="name">{{ row.display_name }}</td>
                  <td class="num">{{ row.completed }}</td>
                  <td class="num">
                    @if (row.on_time_percent !== null) {
                      @if (row.on_time_sample < minimumSample) {
                        <span class="muted" [title]="t('ranking.smallSampleHint')">{{ row.on_time_percent }}% · {{ t('ranking.smallSample') }}</span>
                      } @else { {{ row.on_time_percent }}% }
                    } @else if (row.completed > 0) { <span class="muted">{{ t('ranking.noDeadline') }}</span> } @else { <span class="muted">—</span> }
                  </td>
                  <td class="num" [class.bad]="row.overdue > 0">{{ row.overdue }}</td>
                  <td class="num">{{ row.returns }}</td>
                  <td class="num">{{ row.moved }}</td>
                  <td class="num">{{ row.open }}</td>
                </tr>
              } @empty {
                <tr><td class="empty" [attr.colspan]="columns.length + 1">{{ isLoading() ? ('states.loading' | transloco) : t('ranking.empty') }}</td></tr>
              }
            </tbody>
          </table>
        </div>

        @if (ranking(); as data) {
          @if (data.weeks.length) {
            <h3 class="section">{{ t('ranking.trendTitle') }} <span class="section-hint">{{ t('ranking.trendHint') }}</span></h3>
            <div class="card trend">
              <div class="bars">
                @for (week of data.weeks; track week.week_start) {
                  <div class="week">
                    <div class="week-total">{{ week.on_time + week.late }}</div>
                    <div class="bar" [style.height.px]="barHeight(week.on_time + week.late)">
                      @if (week.late) { <div class="bar-late" [style.flex]="week.late"></div> }
                      @if (week.on_time) { <div class="bar-on-time" [style.flex]="week.on_time"></div> }
                    </div>
                    <div class="week-label">{{ week.week_start | date:'dd.MM' }}–{{ week.week_end | date:'dd.MM' }}</div>
                  </div>
                }
              </div>
              <div class="trend-legend">
                <span><i class="dot on-time"></i>{{ t('ranking.trendOnTime') }}</span>
                <span><i class="dot late"></i>{{ t('ranking.trendLate') }}</span>
              </div>
            </div>
          }

          @if (data.project_rows.length) {
            <h3 class="section">{{ t('ranking.projectsTitle') }}</h3>
            <div class="card">
              <table class="grid">
                <thead>
                  <tr>
                    <th>{{ t('ranking.project') }}</th>
                    <th>{{ t('ranking.pm') }}</th>
                    <th>{{ t('ranking.progress') }}</th>
                    <th class="num">{{ t('ranking.onTime') }}</th>
                    <th class="num">{{ t('ranking.moved') }}</th>
                    <th class="num">{{ t('ranking.overdue') }}</th>
                    <th>{{ t('ranking.delay') }}</th>
                  </tr>
                </thead>
                <tbody>
                  @for (row of data.project_rows; track row.id) {
                    <tr>
                      <td><a class="link" [routerLink]="['/projects', row.id]"><span class="mono">{{ row.key }}</span> {{ row.name }}</a></td>
                      <td>{{ row.pm_names ?? '—' }}</td>
                      <td>
                        <div class="progress">
                          <div class="progress-track"><div class="progress-fill" [style.width.%]="row.progress_percent"></div></div>
                          <span>{{ row.progress_percent }}%</span>
                        </div>
                      </td>
                      <td class="num">@if (row.on_time_percent !== null) { {{ row.on_time_percent }}% } @else { <span class="muted">—</span> }</td>
                      <td class="num">{{ row.moved }}</td>
                      <td class="num" [class.bad]="row.overdue > 0">{{ row.overdue }}</td>
                      <td>@if (row.is_delayed) { <span class="pill-delayed">{{ t('ranking.delayed') }}</span> } @else { <span class="muted">—</span> }</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }

          <h3 class="section">{{ t('ranking.movesTitle') }} <span class="section-hint">{{ t('ranking.movesHint') }}</span></h3>
          <div class="card">
            <table class="grid">
              <thead>
                <tr>
                  <th>{{ t('ranking.task') }}</th>
                  <th>{{ t('ranking.movedBy') }}</th>
                  <th>{{ t('ranking.dueDate') }}</th>
                  <th class="num">{{ t('ranking.movedDays') }}</th>
                  <th>{{ t('ranking.reason') }}</th>
                </tr>
              </thead>
              <tbody>
                @for (move of data.deadline_moves; track move.id) {
                  <tr>
                    <td>
                      <a class="link" [routerLink]="['/projects', move.project_id]" [queryParams]="{ task: move.task_id }">
                        <span class="mono">{{ move.project_key }}-{{ move.task_number }}</span> {{ move.task_name }}
                      </a>
                    </td>
                    <td>{{ move.user_name ?? '—' }}</td>
                    <td class="nowrap">{{ move.previous_end_date | date:'dd.MM.yyyy' }} → {{ move.new_end_date | date:'dd.MM.yyyy' }}</td>
                    <td class="num" [class.bad]="move.days_moved > 0">{{ move.days_moved > 0 ? '+' : '' }}{{ move.days_moved }}</td>
                    <td>@if (move.reason) { {{ move.reason }} } @else { <span class="muted">{{ t('ranking.noReason') }}</span> }</td>
                  </tr>
                } @empty {
                  <tr><td class="empty" colspan="5">{{ t('ranking.noMoves') }}</td></tr>
                }
              </tbody>
            </table>
          </div>
        }

        <h3 class="section">{{ t('ranking.legendTitle') }}</h3>
        <dl class="legend">
          @for (column of columns; track column.key) {
            @if (column.legendKey) {
              <div><dt>{{ t(column.labelKey) }}</dt><dd>{{ t(column.legendKey) }}</dd></div>
            }
          }
          @for (entry of extraLegend; track entry.legendKey) {
            <div><dt>{{ t(entry.labelKey) }}</dt><dd>{{ t(entry.legendKey) }}</dd></div>
          }
        </dl>
      </div>
    </ng-container>
  `,
  styles: [PROJECTS_SHARED_STYLES, `
    /* A white bar under the filters, as on the leads list: on the bare page background their shadow reads too heavy. */
    .period { display:flex; flex-wrap:wrap; align-items:center; gap:8px; margin-bottom:14px; padding:10px 16px; background:var(--surface); border:1px solid var(--gray-200); border-radius:10px; }
    /* The same small controls as the date range of the leads list. */
    .period-lbl, .date-range-sep { font-size:12px; font-weight:500; color:var(--gray-500); }
    /* One size for the lists and the dates of the bar. */
    .period .sel { box-sizing:border-box; height:36px; font-size:12px; font-weight:500; font-family:inherit; }
    .period .sel:focus { border-color:var(--orange); }
    .preset { min-width:160px; }
    .project { min-width:160px; max-width:320px; }
    .date-range { display:inline-flex; align-items:center; gap:4px; }
    .date-range input.sel[type=date] { min-width:0; width:132px; padding:0 10px; }
    .tiles { display:grid; grid-template-columns:repeat(auto-fit, minmax(200px, 1fr)); gap:12px; margin-bottom:8px; }
    .tile { background:var(--surface); border:1px solid var(--gray-200); border-radius:12px; padding:14px 16px; display:flex; flex-direction:column; gap:2px; }
    .tile-title { font-size:12px; font-weight:700; text-transform:uppercase; letter-spacing:.4px; color:var(--gray-500); }
    .tile-value { font-size:28px; font-weight:700; color:var(--gray-900); line-height:36px; }
    .tile-note { font-size:12px; color:var(--gray-600); }
    .tile-delta { font-size:12px; color:var(--gray-600); margin-top:4px; }
    .tile-delta.good { color:#257A40; }
    .tile-delta.bad { color:#B91C1C; }
    .section { font-size:14px; font-weight:700; color:var(--gray-800); margin:24px 0 8px; }
    .section-hint { font-size:12px; font-weight:400; color:var(--gray-500); margin-left:8px; }
    .card { background:var(--surface); border:1px solid var(--gray-200); border-radius:12px; overflow-x:auto; }
    th.num, td.num { text-align:right; }
    .sort { border:none; background:none; padding:0; font:inherit; color:inherit; text-transform:inherit; letter-spacing:inherit; cursor:pointer; }
    .sort:hover { color:var(--gray-800); }
    .arrow { display:inline-block; width:12px; font-size:10px; }
    .name { font-weight:600; }
    .muted { color:var(--gray-500); }
    .nowrap { white-space:nowrap; }
    td.bad { color:#B91C1C; font-weight:600; }
    td.empty { text-align:center; color:var(--gray-500); padding:24px 12px; }
    .link { color:var(--gray-800); text-decoration:none; }
    .link:hover { text-decoration:underline; }
    .mono { font-family:var(--font-mono, monospace); font-size:12px; color:var(--gray-500); margin-right:6px; }
    .trend { padding:16px; }
    .bars { display:flex; align-items:flex-end; gap:24px; height:156px; }
    .week { flex:1; display:flex; flex-direction:column; align-items:center; justify-content:flex-end; gap:4px; height:100%; }
    .week-total { font-size:12px; font-weight:700; color:var(--gray-700); }
    .bar { width:100%; max-width:72px; display:flex; flex-direction:column; border-radius:6px 6px 0 0; overflow:hidden; background:var(--gray-100); min-height:2px; }
    .bar-on-time { background:var(--orange-strong); }
    .bar-late { background:#DC2626; }
    .week-label { font-size:12px; color:var(--gray-500); white-space:nowrap; }
    .trend-legend { display:flex; gap:16px; margin-top:12px; font-size:12px; color:var(--gray-600); }
    .dot { display:inline-block; width:10px; height:10px; border-radius:2px; margin-right:6px; }
    .dot.on-time { background:var(--orange-strong); }
    .dot.late { background:#DC2626; }
    .progress { display:flex; align-items:center; gap:8px; min-width:140px; }
    .progress-track { flex:1; height:6px; border-radius:4px; background:var(--gray-100); overflow:hidden; }
    .progress-fill { height:100%; background:var(--orange-strong); }
    .pill-delayed { display:inline-block; padding:2px 8px; border-radius:10px; font-size:12px; font-weight:600; color:#B91C1C; background:#FEE2E2; border:var(--pill-border); }
    .legend { margin:0; display:flex; flex-direction:column; gap:6px; font-size:12px; color:var(--gray-600); max-width:900px; }
    .legend div { display:flex; gap:8px; }
    .legend dt { font-weight:700; color:var(--gray-700); flex:0 0 220px; }
    .legend dd { margin:0; }
  `],
})
export class ProjectRankingComponent implements OnInit {
  private readonly api = inject(ProjectsApiService);
  private readonly toast = inject(ToastService);
  private readonly transloco = inject(TranslocoService);

  readonly columns = COLUMNS;
  readonly extraLegend = EXTRA_LEGEND;
  readonly minimumSample = MINIMUM_SAMPLE;
  readonly preset = signal<PeriodPreset>('this-month');
  readonly from = signal(monthRange(0).from);
  readonly to = signal(monthRange(0).to);
  readonly projectId = signal<string | null>(null);
  readonly projects = signal<ProjectRanking['projects']>([]);
  readonly ranking = signal<ProjectRanking | null>(null);
  readonly isLoading = signal(true);
  readonly hasCrossProjectView = signal(false);
  readonly sortColumn = signal<RankingColumn>('completed');
  readonly isAscending = signal(false);

  readonly sortedRows = computed(() => {
    const column = this.sortColumn();
    const direction = this.isAscending() ? 1 : -1;
    // The server's order (its ranking) stays the tie-breaker.
    return [...(this.ranking()?.people ?? [])].sort((a: ProjectRankingRow, b: ProjectRankingRow) => {
      if (column === 'display_name') return direction * (a.display_name ?? '').localeCompare(b.display_name ?? '');
      return direction * ((a[column] ?? -1) - (b[column] ?? -1));
    });
  });

  readonly tiles = computed<Tile[]>(() => {
    const summary = this.ranking()?.summary;
    return summary ? this.buildTiles(summary) : [];
  });

  /** The tallest week fills the chart; the others are drawn to the same scale. */
  private readonly busiestWeek = computed(() =>
    Math.max(1, ...(this.ranking()?.weeks ?? []).map(week => week.on_time + week.late)));

  ngOnInit(): void {
    this.api.getConfig().subscribe({
      next: config => this.hasCrossProjectView.set(config.has_cross_project_view === true),
      error: () => undefined,
    });
    this.load();
  }

  /** A month preset sets the dates; "custom" keeps the current ones and shows the two date fields. */
  setPreset(preset: PeriodPreset): void {
    this.preset.set(preset);
    if (preset === 'custom') return;
    const range = monthRange(preset === 'this-month' ? 0 : -1);
    this.setPeriod(range.from, range.to);
  }

  setPeriod(from: string, to: string): void {
    if (!from || !to) return;
    this.from.set(from);
    this.to.set(to);
    this.load();
  }

  setProject(projectId: string | null): void {
    this.projectId.set(projectId);
    this.load();
  }

  sortBy(column: RankingColumn): void {
    if (this.sortColumn() === column) {
      this.isAscending.update(value => !value);
      return;
    }
    this.sortColumn.set(column);
    // Names read best A→Z; numbers are looked at from the highest.
    this.isAscending.set(column === 'display_name');
  }

  ariaSort(column: RankingColumn): 'ascending' | 'descending' | 'none' {
    if (this.sortColumn() !== column) return 'none';
    return this.isAscending() ? 'ascending' : 'descending';
  }

  barHeight(total: number): number {
    return Math.round((total / this.busiestWeek()) * 100);
  }

  isGood(tile: Tile): boolean {
    return tile.delta !== null && tile.delta !== 0 && (tile.delta > 0) === tile.isRiseGood;
  }

  isBad(tile: Tile): boolean {
    return tile.delta !== null && tile.delta !== 0 && (tile.delta > 0) !== tile.isRiseGood;
  }

  private buildTiles(summary: ProjectRankingSummary): Tile[] {
    const previous = summary.previous;
    return [
      {
        titleKey: 'ranking.tileOnTime', value: summary.completed_on_time,
        // With nothing finished in the period there is no share to show: "0%" would read as "all late".
        noteKey: summary.completed ? 'ranking.tileOnTimeShare' : 'ranking.tileOnTimeNone',
        noteParams: { percent: summary.completed ? Math.round((summary.completed_on_time / summary.completed) * 100) : 0 },
        delta: summary.completed_on_time - previous.completed_on_time, isRiseGood: true,
      },
      {
        titleKey: 'ranking.tileLate', value: summary.completed_late, noteKey: 'ranking.tileLateAverage',
        noteParams: { days: summary.average_days_late ?? 0 },
        delta: summary.completed_late - previous.completed_late, isRiseGood: false,
      },
      {
        titleKey: 'ranking.tileMoved', value: summary.moved, noteKey: 'ranking.tileMovedReasons',
        noteParams: { withReason: summary.moved_with_reason, withoutReason: summary.moved - summary.moved_with_reason },
        delta: summary.moved - previous.moved, isRiseGood: false,
      },
      {
        titleKey: 'ranking.tileOverdue', value: summary.overdue, noteKey: 'ranking.tileOverdueDays',
        noteParams: { days: summary.overdue_days }, delta: null, isRiseGood: false,
      },
      {
        titleKey: 'ranking.tileOpen', value: summary.open, noteKey: 'ranking.tileOpenAtRisk',
        noteParams: { count: summary.at_risk, days: summary.at_risk_threshold_days }, delta: null, isRiseGood: false,
      },
    ];
  }

  private load(): void {
    this.isLoading.set(true);
    this.api.getRanking(this.from(), this.to(), this.projectId()).subscribe({
      next: ranking => {
        this.projects.set(ranking.projects);
        this.ranking.set(ranking);
        this.isLoading.set(false);
      },
      error: err => {
        this.ranking.set(null);
        this.isLoading.set(false);
        this.toast.error(localizedApiErrorMessage(err?.error?.error, this.transloco) ?? this.transloco.translate('projects.ranking.loadFailed'));
      },
    });
  }
}
