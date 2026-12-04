import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { HttpClient, HttpContext } from '@angular/common/http';
import { TranslocoDirective, TranslocoPipe, TranslocoService, provideTranslocoScope } from '@jsverse/transloco';
import { environment } from '../../../../environments/environment';
import { SHOWS_OWN_ERROR, describeHttpError } from '../../../core/services/http-error-message';
import { ToastService } from '../../../core/services/toast.service';

const MODULES = ['leads', 'partners', 'calendar'] as const;
const ACCESS_LEVELS = ['read', 'write'] as const;

type AssistantModule = typeof MODULES[number];

interface AssistantSettings {
  access_level: typeof ACCESS_LEVELS[number];
  modules: AssistantModule[];
}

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
  } @else if (settings(); as current) {
    <form class="card assistants" (submit)="save($event)">
      <h2><i class="ei ei-bot"></i> {{ t('title') }}</h2>
      <p class="muted">{{ t('lead') }}</p>

      <fieldset>
        <legend>{{ t('accessTitle') }}</legend>
        @for (level of accessLevels; track level) {
          <label class="option">
            <input type="radio" name="access" [checked]="current.access_level === level" (change)="change({ access_level: level })">
            <span><b>{{ t('access.' + level) }}</b><span class="muted">{{ t('accessHint.' + level) }}</span></span>
          </label>
        }
      </fieldset>

      <fieldset>
        <legend>{{ t('modulesTitle') }} <span class="req">*</span></legend>
        @for (module of modules; track module) {
          <label class="option">
            <input type="checkbox" [checked]="current.modules.includes(module)" (change)="toggleModule(module)">
            <span><b>{{ t('modules.' + module) }}</b><span class="muted">{{ t('modulesHint.' + module) }}</span></span>
          </label>
        }
        @if (isModuleMissing()) { <span class="ferr" role="alert">{{ t('modulesRequired') }}</span> }
      </fieldset>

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
    .option { display: flex; align-items: flex-start; gap: 8px; font-size: 14px; cursor: pointer; }
    .option b { font-weight: 600; color: var(--gray-800); }
    .option input { margin: 2px 0 0; }
    .actions { display: flex; justify-content: flex-end; }
  `],
})
export class AiAssistantsSettingsComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly toast = inject(ToastService);
  private readonly transloco = inject(TranslocoService);
  private readonly api = `${environment.apiUrl}/crm/mcp/settings`;

  readonly modules = MODULES;
  readonly accessLevels = ACCESS_LEVELS;
  readonly settings = signal<AssistantSettings | null>(null);
  readonly loadError = signal<string | null>(null);
  readonly saveError = signal<string | null>(null);
  readonly isModuleMissing = signal(false);
  readonly isSaving = signal(false);

  ngOnInit(): void {
    this.http.get<AssistantSettings>(this.api).subscribe({
      next: settings => this.settings.set(settings),
      error: error => this.loadError.set(describeHttpError(error, this.transloco)),
    });
  }

  change(patch: Partial<AssistantSettings>): void {
    this.settings.update(current => current && { ...current, ...patch });
  }

  toggleModule(module: AssistantModule): void {
    const selected = this.settings()?.modules ?? [];
    this.change({ modules: selected.includes(module) ? selected.filter(name => name !== module) : [...selected, module] });
    this.isModuleMissing.set(false);
  }

  save(event: Event): void {
    event.preventDefault();
    this.isModuleMissing.set(!this.settings()?.modules.length);
    if (this.isModuleMissing()) return;
    this.saveError.set(null);
    this.isSaving.set(true);
    this.http.put<AssistantSettings>(this.api, this.settings(), { context: new HttpContext().set(SHOWS_OWN_ERROR, true) }).subscribe({
      next: settings => {
        this.isSaving.set(false);
        this.settings.set(settings);
        this.toast.success(this.transloco.translate('admin.settings.aiAssistants.saved'));
      },
      error: error => {
        this.isSaving.set(false);
        this.saveError.set(describeHttpError(error, this.transloco));
      },
    });
  }
}
