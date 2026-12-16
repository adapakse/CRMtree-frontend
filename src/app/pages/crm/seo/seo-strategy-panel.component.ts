import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnInit, Output, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoDirective, TranslocoPipe, TranslocoService, provideTranslocoScope } from '@jsverse/transloco';
import { CrmSeoService, SeoPillar, SeoCompetitor, SeoBacklink } from '../../../core/services/crm-seo.service';
import { ToastService } from '../../../core/services/toast.service';
import { FormErrorSummaryComponent } from '../../../shared/forms/form-error-summary.component';
import { localizedApiErrorMessage } from '../../../core/services/api-error.util';

@Component({
  selector: 'wt-seo-strategy-panel',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [provideTranslocoScope('crm')],
  imports: [FormsModule, TranslocoDirective, TranslocoPipe, FormErrorSummaryComponent],
  template: `
    <ng-container *transloco="let t; prefix: 'crm'">
    <div class="strategy-sections">
    <div class="pillar-grid">
      @for (p of pillars; track p.id) {
        <div class="pillar-card">
          @if (editingId() === p.id) {
            <label class="field-label">{{ t('seo.strategy.pillars.name') }}</label>
            <input class="field-input" [(ngModel)]="editName" [class.fi-err]="editSubmitted && !editName.trim()">
            @if (editSubmitted && !editName.trim()) { <span class="ferr">{{ t('fieldErrors.pillarName') }}</span> }
            <label class="field-label">{{ t('seo.strategy.pillars.description') }}</label>
            <textarea class="field-input" rows="3" [(ngModel)]="editDescription"></textarea>
            <label class="field-label">{{ t('seo.strategy.pillars.keywordTheme') }}</label>
            <input class="field-input" [(ngModel)]="editTheme">
            <div class="pillar-edit-actions">
              @if (editSubmitted) { <wt-form-error-summary [count]="editName.trim() ? 0 : 1" /> }
              <button type="button" class="btn btn-g btn-sm" (click)="saveEdit(p.id)" [disabled]="savingEdit()">
                @if (savingEdit()) { {{ t('seo.strategy.pillars.saving') }} } @else { {{ 'actions.save' | transloco }} }
              </button>
              <button type="button" class="btn btn-g btn-sm" (click)="cancelEdit()">{{ 'actions.cancel' | transloco }}</button>
            </div>
          } @else {
            <div class="pillar-card-top">
              <span class="pillar-name">{{ p.name }}</span>
              <span class="pillar-count">{{ t('seo.strategy.pillars.articleCount', { count: p.article_count }) }}</span>
            </div>
            <p class="pillar-desc">{{ p.description }}</p>
            <span class="pillar-theme">{{ p.target_keyword_theme }}</span>
            <div class="pillar-card-actions">
              <button type="button" class="btn btn-g btn-sm" (click)="startEdit(p)">{{ t('seo.strategy.pillars.edit') }}</button>
              <button type="button" class="btn-remove" (click)="removePillar(p.id)" [attr.aria-label]="t('seo.strategy.pillars.removeAria')">&times;</button>
            </div>
          }
        </div>
      }
      <div class="pillar-card pillar-card-new">
        @if (addingPillar()) {
          <label class="field-label">{{ t('seo.strategy.pillars.name') }}</label>
          <input class="field-input" [(ngModel)]="newPillarName" [placeholder]="t('seo.strategy.pillars.namePlaceholder')" [class.fi-err]="newPillarSubmitted && !newPillarName.trim()">
          @if (newPillarSubmitted && !newPillarName.trim()) { <span class="ferr">{{ t('fieldErrors.pillarName') }}</span> }
          <label class="field-label">{{ t('seo.strategy.pillars.description') }}</label>
          <textarea class="field-input" rows="3" [(ngModel)]="newPillarDescription" [placeholder]="t('seo.strategy.pillars.descriptionPlaceholder')"></textarea>
          <label class="field-label">{{ t('seo.strategy.pillars.keywordTheme') }}</label>
          <input class="field-input" [(ngModel)]="newPillarTheme" [placeholder]="t('seo.strategy.pillars.keywordThemePlaceholder')">
          <div class="pillar-edit-actions">
            @if (newPillarSubmitted) { <wt-form-error-summary [count]="newPillarName.trim() ? 0 : 1" /> }
            <button type="button" class="btn btn-g btn-sm" (click)="addPillar()" [disabled]="savingNewPillar()">
              @if (savingNewPillar()) { {{ t('seo.strategy.pillars.adding') }} } @else { {{ t('seo.strategy.pillars.add') }} }
            </button>
            <button type="button" class="btn btn-g btn-sm" (click)="addingPillar.set(false)">{{ 'actions.cancel' | transloco }}</button>
          </div>
        } @else {
          <button type="button" class="btn-add-pillar" (click)="newPillarSubmitted = false; addingPillar.set(true)">{{ t('seo.strategy.pillars.addOwn') }}</button>
        }
      </div>
    </div>

    <div class="competitors-box">
      <h3>{{ t('seo.strategy.competitors.title', { count: competitors().length }) }}</h3>
      <p class="hint">{{ t('seo.strategy.competitors.hint') }}</p>
      <div class="competitors-list">
        @for (c of competitors(); track c.id) {
          <div class="competitor-row">
            <div class="competitor-info">
              <a [href]="c.url" target="_blank" rel="noopener">{{ c.url }}</a>
              @if (c.notes) { <span class="competitor-notes">{{ c.notes }}</span> }
            </div>
            <button type="button" class="btn-remove" (click)="remove(c.id)" [attr.aria-label]="t('seo.strategy.competitors.removeAria')">&times;</button>
          </div>
        }
        @if (competitors().length === 0) {
          <p class="empty">{{ t('seo.strategy.competitors.empty') }}</p>
        }
      </div>
      <div class="competitor-form">
        <input class="competitor-input" [(ngModel)]="newUrl" [placeholder]="t('seo.strategy.competitors.urlPlaceholder')" [class.fi-err]="competitorSubmitted && !newUrl.trim()">
        <input class="competitor-input" [(ngModel)]="newNotes" [placeholder]="t('seo.strategy.competitors.notesPlaceholder')">
        <button type="button" class="btn btn-g btn-sm" (click)="add()">{{ t('seo.strategy.competitors.add') }}</button>
      </div>
      @if (competitorSubmitted && !newUrl.trim()) { <span class="ferr" role="alert">{{ t('fieldErrors.competitorUrl') }}</span> }
    </div>

    <div class="backlinks-box">
      <h3>{{ t('seo.strategy.backlinks.title', { count: backlinks().length }) }}</h3>
      <p class="hint">
        {{ t('seo.strategy.backlinks.hint') }}
      </p>
      <label class="opt-in-row">
        <input type="checkbox" [ngModel]="optIn()" (ngModelChange)="toggleOptIn($event)">
        {{ t('seo.strategy.backlinks.optIn') }}
      </label>
      @if (optIn()) {
        <button type="button" class="btn btn-g btn-sm" (click)="findCandidates()" [disabled]="findingCandidates()">
          @if (findingCandidates()) { {{ t('seo.strategy.backlinks.searching') }} } @else { {{ t('seo.strategy.backlinks.findCandidates') }} }
        </button>
      }
      <div class="backlinks-list">
        @for (b of backlinks(); track b.id) {
          <div class="backlink-row">
            <span class="backlink-desc">{{ b.from_title }} &rarr; {{ b.to_title }}</span>
            <span class="backlink-status" [attr.data-status]="b.status">{{ statusLabel(b.status) }}</span>
            @if (b.status === 'suggested') {
              <button type="button" class="btn btn-g btn-sm" (click)="accept(b.id)">{{ t('seo.strategy.backlinks.accept') }}</button>
              <button type="button" class="btn btn-g btn-sm" (click)="reject(b.id)">{{ t('seo.strategy.backlinks.reject') }}</button>
            }
          </div>
        }
        @if (backlinks().length === 0) {
          <p class="empty">{{ t('seo.strategy.backlinks.empty') }}</p>
        }
      </div>
    </div>
    </div>
    </ng-container>
  `,
  styles: [`
    /* 12px gap between this panel's own tiles (pillars / competitors / backlinks) —
       the 24px gap between main SEO sections lives on the parent .seo-sections in crm-seo.component.ts. */
    .strategy-sections { display: flex; flex-direction: column; gap: 0.75rem; }
    .pillar-grid { display:grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 0.6rem; }
    .pillar-card { border: 1px solid var(--gray-200); border-radius: var(--radius); padding: 0.7rem 0.85rem; background: var(--surface); }
    .pillar-card-top { display:flex; align-items:center; justify-content:space-between; gap: 0.5rem; }
    .pillar-name { font-size: 0.85rem; font-weight: 700; color: var(--gray-900); }
    .pillar-count { font-size: 0.72rem; color: var(--gray-500); white-space: nowrap; }
    .pillar-desc { font-size: 0.78rem; color: var(--gray-600); margin: 0.35rem 0 0; line-height: 1.4; }
    .pillar-theme { display:inline-block; margin-top: 0.5rem; font-size: 0.7rem; color: var(--orange-dark); background: var(--orange-pale); border-radius: 999px; padding: 0.15rem 0.55rem; border:var(--pill-border); }
    .pillar-card-actions { display: flex; align-items: center; justify-content: flex-end; gap: 0.3rem; margin-top: 0.6rem; }
    .pillar-edit-actions { display: flex; gap: 0.5rem; margin-top: 0.6rem; }
    .pillar-card .field-label { display: block; font-size: 0.72rem; font-weight: 600; color: var(--gray-700); margin: 0.45rem 0 0.2rem; }
    .pillar-card .field-label:first-child { margin-top: 0; }
    .pillar-card .field-input { width: 100%; border: 1.5px solid var(--gray-200); border-radius: 10px; padding: 0.4rem 0.55rem; font-family: inherit; font-size: 0.8rem; }
    .pillar-card-new { display: flex; flex-direction: column; justify-content: center; border-style: dashed; }
    .btn-add-pillar {
      border: none; background: transparent; color: var(--gray-500); font-weight: 600; font-size: 0.85rem;
      cursor: pointer; padding: 1rem 0; width: 100%; text-align: center;
    }
    .btn-add-pillar:hover { color: var(--orange-dark); }

    .competitors-box { border: 1px solid var(--gray-200); border-radius: var(--radius); padding: 1rem 1.1rem; background: var(--surface); }
    .competitors-box h3 { font-size: 0.95rem; margin: 0 0 0.25rem; }
    .hint { font-size: 0.78rem; color: var(--gray-500); margin: 0 0 0.75rem; }
    .competitors-list { display: flex; flex-direction: column; gap: 0.4rem; margin-bottom: 0.75rem; }
    .competitor-row {
      display: flex; align-items: center; justify-content: space-between; gap: 0.5rem;
      padding: 0.45rem 0.6rem; border: 1px solid var(--gray-200); border-radius: 8px; background: var(--gray-50);
    }
    .competitor-info { display: flex; flex-direction: column; gap: 0.15rem; min-width: 0; }
    .competitor-info a { font-size: 0.85rem; color: var(--gray-800); text-decoration: none; word-break: break-all; }
    .competitor-info a:hover { color: var(--orange-dark); }
    .competitor-notes { font-size: 0.75rem; color: var(--gray-500); }
    .btn-remove {
      border: none; background: transparent; color: var(--gray-400); font-size: 1.1rem;
      cursor: pointer; line-height: 1; padding: 0 0.3rem; flex-shrink: 0;
    }
    .btn-remove:hover { color: oklch(from #991b1b max(l, var(--text-min-l)) c h); }
    .competitor-form { display: flex; gap: 0.5rem; }
    .competitor-input { flex: 1; border: 1.5px solid var(--gray-200); border-radius: 10px; padding: 0.5rem 0.6rem; font-family: inherit; font-size: 0.85rem; }
    .empty { color: var(--gray-500); font-size: 0.82rem; margin: 0; }

    .backlinks-box { border: 1px solid var(--gray-200); border-radius: var(--radius); padding: 1rem 1.1rem; background: var(--surface); }
    .backlinks-box h3 { font-size: 0.95rem; margin: 0 0 0.25rem; }
    .opt-in-row { display: flex; align-items: center; gap: 0.5rem; font-size: 0.85rem; color: var(--gray-700); margin: 0.5rem 0 0.75rem; cursor: pointer; }
    .backlinks-list { display: flex; flex-direction: column; gap: 0.4rem; margin-top: 0.75rem; }
    .backlink-row {
      display: flex; align-items: center; gap: 0.6rem; flex-wrap: wrap;
      padding: 0.45rem 0.6rem; border: 1px solid var(--gray-200); border-radius: 8px; background: var(--gray-50);
    }
    .backlink-desc { font-size: 0.82rem; color: var(--gray-800); flex: 1; min-width: 0; }
    .backlink-status {
      font-size: 0.68rem; font-weight: 700; text-transform: uppercase; letter-spacing: .03em;
      padding: 0.15em 0.55em; border-radius: 4px; background: var(--gray-100); color: var(--gray-600);
    }
    .backlink-status[data-status="accepted"] { background: var(--orange-pale); color: var(--orange-dark); }
    .backlink-status[data-status="rejected"] { background: color-mix(in srgb, #fee2e2 var(--tint-mix), var(--surface)); color: oklch(from #991b1b max(l, var(--text-min-l)) c h); }
  `],
})
export class SeoStrategyPanelComponent implements OnInit {
  @Input() pillars: SeoPillar[] = [];
  @Output() pillarsChanged = new EventEmitter<void>();

