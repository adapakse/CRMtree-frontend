import { Component, inject, signal, computed, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { DocumentService } from '../../core/services/document.service';
import { WorkflowService } from '../../core/services/api.services';
import { AuthService } from '../../core/auth/auth.service';
import { Document, WorkflowTask, ActiveTaskInfo } from '../../core/models/models';
import { StatusBadgeComponent, TypeBadgeComponent, GroupPillComponent, TaskBadgeComponent, AvatarComponent } from '../../shared/components/badges.components';
import { isExpiringSoon } from '../../core/services/helpers';
import { LocaleService } from '../../core/i18n/locale.service';

@Component({
  selector: 'wt-dashboard',
  standalone: true,
  imports: [CommonModule, RouterLink, StatusBadgeComponent, TypeBadgeComponent, GroupPillComponent, TaskBadgeComponent, AvatarComponent, TranslocoDirective],
  providers: [provideTranslocoScope('documents')],
  template: `
    <ng-container *transloco="let t; prefix: 'documents'">
    <div id="topbar">
      <span class="page-title">{{ t('dashboard.title') }}</span>
      <span class="tsp"></span>
      <span style="font-size:12px;color:var(--gray-400)">{{ today() }}</span>
    </div>

    <div id="content">
      <!-- Stats -->
      <div class="stats-bar">
        <div class="stat-card">
          <div class="stat-ico ico-or"><i class="ei ei-file"></i></div>
          <div class="stat-lbl">{{ t('dashboard.stats.total') }}</div>
          <div class="stat-val">{{ stats().total }}</div>
          <div class="stat-sub">{{ t('dashboard.stats.totalHint') }}</div>
        </div>
        <div class="stat-card">
          <div class="stat-ico ico-bl"><i class="ei ei-zap"></i></div>
          <div class="stat-lbl">{{ t('dashboard.stats.inWorkflow') }}</div>
          <div class="stat-val">{{ stats().inWorkflow }}</div>
          <div class="stat-sub">{{ t('labels.activeTasks') }}</div>
        </div>
        <div class="stat-card">
          <div class="stat-ico ico-gr"><i class="ei ei-check"></i></div>
          <div class="stat-lbl">{{ t('dashboard.stats.signed') }}</div>
          <div class="stat-val">{{ stats().signed }}</div>
          <div class="stat-sub">{{ t('dashboard.stats.signedHint') }}</div>
        </div>
        <div class="stat-card">
          <div class="stat-ico ico-re"><i class="ei ei-warn"></i></div>
          <div class="stat-lbl">{{ t('dashboard.stats.expiring') }}</div>
          <div class="stat-val">{{ stats().expiring }}</div>
          <div class="stat-sub">{{ t('dashboard.stats.expiringHint') }}</div>
        </div>
        <div class="stat-card">
          <div class="stat-ico ico-pu"><i class="ei ei-clipboard"></i></div>
          <div class="stat-lbl">{{ t('labels.myTasks') }}</div>
          <div class="stat-val">{{ myTasks().length }}</div>
          <div class="stat-sub">{{ t('dashboard.stats.myTasksHint') }}</div>
        </div>
      </div>

      <div style="display:grid;grid-template-columns:1fr 340px;gap:24px;align-items:start">

        <!-- Recent Documents -->
        <div style="min-width:0">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px">
            <h3 style="font-family:'Sora',sans-serif;font-size:14px;font-weight:700;color:var(--gray-900)">{{ t('dashboard.recentDocuments') }}</h3>
            <a routerLink="/documents" class="btn btn-g btn-sm">{{ t('dashboard.seeAll') }}</a>
          </div>
          @if (loading()) {
            <div class="loading-overlay"><div class="spinner"></div></div>
          } @else {
            <div class="tw">
              <div class="thead" style="grid-template-columns:130px minmax(0,1fr) 130px 110px 80px">
                <div class="th">{{ t('labels.columns.number') }}</div>
                <div class="th">{{ t('labels.columns.name') }}</div>
                <div class="th">{{ t('labels.fields.group') }}</div>
                <div class="th">{{ t('labels.fields.status') }}</div>
                <div class="th">{{ t('labels.columns.validity') }}</div>
              </div>
              @for (doc of recentDocs(); track doc.id) {
                <div class="tr" style="grid-template-columns:130px minmax(0,1fr) 130px 110px 80px;align-items:start"
                     [routerLink]="['/documents']" [queryParams]="{ open: doc.id }">
                  <div class="td td-num" style="padding-top:14px">{{ doc.doc_number }}</div>
                  <div class="td td-n" style="overflow:visible">
                    <div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:500;color:var(--gray-900)">
                      {{ doc.name }}
                    </div>
                    <!-- ★ Active task strips -->
                    @if (doc.active_task_details?.length) {
                      <div style="display:flex;flex-direction:column;gap:4px;margin-top:6px">
                        @for (task of doc.active_task_details!; track task.id) {
                          <div class="task-strip" (click)="$event.stopPropagation()">
                            <span class="task-type-ico"><i class="ei ei-{{ taskIcon(task.task_type) }}"></i></span>
                            <div class="task-strip-body">
                              <div class="task-strip-line1">
                                <span class="tbadge" [class]="'tbadge-' + task.task_type">
                                  {{ task.task_type.toUpperCase() }}
                                </span>
                                &nbsp;{{ t('dashboard.taskStrip.assigneePrefix') }} <strong>{{ task.assignee_name }}</strong>
                              </div>
                              <div class="task-strip-line2">
                                <wt-avatar [name]="task.assignee_name" [size]="14" />
                                {{ t('labels.from', { name: task.assigner_name }) }}
                                @if (task.due_date) {
                                  <span class="task-due" [class.overdue]="isDue(task.due_date)">
                                    <i class="ei ei-clock"></i> {{ task.due_date | date:'dd.MM.yy' }}
                                  </span>
                                }
                              </div>
                            </div>
                          </div>
                        }
                      </div>
                    }
                  </div>
                  <div class="td" style="padding-top:14px"><wt-group-pill [name]="doc.group_display ?? doc.group_name ?? ''" /></div>
                  <div class="td" style="padding-top:14px"><wt-status-badge [status]="doc.status" /></div>
                  <div class="td" style="padding-top:14px" [style.color]="isExpiring(doc.expiration_date) || doc.is_payment_overdue ? 'oklch(from #dc2626 max(l, var(--text-min-l)) c h)' : ''"
                       [title]="doc.doc_type === 'invoice' ? t('labels.fields.paymentDueDate') : ''">
                    {{ doc.expiration_date ? (doc.expiration_date | date:'dd.MM.yy') : '—' }}
                  </div>
                </div>
              }
              @empty {
                <div class="empty-state"><div class="empty-icon"><i class="ei ei-folder"></i></div><div class="empty-title">{{ t('labels.noDocuments') }}</div></div>
              }
            </div>
          }
        </div>

        <!-- My Tasks -->
        <div>
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px">
            <h3 style="font-family:'Sora',sans-serif;font-size:14px;font-weight:700;color:var(--gray-900)">{{ t('labels.myTasks') }}</h3>
            <a routerLink="/workflow" class="btn btn-g btn-sm">{{ t('dashboard.seeAll') }}</a>
          </div>
          <div class="tw">
            @for (task of myTasks(); track task.id) {
              <div style="padding:12px 16px;border-bottom:1px solid var(--gray-100);cursor:pointer"
                   [routerLink]="['/documents']" [queryParams]="{ open: task.document_id }">
                <div style="display:flex;align-items:center;gap:8px;margin-bottom:4px">
                  <wt-task-badge [taskType]="task.task_type" />
                  <span style="font-size:12px;color:var(--gray-400)">{{ task.created_at | date:'dd.MM' }}</span>
                  @if (task.due_date) {
                    <span style="font-size:10px;font-weight:600;margin-left:auto"
                          [style.color]="isDue(task.due_date) ? 'oklch(from #dc2626 max(l, var(--text-min-l)) c h)' : 'oklch(from #065f46 max(l, var(--text-min-l)) c h)'">
                      <i class="ei ei-clock"></i> {{ task.due_date | date:'dd.MM.yy' }}
                    </span>
                  }
                </div>
                <div style="font-size:14px;font-weight:500;color:var(--gray-900);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                  {{ task.document_name }}
                </div>
                <div style="font-size:12px;color:var(--gray-400);margin-top:2px">
                  {{ t('labels.from', { name: task.assigner_name }) }}
                </div>
              </div>
            }
            @empty {
              <div class="empty-state" style="padding:32px 16px">
                <div class="empty-tile" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg></div>
                <div class="empty-title">{{ t('labels.noPendingTasks') }}</div>
              </div>
            }
          </div>
        </div>
      </div>
    </div>
    </ng-container>
  `,
  styles: [`
    #topbar { height: 60px; background: var(--surface); border-bottom: 1px solid var(--gray-200); display: flex; align-items: center; gap: 12px; padding: 0 24px; flex-shrink: 0; }
    .page-title { font-family: 'Sora', sans-serif; font-size: 18px; font-weight: 700; color: var(--gray-900); }
    .tsp { flex: 1; }
    #content { flex: 1; overflow-y: auto; padding: 24px; }
    .stats-bar { display: grid; grid-template-columns: repeat(5, 1fr); gap: 16px; margin-bottom: 24px; }
    .stat-card { background: var(--surface); border-radius: var(--radius); padding: 16px 18px; border: 1px solid var(--gray-200); box-shadow: var(--shadow-sm); display: flex; flex-direction: column; gap: 4px; transition: box-shadow .15s; }
    .stat-card:hover { box-shadow: var(--shadow); }
    /* Icon, label, number, hint top to bottom; the global stat tile reverses only a two-line tile. */
    :host .stats-bar .stat-card { flex-direction: column; justify-content: flex-start; gap: 4px; padding: 16px 20px; }
    .stat-lbl { font-size: 12px; font-weight: 500; color: var(--gray-500); text-transform: uppercase; letter-spacing: .4px; }
    .stat-val { font-family: 'Sora', sans-serif; font-size: 26px; font-weight: 700; color: var(--gray-900); line-height: 1; }
    .stat-sub { font-size: 12px; color: var(--gray-400); }
    .stat-ico { font-size: 16px; width: 32px; height: 32px; border-radius: 10px; display: flex; align-items: center; justify-content: center; margin-bottom: 8px; }
    .ico-or { background: var(--orange-pale); } .ico-bl { background: color-mix(in srgb, #eff6ff var(--tint-mix), var(--surface)); } .ico-gr { background: color-mix(in srgb, #F0FDF4 var(--tint-mix), var(--surface)); color: oklch(from #16A34A max(l, var(--text-min-l)) c h); } .ico-pu { background: color-mix(in srgb, #F5F3FF var(--tint-mix), var(--surface)); color: oklch(from #7C3AED max(l, var(--text-min-l)) c h); } .ico-re { background: color-mix(in srgb, #FEF2F2 var(--tint-mix), var(--surface)); color: oklch(from #DC2626 max(l, var(--text-min-l)) c h); }
    .thead { display: grid; background: var(--gray-50); border-bottom: 1px solid var(--gray-200); padding: 0 16px; }
    .th { padding: 10px 8px; font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: .5px; color: var(--gray-500); display: flex; align-items: center; }
    .tr { display: grid; padding: 0 16px; border-bottom: 1px solid var(--gray-100); cursor: pointer; transition: background .1s; }
    .tr:last-child { border-bottom: none; }
    .tr:hover { background: var(--gray-50); }
    .td { padding: 12px 8px; font-size: 14px; color: var(--gray-700); overflow: hidden; }
    .td-n { overflow: visible; min-width: 0; }
    .td-num { font-family: 'Sora', monospace; font-size: 12px; color: var(--gray-500); font-weight: 600; }

    /* ── Task strip ── */
    .task-strip {
      display: flex; align-items: flex-start; gap: 8px;
      background: var(--gray-50); border: 1px solid color-mix(in srgb, #fddbb4 var(--tint-mix), var(--surface));
      border-radius: 8px; padding: 4px 8px;
    }
    .task-type-ico { font-size: 12px; flex-shrink: 0; margin-top: 1px; }
    .task-strip-body { flex: 1; min-width: 0; }
    .task-strip-line1 { font-size: 12px; font-weight: 600; color: oklch(from #92400e max(l, var(--text-min-l)) c h); margin-bottom: 2px; display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
    .task-strip-line2 { font-size: 12px; color: oklch(from #b45309 max(l, var(--text-min-l)) c h); display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
    .task-due { font-size: 10px; font-weight: 600; background: color-mix(in srgb, #d1fae5 var(--tint-mix), var(--surface)); color: oklch(from #065f46 max(l, var(--text-min-l)) c h); padding: 1px 6px; border-radius: 4px; display: inline-flex; align-items: center; gap: 4px; }
    .task-due.overdue { background: color-mix(in srgb, #fee2e2 var(--tint-mix), var(--surface)); color: oklch(from #dc2626 max(l, var(--text-min-l)) c h); }

    /* ── Task type badges ── */
    .tbadge { display: inline-flex; align-items: center; font-size: 10px; font-weight: 700; padding: 1px 4px; border-radius: 3px; }
    .tbadge-sign    { background: color-mix(in srgb, #ede9fe var(--tint-mix), var(--surface)); color: oklch(from #5b21b6 max(l, var(--text-min-l)) c h); border:var(--pill-border); }
    .tbadge-edit    { background: color-mix(in srgb, #dbeafe var(--tint-mix), var(--surface)); color: oklch(from #1e40af max(l, var(--text-min-l)) c h); border:var(--pill-border); }
    .tbadge-approve { background: color-mix(in srgb, #fef3c7 var(--tint-mix), var(--surface)); color: oklch(from #92400e max(l, var(--text-min-l)) c h); border:var(--pill-border); }
    .tbadge-read    { background: var(--gray-100); color: var(--gray-600); border:var(--pill-border); }
  `],
})
export class DashboardComponent implements OnInit {
  private docSvc = inject(DocumentService);
  private wfSvc  = inject(WorkflowService);
  private locale = inject(LocaleService);

  loading    = signal(true);
  recentDocs = signal<Document[]>([]);
  myTasks    = signal<WorkflowTask[]>([]);
  stats      = signal({ total: 0, inWorkflow: 0, signed: 0, expiring: 0 });
  today      = computed(() => new Date().toLocaleDateString(this.locale.activeLocale(), { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }));

  isExpiring = (d?: string) => isExpiringSoon(d, 30);

  isDue(dateStr?: string): boolean {
    if (!dateStr) return false;
    return new Date(dateStr).getTime() < Date.now() + 7 * 86_400_000;
  }

  taskIcon(type: string): string {
    return { sign: 'pencil', edit: 'pencil', approve: 'check-circle', read: 'eye' }[type] ?? 'clipboard';
  }

  ngOnInit(): void {
    this.docSvc.list({ limit: 6, sort: 'created_at', order: 'desc' }).subscribe(res => {
      this.recentDocs.set(res.data);
      const exp    = res.data.filter(d => isExpiringSoon(d.expiration_date)).length;
      const signed = res.data.filter(d => ['signed','completed'].includes(d.status)).length;
      const wf     = res.data.filter(d => ['being_edited','being_signed'].includes(d.status)).length;
      this.stats.set({ total: res.total, inWorkflow: wf, signed, expiring: exp });
      this.loading.set(false);
    });
    this.wfSvc.getMyTasks().subscribe(tasks => this.myTasks.set(tasks));
  }
}
