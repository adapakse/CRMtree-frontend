import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { HttpClient, HttpContext } from '@angular/common/http';
import { TranslocoDirective, TranslocoPipe, TranslocoService, provideTranslocoScope } from '@jsverse/transloco';
import { AuthService } from '../../../core/auth/auth.service';
import { environment } from '../../../../environments/environment';
import { SHOWS_OWN_ERROR, describeHttpError } from '../../../core/services/http-error-message';
import { ToastService } from '../../../core/services/toast.service';

const LEVELS = {
  leads: ['none', 'read', 'write'],
  partners: ['none', 'read', 'write'],
  calendar: ['none', 'read', 'write'],
  projects: ['none', 'read', 'write'],
  documents: ['none', 'read'],
} as const;

type AssistantModule = keyof typeof LEVELS;
type AccessLevel = 'none' | 'read' | 'write';
type AssistantAccess = Record<AssistantModule, AccessLevel>;

/** What the company lets AI assistants (Claude, ChatGPT) read and write in the CRM — tenant admin. */
@Component({
  selector: 'wt-ai-assistants-settings',
  standalone: true,
  imports: [TranslocoDirective, TranslocoPipe],
  providers: [provideTranslocoScope('admin')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
<ng-container *transloco="let t; prefix: 'admin.settings.aiAssistants'">
  @if (loadError()) {
    <div class="card ferr" role="alert">{{ loadError() }}</div>
  } @else if (access(); as current) {
    <form class="card assistants" (submit)="save($event)">
      <h2><i class="ei ei-bot"></i> {{ t('title') }}</h2>
      <p class="muted">{{ t('lead') }}</p>

      <div class="quick">
        <span>{{ t('setAll') }}</span>
        <button type="button" class="btn btn-g" (click)="setAll('read')">{{ t('access.read') }}</button>
        <button type="button" class="btn btn-g" (click)="setAll('write')">{{ t('access.write') }}</button>
      </div>

      <fieldset>
        <legend>{{ t('modulesTitle') }} <span class="req">*</span></legend>
        @for (module of modules; track module) {
          <label class="row">
            <span><b>{{ t('modules.' + module) }}</b><span class="muted">{{ t('modulesHint.' + module) }}</span></span>
            <select class="fi" (change)="setLevel(module, $any($event.target).value)">
              @for (level of levels[module]; track level) {
                <option [value]="level" [selected]="current[module] === level">{{ t('access.' + level) }}</option>
              }
            </select>
          </label>
        }
        @if (isModuleMissing()) { <span class="ferr" role="alert">{{ t('modulesRequired') }}</span> }
      </fieldset>
      <p class="muted">{{ t('limits') }}</p>

      @if (saveError()) { <div class="ferr" role="alert">{{ saveError() }}</div> }
      <div class="actions">
        <button type="submit" class="btn btn-p" [disabled]="isSaving()"><i class="ei ei-save"></i> {{ t(isSaving() ? 'saving' : 'save') }}</button>
      </div>
    </form>
  } @else {
    <div class="card">{{ 'states.loading' | transloco }}</div>
  }
</ng-container>
  `,
  styles: [`
    .assistants { display: flex; flex-direction: column; gap: 16px; padding: 20px; }
    h2 { display: flex; align-items: center; gap: 8px; margin: 0; font-size: 16px; }
    fieldset { display: flex; flex-direction: column; gap: 8px; margin: 0; padding: 0; border: 0; min-width: 0; }
    legend { padding: 0 0 8px; font-size: 14px; font-weight: 600; color: var(--gray-800); }
    .muted { display: block; margin: 0; color: var(--gray-500); font-size: 12px; line-height: 1.5; }
    .quick { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 14px; }
    .row { display: grid; grid-template-columns: minmax(0, 1fr) 200px; align-items: center; gap: 16px; padding-bottom: 10px; border-bottom: 1px solid var(--gray-100); font-size: 14px; }
    .row b { font-weight: 600; color: var(--gray-800); }
    .row select { width: 100%; }
    .actions { display: flex; justify-content: flex-end; }
    @media (max-width: 767px) {
      .row { grid-template-columns: minmax(0, 1fr); gap: 8px; }
      .quick .btn, .actions .btn { width: 100%; justify-content: center; }
    }
  `],
})
export class AiAssistantsSettingsComponent implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly http = inject(HttpClient);
  private readonly toast = inject(ToastService);
  private readonly transloco = inject(TranslocoService);
  private readonly api = `${environment.apiUrl}/crm/mcp/settings`;

  readonly levels = LEVELS;
  readonly modules = (Object.keys(LEVELS) as AssistantModule[])
    .filter(module => module !== 'projects' || this.auth.hasFeature('projects'));
  readonly access = signal<AssistantAccess | null>(null);
  readonly loadError = signal<string | null>(null);
  readonly saveError = signal<string | null>(null);
  readonly isModuleMissing = signal(false);
  readonly isSaving = signal(false);

  ngOnInit(): void {
    this.http.get<{ access: AssistantAccess }>(this.api).subscribe({
      next: ({ access }) => this.access.set(access),
      error: error => this.loadError.set(describeHttpError(error, this.transloco)),
    });
  }

  setLevel(module: AssistantModule, level: AccessLevel): void {
    this.access.update(current => current && { ...current, [module]: level });
    this.isModuleMissing.set(false);
  }

  /** A module without this level gets its highest one (documents are read-only). */
  setAll(level: AccessLevel): void {
    for (const module of this.modules) {
      const levels: readonly AccessLevel[] = LEVELS[module];
      this.setLevel(module, levels.includes(level) ? level : levels[levels.length - 1]);
    }
  }

  save(event: Event): void {
    event.preventDefault();
    this.isModuleMissing.set(Object.values(this.access() ?? {}).every(level => level === 'none'));
    if (this.isModuleMissing()) return;
    this.saveError.set(null);
    this.isSaving.set(true);
    this.http.put<{ access: AssistantAccess }>(this.api, { access: this.access() }, { context: new HttpContext().set(SHOWS_OWN_ERROR, true) }).subscribe({
      next: ({ access }) => {
        this.isSaving.set(false);
        this.access.set(access);
        this.toast.success(this.transloco.translate('admin.settings.aiAssistants.saved'));
      },
      error: error => {
        this.isSaving.set(false);
        this.saveError.set(describeHttpError(error, this.transloco));
      },
    });
  }
}
