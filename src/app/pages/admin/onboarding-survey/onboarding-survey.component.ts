import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { TranslocoDirective, TranslocoService, provideTranslocoScope } from '@jsverse/transloco';
import { ToastService } from '../../../core/services/toast.service';
import { environment } from '../../../../environments/environment';
import {
  OnboardingSurveyResponse, SurveyAnswers, SurveyField, SurveySection,
  visibleSurveyFields, visibleSurveySections,
} from './onboarding-survey.schema';
import { localizedApiErrorMessage } from '../../../core/services/api-error.util';

const SURVEY_URL = `${environment.apiUrl}/admin/onboarding-survey`;

@Component({
  selector: 'app-onboarding-survey',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, TranslocoDirective],
  providers: [provideTranslocoScope('admin')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ng-container *transloco="let t; prefix: 'admin'">
    <div id="topbar">
      <span class="page-title">{{ t('onboardingSurvey.page.title') }}</span>
      @if (status() === 'submitted') {
        <span class="status-badge status-submitted">{{ t('onboardingSurvey.page.statusSubmitted', { date: (submittedAt() | date:'dd.MM.yyyy HH:mm') }) }}</span>
      } @else if (status() === 'draft') {
        <span class="status-badge status-draft">{{ t('onboardingSurvey.page.statusDraft') }}</span>
      }
      <span class="tsp"></span>
      <a class="btn btn-g" routerLink="/admin/settings">← {{ t('onboardingSurvey.page.backToSettings') }}</a>
      <button class="btn btn-g" [disabled]="isSaving() || isLoading()" (click)="save(false)">{{ t('onboardingSurvey.page.saveDraft') }}</button>
      <button class="btn btn-p" [disabled]="isSaving() || isLoading()" (click)="save(true)">
        {{ status() === 'submitted' ? t('onboardingSurvey.page.resubmit') : t('onboardingSurvey.page.submit') }}
      </button>
    </div>

    <div id="content">
      @if (isLoading()) {
        <div class="loading-overlay"><div class="spinner"></div></div>
      } @else {
        <div class="survey">
          <div class="survey-intro">
            {{ t('onboardingSurvey.page.intro.howItWorks') }}
            {{ t('onboardingSurvey.page.intro.requiredBefore') }} <span class="req">*</span> {{ t('onboardingSurvey.page.intro.requiredAfter') }}
            {{ t('onboardingSurvey.page.intro.secrets') }}
          </div>

          @if (missingRequiredLabelKeys().length > 0) {
            <div class="survey-errors">
              <strong>{{ t('onboardingSurvey.page.missingRequiredTitle') }}</strong>
              <ul>
                @for (labelKey of missingRequiredLabelKeys(); track labelKey) { <li>{{ t(labelKey) }}</li> }
              </ul>
            </div>
          }

          @for (section of visibleSections(); track section.id) {
            <div class="card survey-section">
              <h2 class="survey-section-title">{{ t(section.titleKey) }}</h2>
              @if (section.introKey) { <p class="survey-section-intro">{{ t(section.introKey) }}</p> }

              @for (field of visibleFields(section); track field.key) {
                <div class="fg survey-field">
                  <label class="fl" [attr.for]="field.key">
                    {{ t(field.labelKey) }} @if (field.isRequired) { <span class="req">*</span> }
                  </label>

                  @switch (field.type) {
                    @case ('textarea') {
                      <textarea class="fta" rows="4" [id]="field.key" [placeholder]="field.placeholderKey ? t(field.placeholderKey) : ''"
                                [(ngModel)]="answers[field.key]"></textarea>
                    }
                    @case ('select') {
                      <select class="fsel" [id]="field.key" [(ngModel)]="answers[field.key]">
                        <option value="">{{ t('onboardingSurvey.page.choose') }}</option>
                        @for (option of field.options; track option.value) {
                          <option [value]="option.value">{{ t(option.labelKey) }}</option>
                        }
                      </select>
                    }
                    @case ('checkboxes') {
                      <div class="survey-options">
                        @for (option of field.options; track option.value) {
                          <label class="survey-option">
                            <input type="checkbox" [checked]="isOptionSelected(field.key, option.value)"
                                   (change)="toggleOption(field.key, option.value)">
                            <span>
                              {{ t(option.labelKey) }}
                              @if (option.hintKey) { <span class="survey-option-hint">{{ t(option.hintKey) }}</span> }
                            </span>
                          </label>
                        }
                      </div>
                    }
                    @case ('secret') {
                      <input class="fi" type="password" autocomplete="new-password" [id]="field.key"
                             [placeholder]="isSecretSaved(field.key) ? '•••••••• ' + t('onboardingSurvey.page.secretSavedPlaceholder') : ''"
                             [(ngModel)]="secrets[field.key]">
                    }
                    @default {
                      <input class="fi" [type]="field.type" [id]="field.key" [placeholder]="field.placeholderKey ? t(field.placeholderKey) : ''"
                             [(ngModel)]="answers[field.key]">
                    }
                  }

                  @if (field.hintKey) { <span class="survey-hint">{{ t(field.hintKey) }}</span> }
                </div>
              }
            </div>
          }
        </div>
      }
    </div>
    </ng-container>
  `,
  styles: [`
    #topbar { height:60px;background:var(--surface);border-bottom:1px solid var(--gray-200);display:flex;align-items:center;gap:8px;padding:0 24px;flex-shrink:0; }
    .page-title { font-family:'Sora',sans-serif;font-size:18px;font-weight:700;color:var(--gray-900); }
    .tsp { flex:1; }
    #content { flex:1;overflow-y:auto;padding:24px; }
    @media (max-width: 767px) { #topbar .page-title { flex: 1 1 100%; } }
    .survey { max-width: 820px; }
    .survey-intro {
      background: color-mix(in srgb, #eff6ff var(--tint-mix), var(--surface)); border: 1px solid color-mix(in srgb, #bfdbfe var(--tint-mix), var(--surface)); border-radius: 10px;
      padding: 12px 16px; margin-bottom: 16px; font-size: 14px; color: oklch(from #1d4ed8 max(l, var(--text-min-l)) c h); line-height: 1.55;
    }
    .survey-errors {
      background: var(--gray-50); border: 1px solid color-mix(in srgb, #fecaca var(--tint-mix), var(--surface)); border-radius: 10px;
      padding: 12px 16px; margin-bottom: 16px; font-size: 14px; color: oklch(from #b91c1c max(l, var(--text-min-l)) c h);
    }
    .survey-errors ul { margin: 8px 0 0; padding-left: 20px; }
    .survey-section { padding: 20px 24px; margin-bottom: 16px; }
    .survey-section-title { font-family: 'Sora', sans-serif; font-size: 16px; font-weight: 700; color: var(--gray-900); margin: 0 0 4px; }
    .survey-section-intro { font-size: 12px; color: var(--gray-500); margin: 0 0 16px; line-height: 1.5; }
    .survey-field { margin-top: 16px; }
    .survey-hint { font-size: 12px; color: var(--gray-400); line-height: 1.45; }
    .survey-options { display: flex; flex-direction: column; gap: 8px; }
    .survey-option { display: flex; align-items: flex-start; gap: 8px; font-size: 14px; color: var(--gray-700); cursor: pointer; }
    .survey-option input { margin-top: 4px; }
    .survey-option-hint { display: block; font-size: 12px; color: var(--gray-400); }
    .req { color: oklch(from #dc2626 max(l, var(--text-min-l)) c h); }
    .status-badge { margin-left: 12px; padding: 2px 10px; border-radius: 99px; font-size: 12px; font-weight: 500; }
    .status-submitted { background: color-mix(in srgb, #dcfce7 var(--tint-mix), var(--surface)); color: oklch(from #16a34a max(l, var(--text-min-l)) c h); }
    .status-draft { background: var(--gray-100); color: var(--gray-600); }
  `],
})
export class OnboardingSurveyComponent implements OnInit {
  private http  = inject(HttpClient);
  private toast = inject(ToastService);
  private transloco = inject(TranslocoService);

  isLoading = signal(true);
  isSaving  = signal(false);
  status    = signal<OnboardingSurveyResponse['status']>('not_started');
  submittedAt = signal<string | null>(null);
  savedSecretKeys = signal<string[]>([]);
  missingRequiredLabelKeys = signal<string[]>([]);

  answers: SurveyAnswers = {};
  secrets: Record<string, string> = {};

  ngOnInit(): void {
    this.http.get<OnboardingSurveyResponse>(SURVEY_URL).subscribe({
      next: survey => { this.applySurvey(survey); this.isLoading.set(false); },
      error: () => { this.toast.error(this.transloco.translate('admin.onboardingSurvey.page.loadFailed')); this.isLoading.set(false); },
    });
  }

  visibleSections(): SurveySection[] { return visibleSurveySections(this.answers); }
  visibleFields(section: SurveySection): SurveyField[] { return visibleSurveyFields(section, this.answers); }

  isSecretSaved(key: string): boolean { return this.savedSecretKeys().includes(key); }

  isOptionSelected(key: string, value: string): boolean {
    const selected = this.answers[key];
    return Array.isArray(selected) && selected.includes(value);
  }

  toggleOption(key: string, value: string): void {
    const selected = Array.isArray(this.answers[key]) ? this.answers[key] as string[] : [];
    this.answers[key] = selected.includes(value)
      ? selected.filter(item => item !== value)
      : [...selected, value];
  }

  save(isSubmit: boolean): void {
    if (isSubmit) {
      const missing = this.findMissingRequiredLabelKeys();
      this.missingRequiredLabelKeys.set(missing);
      if (missing.length > 0) {
        this.toast.error(this.transloco.translate('admin.onboardingSurvey.page.fillRequired'));
        document.getElementById('content')?.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
    }

    this.isSaving.set(true);
    const body = { answers: this.answersForVisibleFields(), secrets: this.secrets };
    const request = isSubmit
      ? this.http.post<OnboardingSurveyResponse>(`${SURVEY_URL}/submit`, body)
      : this.http.put<OnboardingSurveyResponse>(SURVEY_URL, body);

    request.subscribe({
      next: survey => {
        this.applySurvey(survey);
        this.isSaving.set(false);
        this.toast.success(isSubmit ? this.transloco.translate('admin.onboardingSurvey.page.submitted') : this.transloco.translate('admin.onboardingSurvey.page.draftSaved'));
      },
      error: err => { this.isSaving.set(false); this.toast.error(localizedApiErrorMessage(err?.error?.error, this.transloco) ?? this.transloco.translate('admin.onboardingSurvey.page.saveFailed')); },
    });
  }

  private applySurvey(survey: OnboardingSurveyResponse): void {
    this.answers = { ...survey.answers };
    this.secrets = {};
    this.status.set(survey.status);
    this.submittedAt.set(survey.submitted_at);
    this.savedSecretKeys.set(survey.configured_secret_keys);
  }

  // Answers to questions that are no longer shown (e.g. a module was
  // unticked) are dropped, so super admins never act on a stale answer.
  // Number inputs yield numbers; the backend stores text only.
  private answersForVisibleFields(): SurveyAnswers {
    const visibleAnswers: SurveyAnswers = {};
    for (const section of this.visibleSections()) {
      for (const field of this.visibleFields(section)) {
        const value = this.answers[field.key];
        if (field.type === 'secret' || value === undefined || value === null || value === '') continue;
        visibleAnswers[field.key] = Array.isArray(value) ? value : String(value);
      }
    }
    return visibleAnswers;
  }

  private findMissingRequiredLabelKeys(): string[] {
    const answered = this.answersForVisibleFields();
    return this.visibleSections()
      .flatMap(section => this.visibleFields(section))
      .filter(field => field.isRequired && !(answered[field.key]?.length))
      .map(field => field.labelKey);
  }
}
