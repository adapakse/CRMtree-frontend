import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { TranslocoDirective, TranslocoService, provideTranslocoScope } from '@jsverse/transloco';
import { GoogleAdsEventResult, GoogleAdsLeadEvent, GoogleAdsLeadsService } from '../../../core/services/google-ads-leads.service';
import { ToastService } from '../../../core/services/toast.service';
import { describeHttpError } from '../../../core/services/http-error-message';
import { ListFilter, ListQueryState, PagedResult, createListLoader } from '../../../shared/list/list-query';
import { ListFilterBarComponent } from '../../../shared/list/list-filter-bar.component';
import { ListColumnHeaderComponent } from '../../../shared/list/list-column-header.component';
import { ListPagerComponent } from '../../../shared/list/list-pager.component';

const RESULTS: GoogleAdsEventResult[] = ['created', 'merged', 'test'];

/** Submissions Google Ads delivered to the webhook and what each one became (paged, server-side filters). */
@Component({
  selector: 'wt-google-ads-events',
  standalone: true,
  imports: [DatePipe, RouterLink, TranslocoDirective, ListFilterBarComponent, ListColumnHeaderComponent, ListPagerComponent],
  providers: [provideTranslocoScope('admin')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
<ng-container *transloco="let t; prefix: 'admin.settings.googleAds.events'">
  <section class="card gade">
    <div class="gade-head">
      <h2><i class="ei ei-inbox"></i> {{ t('title') }}</h2>
      <button type="button" class="btn btn-g btn-sm" (click)="loader.reload()"><i class="ei ei-refresh"></i> {{ t('refresh') }}</button>
    </div>
    <wt-list-filter-bar [filters]="filters()" [query]="query" />
    @if (!events().length) {
      <p class="gade-empty">{{ loader.isLoading() ? t('loading') : query.isDefault() ? t('empty') : t('noMatches') }}</p>
    } @else {
      <div class="gade-scroll">
        <table class="gade-table">
          <thead>
            <tr>
              <th>{{ t('columns.date') }}</th>
              <th [wtListColumn]="t('columns.result')" [query]="query" [filter]="filterById().result"></th>
              <th [wtListColumn]="t('columns.person')" [query]="query" [filter]="filterById().search"></th>
              <th>{{ t('columns.lead') }}</th>
              <th>{{ t('columns.campaign') }}</th>
            </tr>
          </thead>
          <tbody>
            @for (event of events(); track event.id) {
              <tr>
                <td>{{ event.created_at | date:'dd.MM.yyyy HH:mm' }}</td>
                <td><span [class]="'gade-chip gade-' + event.result">{{ t('results.' + event.result) }}</span></td>
                <td>{{ personOf(event) }}</td>
                <td>
                  @if (event.lead_id) { <a class="gade-link" [routerLink]="['/crm/leads', event.lead_id]">{{ event.lead_company || ('#' + event.lead_id) }}</a> }
                  @else { — }
                </td>
                <td>{{ event.campaign_id || '—' }}</td>
              </tr>
            }
          </tbody>
        </table>
      </div>
      <wt-list-pager [query]="query" [total]="total()" />
    }
  </section>
</ng-container>
  `,
  styles: [`
    .gade { display: flex; flex-direction: column; gap: 12px; padding: 20px; }
    .gade-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    .gade-head h2 { display: flex; align-items: center; gap: 8px; margin: 0; font-size: 16px; }
    .gade-empty { margin: 0; color: var(--gray-500); font-size: 14px; }
    .gade-scroll { overflow-x: auto; }
    .gade-table { width: 100%; border-collapse: collapse; font-size: 14px; }
    .gade-table th, .gade-table td { padding: 8px 10px; text-align: left; vertical-align: top; border-bottom: 1px solid var(--gray-200); }
    .gade-table td:first-child, .gade-table td:nth-child(2) { white-space: nowrap; }
    .gade-table td { overflow-wrap: anywhere; }
    .gade-link { color: var(--orange-text); text-decoration: none; font-weight: 600; }
    .gade-link:hover { text-decoration: underline; }
    .gade-chip { display: inline-block; padding: 2px 8px; border-radius: 10px; font-size: 12px; background: var(--chip-bg); color: var(--chip-text); }
    .gade-created { background: var(--count-badge-bg); color: var(--count-badge-text); }
  `],
})
export class GoogleAdsEventsComponent {
  private readonly api = inject(GoogleAdsLeadsService);
  private readonly toast = inject(ToastService);
  private readonly transloco = inject(TranslocoService);

  readonly query = new ListQueryState();

  readonly filters = computed<ListFilter[]>(() => [
    { id: 'result', label: this.text('columns.result'), kind: 'select', params: ['result'],
      options: RESULTS.map(result => ({ value: result, label: this.text(`results.${result}`) })) },
    { id: 'search', label: this.text('columns.person'), kind: 'text', params: ['search'], maxLength: 100 },
  ]);
  readonly filterById = computed(() => {
    const [result, search] = this.filters();
    return { result, search };
  });

  readonly loader = createListLoader<PagedResult<GoogleAdsLeadEvent>>(
    computed(() => this.query.params()),
    params => this.api.listEvents(params),
    error => this.toast.error(describeHttpError(error, this.transloco)),
  );

  readonly events = computed(() => this.loader.result()?.items ?? []);
  readonly total = computed(() => this.loader.result()?.total ?? 0);

  personOf(event: GoogleAdsLeadEvent): string {
    return [event.contact_name, event.contact_email].filter(Boolean).join(' · ') || '—';
  }

  private text(key: string): string {
    return this.transloco.translate(`admin.settings.googleAds.events.${key}`);
  }
}