  private seoService = inject(CrmSeoService);
  private toast = inject(ToastService);
  private transloco = inject(TranslocoService);

  readonly competitors = signal<SeoCompetitor[]>([]);
  readonly backlinks = signal<SeoBacklink[]>([]);
  readonly optIn = signal(false);
  readonly findingCandidates = signal(false);
  newUrl = '';
  competitorSubmitted = false;
  editSubmitted = false;
  newPillarSubmitted = false;
  newNotes = '';

  readonly editingId = signal<number | null>(null);
  readonly savingEdit = signal(false);
  editName = '';
  editDescription = '';
  editTheme = '';

  readonly addingPillar = signal(false);
  readonly savingNewPillar = signal(false);
  newPillarName = '';
  newPillarDescription = '';
  newPillarTheme = '';

  private readonly statusLabelKeys: Record<string, string> = {
    suggested: 'crm.seo.strategy.backlinks.statuses.suggested',
    accepted: 'crm.seo.strategy.backlinks.statuses.accepted',
    rejected: 'crm.seo.strategy.backlinks.statuses.rejected',
  };

  ngOnInit(): void {
    this.loadCompetitors();
    this.loadBacklinks();
    this.seoService.backlinksOptIn().subscribe((r) => this.optIn.set(r.opt_in));
  }

