import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoDirective, TranslocoService, provideTranslocoScope } from '@jsverse/transloco';
import { GoogleAdsFieldMapping, GoogleAdsLeadsService, GoogleAdsSettings } from '../../../core/services/google-ads-leads.service';
import { CrmApiService, LeadSource } from '../../../core/services/crm-api.service';
import { LeadStagesService } from '../../../core/services/lead-stages.service';
import { ToastService } from '../../../core/services/toast.service';
import { describeHttpError } from '../../../core/services/http-error-message';
import { TenantDefaultLabelPipe } from '../../../core/i18n/tenant-default-label.pipe';
import { GoogleAdsEventsComponent } from './google-ads-events.component';
import { ConfirmService } from '../../../core/services/confirm.service';

type CopiedItem = 'url' | 'key' | null;

/**
 * Leads from Google Ads lead forms (tenant admin). Google posts every form
 * submission to the webhook URL; the key pasted next to it in Google Ads must
 * match the one shown here. Rules: backend services/googleAdsLeadService.js.
 */
@Component({
  selector: 'wt-google-ads-settings',
  standalone: true,
  imports: [FormsModule, TranslocoDirective, TenantDefaultLabelPipe, GoogleAdsEventsComponent],
  providers: [provideTranslocoScope('admin', 'crm')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
<ng-container *transloco="let t; prefix: 'admin.settings.googleAds'">
  @if (loadError()) {
    <div class="card ferr" role="alert">{{ loadError() }}</div>
  } @else if (!settings()) {
    <div class="card">{{ t('loading') }}</div>
  } @else {
    @let current = settings()!;
    <form class="card gads" (ngSubmit)="save()" autocomplete="off">
      <h2><i class="ei ei-target"></i> {{ t('title') }}</h2>
      <p class="gads-muted">{{ t('lead') }}</p>

      <label class="gads-toggle">
        <input type="checkbox" name="enabled" [(ngModel)]="isEnabled">
        <span>{{ t('enabled') }}</span>
      </label>

      <div class="gads-row">
        <div class="gads-fld">
          <label for="gadsOwner">{{ t('owner') }} <span class="req">*</span></label>
          <select id="gadsOwner" name="owner" class="fsel" [(ngModel)]="ownerId" [class.fi-err]="isOwnerMissing()">
            <option value="">{{ t('ownerPlaceholder') }}</option>
            @for (owner of current.owners; track owner.id) { <option [value]="owner.id">{{ owner.name }}</option> }
          </select>
          @if (isOwnerMissing()) { <span class="ferr">{{ t('ownerRequired') }}</span> }
          <span class="gads-muted">{{ t('ownerHint') }}</span>
        </div>
        <div class="gads-fld">
          <label for="gadsSource">{{ t('source') }}</label>
          <select id="gadsSource" name="source" class="fsel" [(ngModel)]="leadSource">
            <option value="">{{ t('sourceDefault') }}</option>
            @for (source of leadSources(); track source.value) { <option [value]="source.value">{{ source.label }}</option> }
          </select>
        </div>
      </div>

      <div class="gads-row">
        <div class="gads-fld">
          <label for="gadsStage">{{ t('stage') }}</label>
          <select id="gadsStage" name="stage" class="fsel" [(ngModel)]="entryStage">
            <option value="">{{ t('stageDefault') }}</option>
            @for (stage of current.stages; track stage.key) { <option [value]="stage.key">{{ stageLabel(stage.key) }}</option> }
          </select>
        </div>
        <div class="gads-fld">
          <label for="gadsHours">{{ t('followUpHours') }}</label>
          <input id="gadsHours" name="hours" type="number" min="0" max="168" step="1" class="fi" [(ngModel)]="followUpHours">
          <span class="gads-muted">{{ t('followUpHint') }}</span>
        </div>
      </div>

      <h3>{{ t('consentTitle') }}</h3>
      <p class="gads-muted">{{ t('consentHint') }}</p>
      <div class="gads-row">
        <div class="gads-fld">
          <label for="gadsConsentColumn">{{ t('consentColumn') }}</label>
          <input id="gadsConsentColumn" name="consentColumn" class="fi" maxlength="200" [(ngModel)]="consentColumn" [placeholder]="t('consentColumnPlaceholder')">
        </div>
        <div class="gads-fld">
          <label for="gadsConsentKey">{{ t('consentType') }}</label>
          <select id="gadsConsentKey" name="consentKey" class="fsel" [(ngModel)]="consentKey">
            <option value="">{{ t('consentNone') }}</option>
            @for (type of current.consent_types; track type.key) { <option [value]="type.key">{{ type.label | tenantLabel:'consentLabels' }}</option> }
          </select>
        </div>
      </div>

      <h3>{{ t('mappingTitle') }}</h3>
      <p class="gads-muted">{{ t('mappingHint') }}</p>
      @if (!current.lead_fields.length) {
        <p class="gads-muted">{{ t('mappingNoFields') }}</p>
      } @else {
        @for (mapping of fieldMappings(); track $index; let index = $index) {
          <div class="gads-map">
            <input class="fi" [name]="'mapColumn' + index" maxlength="200" [ngModel]="mapping.column" (ngModelChange)="updateMapping(index, { column: $event })"
                   [placeholder]="t('mappingColumn')" [attr.aria-label]="t('mappingColumn')">
            <span aria-hidden="true">→</span>
            <select class="fsel" [name]="'mapField' + index" [ngModel]="mapping.field_id" (ngModelChange)="updateMapping(index, { field_id: $event })" [attr.aria-label]="t('mappingField')">
              <option value="">{{ t('mappingField') }}</option>
              @for (field of current.lead_fields; track field.id) { <option [value]="field.id">{{ field.name }}</option> }
            </select>
            <button type="button" class="btn btn-d btn-sm" (click)="removeMapping(index)"><i class="ei ei-trash"></i> {{ t('remove') }}</button>
          </div>
        }
        <button type="button" class="btn btn-g btn-sm" (click)="addMapping()"><i class="ei ei-plus"></i> {{ t('mappingAdd') }}</button>
      }

      @if (saveError()) { <div class="ferr" role="alert">{{ saveError() }}</div> }
      <div class="gads-actions">
        <button type="submit" class="btn btn-p" [disabled]="isSaving()"><i class="ei ei-save"></i> {{ t(isSaving() ? 'saving' : 'save') }}</button>
      </div>
    </form>

    <section class="card gads">
      <h2><i class="ei ei-link"></i> {{ t('connectionTitle') }}</h2>
      <ol class="gads-steps">
        <li>{{ t('steps.one') }}</li>
        <li>{{ t('steps.two') }}</li>
        <li>{{ t('steps.three') }}</li>
        <li>{{ t('steps.four') }}</li>
      </ol>
      <div class="gads-fld">
        <label for="gadsUrl">{{ t('webhookUrl') }}</label>
        <div class="gads-secret">
          <input id="gadsUrl" class="fi gads-mono" readonly [value]="current.webhook_url" (focus)="$any($event.target).select()">
          <button type="button" class="btn btn-g btn-sm" (click)="copy('url', current.webhook_url)">
            <i class="ei" [class.ei-check]="copied() === 'url'" [class.ei-clipboard]="copied() !== 'url'"></i> {{ t(copied() === 'url' ? 'copied' : 'copy') }}</button>
          <button type="button" class="btn btn-d btn-sm" (click)="regenerate('token')"><i class="ei ei-refresh"></i> {{ t('regenerate') }}</button>
        </div>
      </div>
      <div class="gads-fld">
        <label for="gadsKey">{{ t('googleKey') }}</label>
        <div class="gads-secret">
          <input id="gadsKey" class="fi gads-mono" readonly [type]="googleKey() ? 'text' : 'password'" [value]="googleKey() || '••••••••••••'">
          @if (googleKey()) {
            <button type="button" class="btn btn-g btn-sm" (click)="copy('key', googleKey()!)">
              <i class="ei" [class.ei-check]="copied() === 'key'" [class.ei-clipboard]="copied() !== 'key'"></i> {{ t(copied() === 'key' ? 'copied' : 'copy') }}</button>
          } @else {
            <button type="button" class="btn btn-g btn-sm" (click)="revealKey()"><i class="ei ei-eye"></i> {{ t('show') }}</button>
          }
          <button type="button" class="btn btn-d btn-sm" (click)="regenerate('key')"><i class="ei ei-refresh"></i> {{ t('regenerate') }}</button>
        </div>
        <span class="gads-muted">{{ t('regenerateHint') }}</span>
      </div>
    </section>

    <wt-google-ads-events />
  }
</ng-container>
  `,
  styles: [`
    :host { display: flex; flex-direction: column; gap: 16px; }
    .gads { display: flex; flex-direction: column; gap: 12px; padding: 20px; }
    .gads h2 { display: flex; align-items: center; gap: 8px; margin: 0; font-size: 16px; }
    .gads h3 { margin: 8px 0 0; font-size: 14px; }
    .gads-muted { margin: 0; color: var(--gray-500); font-size: 12px; }
    .gads-row { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 12px; }
    .gads-fld { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
    .gads-fld label { font-size: 12px; font-weight: 600; color: var(--gray-700); }
    .gads-toggle { display: flex; align-items: center; gap: 8px; font-weight: 600; cursor: pointer; }
    .gads-map { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr) auto; align-items: center; gap: 8px; }
    .gads-secret { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .gads-secret .fi { flex: 1 1 320px; min-width: 0; }
    .gads-mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
    .gads-steps { margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 4px; font-size: 14px; }
    .gads-actions { display: flex; justify-content: flex-end; }
  `],
})
export class GoogleAdsSettingsComponent implements OnInit {
  private readonly api = inject(GoogleAdsLeadsService);
  private readonly confirmDialog = inject(ConfirmService);
  private readonly crmApi = inject(CrmApiService);
  private readonly stages = inject(LeadStagesService);
  private readonly toast = inject(ToastService);
  private readonly transloco = inject(TranslocoService);

  readonly settings = signal<GoogleAdsSettings | null>(null);
  readonly leadSources = signal<LeadSource[]>([]);
  readonly fieldMappings = signal<GoogleAdsFieldMapping[]>([]);
  readonly loadError = signal<string | null>(null);
  readonly saveError = signal<string | null>(null);
  readonly isSaving = signal(false);
  readonly isOwnerMissing = signal(false);
  readonly googleKey = signal<string | null>(null);
  readonly copied = signal<CopiedItem>(null);

  isEnabled = false;
  ownerId = '';
  leadSource = '';
  entryStage = '';
  followUpHours = 2;
  consentColumn = '';
  consentKey = '';

  ngOnInit(): void {
    this.api.getSettings().subscribe({
      next: settings => this.apply(settings),
      error: error => this.loadError.set(describeHttpError(error, this.transloco)),
    });
    this.crmApi.getLeadSources().subscribe({ next: sources => this.leadSources.set(sources), error: () => this.leadSources.set([]) });
  }

  stageLabel(key: string): string {
    return this.stages.label(key);
  }

  addMapping(): void {
    this.fieldMappings.update(list => [...list, { column: '', field_id: '' }]);
  }

  updateMapping(index: number, change: Partial<GoogleAdsFieldMapping>): void {
    this.fieldMappings.update(list => list.map((item, i) => (i === index ? { ...item, ...change } : item)));
  }

  removeMapping(index: number): void {
    this.fieldMappings.update(list => list.filter((_, i) => i !== index));
  }

  save(): void {
    this.isOwnerMissing.set(this.isEnabled && !this.ownerId);
    if (this.isOwnerMissing()) return;
    this.saveError.set(null);
    this.isSaving.set(true);
    this.api.saveSettings({
      is_enabled: this.isEnabled,
      default_owner_id: this.ownerId || null,
      lead_source: this.leadSource || null,
      entry_stage: this.entryStage || null,
      follow_up_hours: Number(this.followUpHours) || 0,
      consent_column: this.consentColumn.trim() || null,
      consent_key: this.consentKey || null,
      field_mappings: this.fieldMappings().filter(mapping => mapping.column.trim() && mapping.field_id),
    }).subscribe({
      next: settings => {
        this.isSaving.set(false);
        this.apply(settings);
        this.toast.success(this.text('saved'));
      },
      error: error => {
        this.isSaving.set(false);
        this.saveError.set(describeHttpError(error, this.transloco));
      },
    });
  }

  revealKey(): void {
    this.api.revealKey().subscribe(({ google_key }) => this.googleKey.set(google_key));
  }

  regenerate(kind: 'token' | 'key'): void {
    this.confirmDialog.ask(this.text(kind === 'token' ? 'regenerateUrlConfirm' : 'regenerateKeyConfirm'), { danger: true }).then(ok => {
      if (!ok) return;
      this.api.regenerate(kind).subscribe(settings => {
        this.apply(settings);
        this.googleKey.set(null);
        this.toast.success(this.text('regenerated'));
      });
    });
  }

  copy(item: Exclude<CopiedItem, null>, value: string): void {
    navigator.clipboard.writeText(value).then(() => {
      this.copied.set(item);
      setTimeout(() => this.copied.set(null), 2000);
    });
  }

  private apply(settings: GoogleAdsSettings): void {
    this.settings.set(settings);
    this.isEnabled = settings.is_enabled;
    this.ownerId = settings.default_owner_id ?? '';
    this.leadSource = settings.lead_source ?? '';
    this.entryStage = settings.entry_stage ?? '';
    this.followUpHours = settings.follow_up_hours;
    this.consentColumn = settings.consent_column ?? '';
    this.consentKey = settings.consent_key ?? '';
    this.fieldMappings.set(settings.field_mappings.map(mapping => ({ ...mapping })));
  }

  private text(key: string): string {
    return this.transloco.translate(`admin.settings.googleAds.${key}`);
  }
}