  statusLabel(status: string): string {
    const key = this.statusLabelKeys[status];
    return key ? this.transloco.translate(key) : status;
  }

  private loadCompetitors(): void {
    this.seoService.competitors().subscribe((c) => this.competitors.set(c));
  }

  add(): void {
    const url = this.newUrl.trim();
    if (!url) {
      this.competitorSubmitted = true;
      return;
    }
    this.competitorSubmitted = false;
    this.seoService.addCompetitor(url, this.newNotes.trim() || undefined).subscribe({
      next: () => {
        this.toast.success(this.transloco.translate('crm.seo.strategy.toasts.competitorAdded'));
        this.newUrl = '';
        this.newNotes = '';
        this.loadCompetitors();
      },
      error: () => this.toast.error(this.transloco.translate('crm.seo.strategy.toasts.competitorAddFailed')),
    });
  }

  remove(id: number): void {
    this.seoService.deleteCompetitor(id).subscribe({
      next: () => { this.toast.info(this.transloco.translate('crm.seo.strategy.toasts.competitorRemoved')); this.loadCompetitors(); },
      error: () => this.toast.error(this.transloco.translate('crm.seo.strategy.toasts.competitorRemoveFailed')),
    });
  }

  private loadBacklinks(): void {
    this.seoService.backlinks().subscribe((b) => this.backlinks.set(b));
  }

  toggleOptIn(value: boolean): void {
    this.optIn.set(value);
    this.seoService.setBacklinksOptIn(value).subscribe({
      next: () => this.toast.success(value ? this.transloco.translate('crm.seo.strategy.toasts.optInEnabled') : this.transloco.translate('crm.seo.strategy.toasts.optInDisabled')),
      error: () => { this.toast.error(this.transloco.translate('crm.seo.strategy.toasts.optInSaveFailed')); this.optIn.set(!value); },
    });
  }

  findCandidates(): void {
    if (this.findingCandidates()) return;
    this.findingCandidates.set(true);
    this.seoService.findBacklinkCandidates().subscribe({
      next: (found) => {
        this.findingCandidates.set(false);
        this.toast.info(found.length ? this.transloco.translate('crm.seo.strategy.toasts.candidatesFound', { count: found.length }) : this.transloco.translate('crm.seo.strategy.toasts.noCandidates'));
        this.loadBacklinks();
      },
      error: (err) => { this.toast.error(localizedApiErrorMessage(err?.error?.error, this.transloco) ?? this.transloco.translate('crm.seo.strategy.toasts.candidatesSearchFailed')); this.findingCandidates.set(false); },
    });
  }

  accept(id: number): void {
    this.seoService.acceptBacklink(id).subscribe({
      next: () => { this.toast.success(this.transloco.translate('crm.seo.strategy.toasts.backlinkAccepted')); this.loadBacklinks(); },
      error: () => this.toast.error(this.transloco.translate('crm.seo.strategy.toasts.backlinkAcceptFailed')),
    });
  }

  reject(id: number): void {
    this.seoService.rejectBacklink(id).subscribe({
      next: () => { this.toast.info(this.transloco.translate('crm.seo.strategy.toasts.backlinkRejected')); this.loadBacklinks(); },
      error: () => this.toast.error(this.transloco.translate('crm.seo.strategy.toasts.backlinkRejectFailed')),
    });
  }

  startEdit(p: SeoPillar): void {
    this.editSubmitted = false;
    this.editingId.set(p.id);
    this.editName = p.name;
    this.editDescription = p.description;
    this.editTheme = p.target_keyword_theme;
  }

  cancelEdit(): void {
    this.editingId.set(null);
  }

  saveEdit(id: number): void {
    const name = this.editName.trim();
    if (!name) {
      this.editSubmitted = true;
      return;
    }
    this.savingEdit.set(true);
    this.seoService.updatePillar(id, {
      name,
      description: this.editDescription.trim(),
      target_keyword_theme: this.editTheme.trim(),
    }).subscribe({
      next: () => {
        this.savingEdit.set(false);
        this.editingId.set(null);
        this.toast.success(this.transloco.translate('crm.seo.strategy.toasts.pillarUpdated'));
        this.pillarsChanged.emit();
      },
      error: (err) => {
        this.savingEdit.set(false);
        this.toast.error(localizedApiErrorMessage(err?.error?.error, this.transloco) ?? this.transloco.translate('crm.seo.strategy.toasts.pillarSaveFailed'));
      },
    });
  }

  removePillar(id: number): void {
    this.seoService.deletePillar(id).subscribe({
      next: () => { this.toast.info(this.transloco.translate('crm.seo.strategy.toasts.pillarRemoved')); this.pillarsChanged.emit(); },
      error: (err) => this.toast.error(localizedApiErrorMessage(err?.error?.error, this.transloco) ?? this.transloco.translate('crm.seo.strategy.toasts.pillarRemoveFailed')),
    });
  }

  addPillar(): void {
    const name = this.newPillarName.trim();
    if (!name) {
      this.newPillarSubmitted = true;
      return;
    }
    this.savingNewPillar.set(true);
    this.seoService.addPillar(name, this.newPillarDescription.trim(), this.newPillarTheme.trim()).subscribe({
      next: () => {
        this.savingNewPillar.set(false);
        this.addingPillar.set(false);
        this.newPillarName = '';
        this.newPillarDescription = '';
        this.newPillarTheme = '';
        this.toast.success(this.transloco.translate('crm.seo.strategy.toasts.pillarAdded'));
        this.pillarsChanged.emit();
      },
      error: (err) => {
        this.savingNewPillar.set(false);
        this.toast.error(localizedApiErrorMessage(err?.error?.error, this.transloco) ?? this.transloco.translate('crm.seo.strategy.toasts.pillarAddFailed'));
      },
    });
  }
}
