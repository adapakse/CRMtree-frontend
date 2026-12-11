import { Component, inject, signal, OnInit, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { TranslocoDirective, TranslocoPipe, TranslocoService, provideTranslocoScope } from '@jsverse/transloco';
import { FormErrorSummaryComponent } from '../../../shared/forms/form-error-summary.component';
import { LocaleService } from '../../../core/i18n/locale.service';
import { AppSettingsService, AppSettingsMeta, LeadStageConfig } from '../../../core/services/app-settings.service';
import { LeadStagesService } from '../../../core/services/lead-stages.service';
import { ToastService } from '../../../core/services/toast.service';
import { AiConfigService, AiConfig, AiProviderOption, AiPurpose } from '../../../core/services/ai-config.service';
import { AuthService } from '../../../core/auth/auth.service';
import { ProjectSettingsComponent } from '../project-settings/project-settings.component';
import { GoogleAdsSettingsComponent } from './google-ads-settings.component';
import { InboxSettingsComponent } from './inbox-settings.component';
import { AiAssistantsSettingsComponent } from './ai-assistants-settings.component';
import { TenantFieldsEditorComponent } from './tenant-fields-editor.component';
import { AiPurposeRowComponent, SavedProvider } from './ai-purpose-row.component';
import {
  TenantFieldDefinitions, TenantFieldsService,
} from '../../../core/services/tenant-fields.service';
import { LanguagePickerComponent } from '../../../shared/components/language-picker/language-picker.component';
import { environment } from '../../../../environments/environment';
import { Tenant } from '../../../core/models/models';
import { localizedApiErrorMessage } from '../../../core/services/api-error.util';
import { TenantDefaultLabels } from '../../../core/i18n/tenant-default-label.pipe';
import { TenantDictionary } from '../../../core/i18n/tenant-default-labels';

interface SettingField {
  key: string;
  label: string;
  description: string;
  value_type: 'number' | 'boolean' | 'string' | 'json';
  category: string;
  updated_at: string;
  updated_by_name: string | null;
  draft: string;
  dirty: boolean;
  error: string;
}

// Zakładki
type Tab = 'global' | 'crm' | 'documents' | 'users' | 'onboarding' | 'tooltips' | 'icp' | 'projects' | 'googleAds' | 'aiAssistants';

// Klucz, pod którym etapy leada były słownikiem w app_settings. Został tu już
// tylko po to, żeby karta etapów stała w zakładce CRM w tej samej kolejności co
// dawniej (i co w worktrips-doc) — same dane siedzą w tenant_lead_stages.
const LEAD_STAGES_CARD_SORT_KEY = 'crm_lead_stages';

/**
 * Edytowalny wiersz etapu leada. `stage` to stan zapisany, `label` to wersja
 * robocza w polu — dirty wynika z ich porównania (ten sam wzorzec co IcpRow
 * niżej). `label` pusty = wróć do wbudowanego tłumaczenia tego etapu.
 * Prawdopodobieństwo wygranej celowo NIE jest tu edytowalne — patrz
 * leadStageService.js, backend wylicza je z pozycji etapu w lejku.
 */
interface LeadStageRow {
  stage: LeadStageConfig;
  label: string;
}

// Dynamic ICP config per tenant. `key` is immutable once created — editable
// only through `label`; the backend rejects any attempt to change `key`, so
// the form never sends it. `requires_any_of` holds OTHER signals' `id` (not
// `key`) — an internal backend relationship, never edited from this tab
// directly (V1: managed only via the API, not a dependency picker).
interface IcpSignal {
  id: string;
  key: string;
  label: string;
  ai_definition: string;
  short_description: string | null;
  points: number;
  tier: string | null;
  active: boolean;
  sort_order: number;
  requires_any_of: string[] | null;
}

interface IcpConfig {
  // qualification_threshold: read-only here — the single editable source is
  // app_settings.prospect_lead_min_score (zakładka "Parametry biznesowe CRM"),
  // frozen into this snapshot only for historical explainability.
  qualification_threshold: number;
  // config_revision: concurrency token dla LIVE edycji (tenant_icp_signals),
  // niezależny od current_version/current_version_id — te dwa liczniki celowo
  // się rozjeżdżają: LIVE może być chwilowo invalid bez ruszania opublikowanej
  // wersji, którą realnie używa enrichment. Patrz tenantIcpConfigService.js.
  config_revision: number;
  current_version_id: string | null;
  current_version: number | null;
  // Kto i kiedy opublikował wersję, której realnie używa enrichment. Autor może
  // być null — created_by ma ON DELETE SET NULL, wersja przeżywa usunięcie usera.
  current_version_published_at: string | null;
  current_version_author: string | null;
  is_default: boolean;
  signals: IcpSignal[];
  signals_sum: number;
  signals_max: number;
  is_valid: boolean;
  final_max_score: number;
}

// One list row = one persisted signal. Only points/active are quick-editable
// inline (number field + toggle right on the list); name and the full "jak
// rozpoznać ten sygnał" text only change through the edit modal
// (icpModalDraft below). Dirty state is derived (isIcpRowDirty).
interface IcpRow {
  signal: IcpSignal;
  points: number;
  active: boolean;
}

// Draft bound to the edit modal — plain-mutable-object + ngModel.
interface IcpModalDraft {
  label: string;
  ai_definition: string;
  short_description: string;
  points: number;
  active: boolean;
}

// Katalog tooltip-slotów: klucz techniczny → ekran + label (widoczne dla admina)
// `screen` and `labelKey` are translation keys under `admin.settings.tooltips.screens` / `.catalog`.
interface TooltipCatalogEntry { key: string; screen: string; labelKey: string }

const TOOLTIP_CATALOG: TooltipCatalogEntry[] = [
  // Partner Performance
  { key: 'crm.partners.kpi.gross_turnover',  screen: 'partnerPerformance', labelKey: 'partnersKpiGrossTurnover' },
  { key: 'crm.partners.kpi.revenue',         screen: 'partnerPerformance', labelKey: 'partnersKpiRevenue' },
  { key: 'crm.partners.kpi.fees',            screen: 'partnerPerformance', labelKey: 'partnersKpiFees' },
  { key: 'crm.partners.kpi.transactions',    screen: 'partnerPerformance', labelKey: 'partnersKpiTransactions' },
  { key: 'crm.partners.kpi.active_partners', screen: 'partnerPerformance', labelKey: 'partnersKpiActivePartners' },
  { key: 'crm.partners.scorecard.health',    screen: 'partnerPerformance', labelKey: 'partnersScorecardHealth' },
  // Raporty sprzedaży – KPI
  { key: 'crm.leads.kpi.pipeline',  screen: 'salesReports', labelKey: 'leadsKpiPipeline' },
  { key: 'crm.leads.kpi.won',       screen: 'salesReports', labelKey: 'leadsKpiWon' },
  { key: 'crm.leads.kpi.win_rate',  screen: 'salesReports', labelKey: 'leadsKpiWinRate' },
  { key: 'crm.leads.kpi.avg_cycle', screen: 'salesReports', labelKey: 'leadsKpiAvgCycle' },
  { key: 'crm.leads.kpi.budget',    screen: 'salesReports', labelKey: 'leadsKpiBudget' },
  // Raporty sprzedaży – Lejek
  { key: 'crm.leads.funnel.title',       screen: 'salesReports', labelKey: 'leadsFunnelTitle' },
  { key: 'crm.leads.funnel.pct',         screen: 'salesReports', labelKey: 'leadsFunnelPct' },
  { key: 'crm.leads.funnel.conversion',  screen: 'salesReports', labelKey: 'leadsFunnelConversion' },
  { key: 'crm.leads.funnel.avg_won',     screen: 'salesReports', labelKey: 'leadsFunnelAvgWon' },
  { key: 'crm.leads.funnel.active',      screen: 'salesReports', labelKey: 'leadsFunnelActive' },
  { key: 'crm.leads.funnel.hot',         screen: 'salesReports', labelKey: 'leadsFunnelHot' },
  // Raporty sprzedaży – Trend miesięczny
  { key: 'crm.leads.trend.title',        screen: 'salesReports', labelKey: 'leadsTrendTitle' },
  // Raporty sprzedaży – Wyniki handlowców
  { key: 'crm.leads.reps.title',         screen: 'salesReports', labelKey: 'leadsRepsTitle' },
  { key: 'crm.leads.reps.col.leads',     screen: 'salesReports', labelKey: 'leadsRepsColLeads' },
  { key: 'crm.leads.reps.col.pipeline',  screen: 'salesReports', labelKey: 'leadsRepsColPipeline' },
  { key: 'crm.leads.reps.col.won',       screen: 'salesReports', labelKey: 'leadsRepsColWon' },
  { key: 'crm.leads.reps.col.win_rate',  screen: 'salesReports', labelKey: 'leadsRepsColWinRate' },
  { key: 'crm.leads.reps.col.progress',  screen: 'salesReports', labelKey: 'leadsRepsColProgress' },
  // Raporty sprzedaży – Źródła leadów
  { key: 'crm.leads.sources.title',      screen: 'salesReports', labelKey: 'leadsSourcesTitle' },
  { key: 'crm.leads.sources.quality',    screen: 'salesReports', labelKey: 'leadsSourcesQuality' },
  // Raporty sprzedaży – Czas w etapie
  { key: 'crm.leads.velocity.title',     screen: 'salesReports', labelKey: 'leadsVelocityTitle' },
  // Raporty sprzedaży – Powody przegranej
  { key: 'crm.leads.lost.title',         screen: 'salesReports', labelKey: 'leadsLostTitle' },
  // Sales Dashboard – KPI
  { key: 'crm.sales.kpi.new_contacts',   screen: 'salesDashboard', labelKey: 'salesKpiNewContacts' },
  { key: 'crm.sales.kpi.new_companies',  screen: 'salesDashboard', labelKey: 'salesKpiNewCompanies' },
  { key: 'crm.sales.kpi.new_leads',      screen: 'salesDashboard', labelKey: 'salesKpiNewLeads' },
  { key: 'crm.sales.kpi.pipeline_value', screen: 'salesDashboard', labelKey: 'salesKpiPipelineValue' },
  { key: 'crm.sales.kpi.won',            screen: 'salesDashboard', labelKey: 'salesKpiWon' },
  // Sales Dashboard – Panele
  { key: 'crm.sales.pipeline',           screen: 'salesDashboard', labelKey: 'salesPipeline' },
  { key: 'crm.sales.chart',              screen: 'salesDashboard', labelKey: 'salesChart' },
  { key: 'crm.sales.tasks',              screen: 'salesDashboard', labelKey: 'salesTasks' },
  { key: 'crm.sales.recent_leads',       screen: 'salesDashboard', labelKey: 'salesRecentLeads' },
  { key: 'crm.sales.activity',           screen: 'salesDashboard', labelKey: 'salesActivity' },
];

// Kategorie globalnej aplikacji
const GLOBAL_CATEGORIES = ['documents', 'workflow', 'general'];
// Klucze słownikowe dokumentów - pokazywane tylko w zakładce 'Słowniki dokumentów'
const DOC_DICT_KEYS = ['doc_types', 'doc_statuses', 'doc_gdpr_types', 'doc_payment_statuses', 'doc_entity1_options', 'doc_contract_subjects'];
const CRM_DICT_KEYS = ['onboarding_task_templates', 'crm_lead_sources'];

const CATEGORY_LABELS: Record<string, { labelKey: string; icon: string }> = {
  documents: { labelKey: 'admin.settings.global.categories.documents', icon: '📄' },
  workflow:  { labelKey: 'admin.settings.global.categories.workflow',  icon: '🗂' },
  general:   { labelKey: 'admin.settings.global.categories.general',   icon: '⚙️' },
  crm:       { labelKey: 'admin.settings.global.categories.crm',       icon: '💼' },
};

// Etykiety dla pól json – mapuje klucz → etykiety elementów tablicy
// `group` is the namespace under `admin.settings.itemLabels`; `codes` lists the
// technical values that have a translated label there. Any other value is shown as is.
const COMMISSION_BASIS_CODES = ['nie_dotyczy', 'segmenty', 'rezerwacje', 'progi_obrotowe'];
const JSON_ITEM_LABELS: Record<string, { group: string; codes: string[] }> = {
  crm_product_types: {
    group: 'productTypes',
    codes: ['hotel', 'transport_flight', 'transport_train', 'transport_bus', 'transport_ferry',
            'car_rental', 'transfer', 'travel_insurance', 'visa', 'other'],
  },
  crm_commission_basis_options: { group: 'commissionBasis', codes: COMMISSION_BASIS_CODES },
  // Słowniki leadów i partnerów
  crm_lead_sources: {
    group: 'leadSources',
    codes: ['strona_www', 'polecenie', 'cold_call', 'linkedin', 'targi', 'partner',
            'agent', 'kampania', 'inbound', 'inne'],
  },
  // crm_lead_stages NIE jest już słownikiem app_settings — etapy leada mają
  // własną konfigurację per tenant (zakładka „Etapy leada"). Stary wiersz
  // renderował się tu jako działający edytor, którego nic nie czytało.
  crm_partner_statuses: { group: 'partnerStatuses', codes: ['onboarding', 'active', 'inactive', 'churned'] },
  crm_contact_titles: { group: 'contactTitles', codes: ['Director', 'Manager', 'Specialist', 'Owner', 'Other'] },
  crm_industries: {
    group: 'industries',
    codes: ['Finance', 'Transport', 'Tourism', 'Healthcare', 'Retail', 'Manufacturing', 'Legal', 'Education', 'Other'],
  },
  crm_commission_basis: { group: 'commissionBasis', codes: COMMISSION_BASIS_CODES },
  // Słowniki dokumentów
  doc_types: {
    group: 'documentTypes',
    codes: ['partner_agreement', 'nda', 'it_supplier_agreement', 'employee_agreement', 'invoice'],
  },
  doc_gdpr_types: {
    group: 'gdprTypes',
    codes: ['no_gdpr', 'data_processing_entrustment', 'data_administration'],
  },
  doc_statuses: {
    group: 'documentStatuses',
    codes: ['new', 'being_edited', 'being_approved', 'being_signed', 'signed', 'completed', 'rejected'],
  },
  doc_payment_statuses: {
    group: 'paymentStatuses',
    codes: ['unpaid', 'partially_paid', 'paid', 'overdue'],
  },
};

// Dictionaries whose items are stored as ready text, not as a code: a seeded
// default shows translated next to the stored value (see tenant-default-labels.ts).
const FREE_TEXT_DICTIONARIES: Record<string, TenantDictionary> = {
  crm_hold_reasons: 'holdReasons',
  crm_lost_reasons: 'lostReasons',
  crm_partner_countries: 'countries',
  crm_partner_languages: 'languages',
  doc_contract_subjects: 'contractSubjects',
};

const AI_ASSISTANT_PURPOSE = 'assistant';

@Component({
  selector: 'wt-settings',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, ProjectSettingsComponent, GoogleAdsSettingsComponent, AiAssistantsSettingsComponent, InboxSettingsComponent, TenantFieldsEditorComponent, AiPurposeRowComponent, LanguagePickerComponent, TranslocoDirective, TranslocoPipe, FormErrorSummaryComponent],
  // Zakres `crm` obok `admin`: zakładka „Etapy leada" pokazuje wbudowane nazwy
  // etapów (crm.labels.stages.*) jako podpowiedź w polu nazwy — bez tego
  // placeholder pokazywałby surowy kod etapu.
  providers: [provideTranslocoScope('admin', 'crm')],
  template: `
    <ng-container *transloco="let t; prefix: 'admin'">
    <div id="topbar">
      <span class="page-title">{{ t('settings.title') }}</span>
      <span class="tsp"></span>
      @if (dirty()) {
        <span style="font-size:12px;color: var(--orange-text);font-weight:500;margin-right:8px">
          ● {{ t('settings.topbar.unsavedChanges') }}
        </span>
      }
      <button class="btn btn-p" [disabled]="saving() || !dirty()" [title]="dirty() ? '' : ('form.noChanges' | transloco)" (click)="saveAll()">
        @if (saving()) { {{ t('settings.actions.saving') }} } @else { 💾 {{ t('settings.actions.saveChanges') }} }
      </button>
      <button class="btn btn-g" [disabled]="!dirty()" [title]="dirty() ? '' : ('form.noChanges' | transloco)" (click)="resetDrafts()">
        {{ t('settings.actions.discard') }}
      </button>
    </div>

    <div id="content">
      @if (loading()) {
        <div class="loading-overlay"><div class="spinner"></div></div>
      }

      <div style="max-width:820px">

        <a class="survey-link" routerLink="/admin/onboarding-survey">
          <span style="font-size:18px;flex-shrink:0">📝</span>
          <span>
            <strong>{{ t('settings.survey.title') }}</strong> {{ t('settings.survey.description') }}
          </span>
          <span class="survey-link-cta">{{ t('settings.survey.open') }} →</span>
        </a>

        <!-- Zakładki -->
        <div class="tabs">
          <button class="tab-btn" [class.active]="activeTab() === 'global'" (click)="activeTab.set('global')">
            ⚙️ {{ t('settings.tabs.global') }}
          </button>
          <button class="tab-btn" [class.active]="activeTab() === 'crm'" (click)="activeTab.set('crm'); loadLeadStages()">
            💼 {{ t('settings.tabs.crm') }}
          </button>
          <button class="tab-btn" [class.active]="activeTab() === 'documents'" (click)="activeTab.set('documents')">
            📄 {{ t('settings.tabs.documents') }}
          </button>
          <button class="tab-btn" [class.active]="activeTab() === 'users'" (click)="activeTab.set('users'); loadGroups()">
            👥 {{ t('settings.tabs.users') }}
          </button>
          <button class="tab-btn" [class.active]="activeTab() === 'onboarding'" (click)="activeTab.set('onboarding')">
            🚀 {{ t('settings.tabs.onboarding') }}
          </button>
          <button class="tab-btn" [class.active]="activeTab() === 'tooltips'" (click)="activeTab.set('tooltips')">
            💬 {{ t('settings.tabs.tooltips') }}
          </button>
          <!-- Endpoint /admin/prospects/icp-config jest za requireFeature('prospects'),
               więc bez modułu Prospekty zakładka mogłaby tylko pokazać błąd —
               gate'ujemy ją tak samo jak pozycję Prospekty w sidebarze.
               Superadmin jest wyjątkiem: on konfiguruje ICP INNYCH tenantów przez
               /admin/tenants/:id/icp-* (bez requireFeature), więc flaga jego
               własnego tenanta nie może mu tego ekranu odbierać. -->
          @if (auth.hasFeature('prospects') || auth.isSuperAdmin()) {
            <button class="tab-btn" [class.active]="activeTab() === 'icp'" (click)="activeTab.set('icp'); loadSuperAdminTenants(); loadIcpConfig()">
              🎯 {{ t('settings.tabs.icp') }}
            </button>
          }
          @if (auth.hasFeature('projects')) {
            <button class="tab-btn" [class.active]="activeTab() === 'projects'" (click)="activeTab.set('projects')">
              📋 {{ t('settings.tabs.projects') }}
            </button>
          }
          @if (auth.hasFeature('google_ads_leads') && auth.isAdmin()) {
            <button class="tab-btn" [class.active]="activeTab() === 'googleAds'" (click)="activeTab.set('googleAds')">
              📣 {{ t('settings.tabs.googleAds') }}
            </button>
          }
          @if (auth.hasFeature('mcp') && auth.isAdmin()) {
            <button class="tab-btn" [class.active]="activeTab() === 'aiAssistants'" (click)="activeTab.set('aiAssistants')">
              🤖 {{ t('settings.tabs.aiAssistants') }}
            </button>
          }
        </div>

        @if (activeTab() === 'projects') {
          <wt-project-settings />
        }
        @if (activeTab() === 'googleAds') {
          <wt-google-ads-settings />
        }
        @if (activeTab() === 'aiAssistants') {
          <wt-ai-assistants-settings />
        }

        <!-- TAB: Parametry globalne -->
        @if (activeTab() === 'global') {

          <div class="card" style="padding:20px;margin-bottom:24px">
            <wt-language-picker mode="tenant" />
          </div>

          <div style="background:color-mix(in srgb, #eff6ff var(--tint-mix), var(--surface));border:1px solid color-mix(in srgb, #bfdbfe var(--tint-mix), var(--surface));border-radius:12px;padding:16px 20px;margin-bottom:24px;font-size:14px;color:oklch(from #1d4ed8 max(l, var(--text-min-l)) c h);display:flex;gap:12px;align-items:flex-start">
            <span style="font-size:18px;flex-shrink:0">ℹ️</span>
            <div>
              <strong>{{ t('settings.tabs.global') }}</strong> {{ t('settings.global.intro') }}
            </div>
          </div>

          <!-- Dostawca AI — pokazywana TYLKO gdy tenant ma włączony jakikolwiek
               moduł korzystający z tego klucza (Prospekty, Analizator rozmów,
               SEO). Bez nich pole na klucz API nie miałoby czego obsługiwać,
               więc byłoby samym szumem. Gate'owanie flagą to ten sam wzorzec co
               zakładka ICP. Klucz NIE wraca z API — po zapisie widać tylko 4
               ostatnie znaki (api_key_hint).

               Model jest ustawiany OSOBNO DLA KAŻDEJ FUNKCJI, bo ich potrzeby są
               skrajnie różne: enrichment to tysiące firm na najtańszym modelu,
               SEO to długie artykuły. Puste pole = model domyślny dostawcy, więc
               admin, który nie chce o tym decydować, nie musi nic wpisywać.
               Funkcje wymagające zdolności, których wybrany dostawca nie ma
               (wyszukiwanie w internecie, wymuszony format odpowiedzi), są
               wyszarzone z podanym powodem — nigdy po cichu nieaktywne. -->
          @if (aiFeatureEnabled() || auth.isSuperAdmin()) {
          <div class="card" style="margin-bottom:24px;overflow:hidden">
            <div class="cat-header">
              <span style="font-size:18px;flex-shrink:0">🤖</span>
              <span class="cat-title">{{ t('settings.ai.title') }}</span>
            </div>

            <div style="padding:16px 20px">
              <div class="field-desc" style="margin-bottom:6px">{{ t('settings.ai.intro') }}</div>

              @if (auth.isSuperAdmin()) {
                <!-- Ten sam pasek co w zakładce ICP: nazwa tenanta jest też POZA
                     selectem, żeby nie wpisać klucza złemu klientowi. -->
                <div class="icp-tenant-bar">
                  <label class="fl" style="margin:0;white-space:nowrap">{{ t('settings.icp.tenantConfig') }}</label>
                  <select class="fsel" style="min-width:240px"
                          [ngModel]="aiTenantId()"
                          (ngModelChange)="switchAiTenant($event)"
                          [disabled]="aiLoading()">
                    @for (tenant of superAdminTenants(); track tenant.id) {
                      <option [value]="tenant.id">{{ tenant.name }}{{ tenant.id === auth.user()?.tenant_id ? ' ' + t('settings.icp.ownTenantSuffix') : '' }}</option>
                    }
                  </select>
                  <span class="icp-tenant-current">{{ t('settings.icp.editing') }} <strong>{{ aiTenantName() }}</strong></span>
                </div>
              }

              @if (aiLoading()) {
                <div class="state-msg">{{ t('settings.ai.loading') }}</div>
              } @else {
                @for (p of visibleAiPurposes(); track aiTenantId() + p.key) {
                  <app-ai-purpose-row
                    [purpose]="p"
                    [tenantId]="aiForeignTenantId()"
                    [providers]="aiProviders()"
                    [config]="aiConfig()[p.key] ?? null"
                    [savedProviders]="aiSavedProviders()"
                    (changed)="loadAiConfig()" />
                }
              }
            </div>
          </div>
          }

          @for (cat of globalCategories(); track cat.key) {
            <div class="card" style="margin-bottom:24px;overflow:hidden">
              <div class="cat-header">
                <span style="font-size:18px">{{ cat.icon }}</span>
                <span class="cat-title">{{ cat.label }}</span>
              </div>
              @for (field of cat.fields; track field.key; let last = $last) {
                <div [style.border-bottom]="last ? 'none' : '1px solid var(--gray-100)'"
                     style="padding:16px 20px;display:grid;grid-template-columns:1fr 220px;gap:20px;align-items:start">
                  <div>
                    <div class="field-label">{{ fieldLabel(field) }}</div>
                    <div class="field-desc">{{ fieldDescription(field) }}</div>
                    @if (field.updated_by_name) {
                      <div class="field-meta">{{ t('settings.fields.changedBy') }} <strong>{{ field.updated_by_name }}</strong> · {{ field.updated_at | date:'dd.MM.yyyy HH:mm' }}</div>
                    }
                  </div>
                  <div style="display:flex;flex-direction:column;gap:4px">
                    @if (field.value_type === 'boolean') {
                      <select class="fsel" [(ngModel)]="field.draft" (ngModelChange)="onFieldChange(field)">
                        <option value="true">{{ t('settings.fields.enabled') }}</option>
                        <option value="false">{{ t('settings.fields.disabled') }}</option>
                      </select>
                    } @else if (field.value_type === 'number') {
                      <input class="fi" type="number" min="0"
                             [(ngModel)]="field.draft"
                             (ngModelChange)="onFieldChange(field)"
                             [class.fi-err]="!!field.error"
                             style="width:100%;box-sizing:border-box;text-align:right;padding-right:12px">
                    } @else {
                      <input class="fi" type="text"
                             [(ngModel)]="field.draft"
                             (ngModelChange)="onFieldChange(field)"
                             [class.fi-err]="!!field.error">
                    }
                    @if (field.error) { <span class="field-err">{{ field.error }}</span> }
                    @if (field.dirty && !field.error) { <span class="field-dirty">● {{ t('settings.fields.changed') }}</span> }
                  </div>
                </div>
              }
            </div>
          }

          <!-- Preview -->
          <div class="card" style="padding:20px;margin-bottom:24px">
            <div class="cat-title" style="margin-bottom:16px;display:flex;align-items:center;gap:8px">🔍 {{ t('settings.global.preview.title') }}</div>
            <div style="display:flex;flex-direction:column;gap:8px;font-size:14px">
              <div style="display:flex;align-items:center;gap:12px">
                <div style="width:16px;height:16px;background:var(--gray-800);border-radius:3px"></div>
                <span>{{ t('settings.global.preview.moreThan') }} <strong>{{ previewRedDays() }}</strong> {{ t('settings.global.preview.noWarning') }}</span>
              </div>
              <div style="display:flex;align-items:center;gap:12px">
                <div style="width:16px;height:16px;background:#DC2626;border-radius:3px"></div>
                <span>≤ <strong>{{ previewRedDays() }}</strong> {{ t('settings.global.preview.urgent') }}</span>
              </div>
              <div style="display:flex;align-items:center;gap:12px">
                <div style="width:16px;height:16px;background:#F59E0B;border-radius:3px"></div>
                <span>≤ <strong>{{ previewSoonDays() }}</strong> {{ t('settings.global.preview.expiringSoon') }}</span>
              </div>
            </div>
          </div>
        }

        <!-- TAB: Parametry biznesowe CRM -->
        @if (activeTab() === 'crm') {

          <div style="background:color-mix(in srgb, #fff7ed var(--tint-mix), var(--surface));border:1px solid color-mix(in srgb, #fed7aa var(--tint-mix), var(--surface));border-radius:12px;padding:16px 20px;margin-bottom:24px;font-size:14px;color:oklch(from #9a3412 max(l, var(--text-min-l)) c h);display:flex;gap:12px;align-items:flex-start">
            <span style="font-size:18px;flex-shrink:0">💼</span>
            <div>
              <strong>{{ t('settings.tabs.crm') }}</strong> {{ t('settings.crm.intro') }}
            </div>
          </div>

          @for (field of crmFields(); track field.key; let i = $index) {
            @if (i === leadStagesCardIndex()) {
              <ng-container [ngTemplateOutlet]="leadStagesCard"></ng-container>
            }
            <div class="card" style="margin-bottom:16px;overflow:hidden">
              <div class="cat-header" style="padding:12px 20px">
                <span class="cat-title" style="font-size:14px">{{ fieldLabel(field) }}</span>
                @if (field.dirty) { <span class="field-dirty" style="margin-left:auto">● {{ t('settings.fields.changed') }}</span> }
              </div>
              <div style="padding:16px 20px">
                <div class="field-desc" style="margin-bottom:12px">{{ fieldDescription(field) }}</div>

                @if (field.value_type === 'json') {
                  <!-- Edytor listy JSON -->
                  <div class="json-list">
                    @for (item of displayItems(field); track item; let idx = $index) {
                      <div class="json-item">
                        <span class="json-item-val">{{ jsonItemLabel(field.key, item) }}</span>
                        <span class="json-item-raw">{{ item }}</span>
                        <button class="json-del" (click)="removeJsonItem(field, jsonItems(field).indexOf(item))" [title]="t('settings.actions.delete')">✕</button>
                      </div>
                    }
                    @if (jsonItems(field).length === 0) {
                      <div style="color:var(--gray-400);font-size:12px;padding:6px 0">{{ t('settings.fields.emptyList') }}</div>
                    }
                  </div>
                  <div class="json-add-row">
                    <input class="fi" style="flex:1"
                           [placeholder]="field.key === 'crm_lost_reasons' ? t('settings.fields.newValueExample') : t('settings.fields.newValueCode')"
                           [(ngModel)]="jsonNewItem[field.key]"
                           (keydown.enter)="addJsonItem(field)">
                    <button class="btn btn-p"
                            (click)="addJsonItem(field)">+ {{ t('settings.actions.add') }}</button>
                  </div>
                  @if (field.error) { <div class="field-err" style="margin-top:4px">{{ field.error }}</div> }

                } @else if (field.value_type === 'number') {
                  <input class="fi" type="number" min="0" style="width:200px"
                         [(ngModel)]="field.draft"
                         (ngModelChange)="onFieldChange(field)"
                         [class.fi-err]="!!field.error">
                  @if (field.error) { <div class="field-err" style="margin-top:4px">{{ field.error }}</div> }
                } @else if (field.key === 'prospect.icp_client_profile') {
                  <textarea class="fi" rows="8" style="width:100%;box-sizing:border-box;resize:vertical"
                            [(ngModel)]="field.draft"
                            (ngModelChange)="onFieldChange(field)"></textarea>
                } @else {
                  <input class="fi" type="text" style="width:100%;box-sizing:border-box"
                         [(ngModel)]="field.draft"
                         (ngModelChange)="onFieldChange(field)"
                         [class.fi-err]="!!field.error">
                  @if (field.error) { <div class="field-err" style="margin-top:4px">{{ field.error }}</div> }
                }

                @if (field.updated_by_name) {
                  <div class="field-meta" style="margin-top:12px">
                    {{ t('settings.fields.changedBy') }} <strong>{{ field.updated_by_name }}</strong> · {{ field.updated_at | date:'dd.MM.yyyy HH:mm' }}
                  </div>
                }
              </div>
            </div>
          }

          <!-- Gdyby etapy wypadały alfabetycznie na końcu listy słowników -->
          @if (leadStagesCardIndex() >= crmFields().length) {
            <ng-container [ngTemplateOutlet]="leadStagesCard"></ng-container>
          }

          <ng-template #leadStagesCard>
            <!-- Etapy leada — karta w tej samej zakładce co pozostałe słowniki CRM.
                 Celowo NIE osobna zakładka: to słownik CRM jak źródła leadów czy
                 branże. W tym miejscu stał dawniej martwy edytor „Etapy Leada"
                 (app_settings.crm_lead_stages), którego nic nie czytało — teraz
                 stoi tu działający. Etapy mają własną tabelę, a nie app_settings,
                 bo niosą kolejność, kolor, prawdopodobieństwo i zachowanie. -->
            <div class="card" style="margin-bottom:16px;overflow:hidden">
              <div class="cat-header" style="padding:12px 20px">
                <span class="cat-title" style="font-size:14px">{{ t('settings.leadStages.cardTitle') }}</span>
              </div>
              <div style="padding:16px 20px">
                <div class="field-desc" style="margin-bottom:12px">{{ t('settings.leadStages.intro') }}</div>

                @if (stagesLoading()) {
                  <div class="state-msg">{{ t('settings.leadStages.loading') }}</div>
                } @else if (stagesError(); as err) {
                  <div class="icp-error">
                    <div><strong>{{ t('settings.leadStages.loadFailedTitle') }}</strong></div>
                    <div style="margin-top:4px">{{ err }}</div>
                    <button class="btn-secondary" style="margin-top:12px" (click)="loadLeadStages()">{{ t('settings.icp.retry') }}</button>
                  </div>
                } @else {
                  <div class="stage-list">
                    @for (row of stageRows(); track row.stage.id) {
                      <div class="stage-row">
                        <span class="stage-ordinal">{{ stageOrdinal(row) }}</span>
                        <span class="stage-kind-dot" [style.background]="row.stage.color || '#94A3B8'"></span>
                        <input class="stage-name-input" [(ngModel)]="row.label" [disabled]="stagesSaving()">
                        @if (row.stage.kind !== 'open') {
                          <span class="stage-kind">{{ t('settings.leadStages.kinds.' + row.stage.kind) }}</span>
                        }
                        <span class="stage-row-spacer"></span>
                        @if (isStageRowDirty(row)) {
                          <button class="stage-save" [disabled]="stagesSaving()"
                                  [title]="t('settings.actions.saveChanges')" (click)="saveStageRow(row)">✓</button>
                        }
                        @if (canDeleteStage(row)) {
                          <button class="stage-del" [disabled]="stagesSaving()"
                                  (click)="deleteStageRow(row)">{{ t('settings.actions.delete') }}</button>
                        } @else {
                          <span class="stage-no-del" [title]="deleteBlockedReason(row)">?</span>
                        }
                      </div>

                      <!-- Po ostatnim kroku lejka: wiersz dodawania -->
                      @if (isLastFunnelRow(row)) {
                        <div class="stage-row stage-row-add">
                          <span class="stage-ordinal">{{ funnelRows().length + 1 }}</span>
                          <span class="stage-kind-dot" style="background:transparent"></span>
                          <input class="stage-name-input" [(ngModel)]="newStageLabel"
                                 [placeholder]="t('settings.leadStages.newStagePlaceholder')"
                                 [disabled]="stagesSaving() || !canAddStage()"
                                 [class.fi-err]="isStageSubmitted && canAddStage() && !newStageLabel.trim()"
                                 (keyup.enter)="addStage()">
                          <span class="stage-row-spacer"></span>
                          <button class="stage-add" [disabled]="stagesSaving()"
                                  (click)="addStage()">+ {{ t('settings.leadStages.addStage') }}</button>
                        </div>
                        @if (isStageSubmitted && canAddStage() && !newStageLabel.trim()) { <span class="ferr" role="alert">{{ t('settings.leadStages.errors.name') }}</span> }
                      }
                    }
                  </div>
                  @if (!canAddStage()) {
                    <div class="hint-inline">{{ t('settings.leadStages.limitReached', { max: maxOpenStages() }) }}</div>
                  }
                  <div class="hint-inline">{{ t('settings.leadStages.otherSectionHint') }}</div>
                }
              </div>
            </div>
          </ng-template>

          <!-- Algorytm Churn -->
          @if (churnFields().length > 0) {
            <div class="card" style="margin-bottom:16px;overflow:hidden">
              <div class="cat-header" style="padding:12px 20px">
                <span class="cat-title" style="font-size:14px;display:inline-flex;align-items:center;gap:8px">📉 {{ t('settings.crm.scoring.churnTitle') }}</span>
                @if (churnFields().some(f => f.dirty)) {
                  <span class="field-dirty" style="margin-left:auto">● {{ t('settings.fields.changed') }}</span>
                }
              </div>
              <table style="width:100%;border-collapse:collapse;font-size:12px">
                <thead>
                  <tr style="background:var(--gray-50)">
                    <th style="padding:8px 20px;text-align:left;font-weight:600;color:var(--gray-600);border-bottom:1px solid var(--gray-200)">{{ t('settings.crm.scoring.parameter') }}</th>
                    <th style="padding:8px 12px;text-align:left;font-weight:600;color:var(--gray-600);border-bottom:1px solid var(--gray-200)">{{ t('settings.crm.scoring.description') }}</th>
                    <th style="padding:8px 16px;text-align:right;font-weight:600;color:var(--gray-600);border-bottom:1px solid var(--gray-200);width:110px">{{ t('settings.crm.scoring.value') }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr style="background:var(--gray-50)">
                    <td colspan="3" style="padding:4px 20px;font-size:12px;font-weight:700;text-transform:uppercase;color:var(--gray-400);letter-spacing:.5px">{{ t('settings.crm.scoring.noOrdersDays') }}</td>
                  </tr>
                  @for (f of churnDayFields(); track f.key) {
                    <tr style="border-top:1px solid var(--gray-100)">
                      <td style="padding:8px 20px;color:var(--gray-700)">{{ fieldLabel(f) }}</td>
                      <td style="padding:8px 12px;color:var(--gray-400);font-size:12px">{{ fieldDescription(f) }}</td>
                      <td style="padding:8px 16px;text-align:right">
                        <input class="fi" type="number" min="0" style="width:76px;text-align:right;padding:4px 8px;font-size:12px"
                               [(ngModel)]="f.draft" (ngModelChange)="onFieldChange(f)" [class.fi-err]="!!f.error">
                      </td>
                    </tr>
                  }
                  <tr style="background:var(--gray-50)">
                    <td colspan="3" style="padding:4px 20px;font-size:12px;font-weight:700;text-transform:uppercase;color:var(--gray-400);letter-spacing:.5px">{{ t('settings.crm.scoring.salesDrop') }}</td>
                  </tr>
                  @for (f of churnSalesFields(); track f.key) {
                    <tr style="border-top:1px solid var(--gray-100)">
                      <td style="padding:8px 20px;color:var(--gray-700)">{{ fieldLabel(f) }}</td>
                      <td style="padding:8px 12px;color:var(--gray-400);font-size:12px">{{ fieldDescription(f) }}</td>
                      <td style="padding:8px 16px;text-align:right">
                        <input class="fi" type="number" min="0" style="width:76px;text-align:right;padding:4px 8px;font-size:12px"
                               [(ngModel)]="f.draft" (ngModelChange)="onFieldChange(f)" [class.fi-err]="!!f.error">
                      </td>
                    </tr>
                  }
                  <tr style="background:var(--gray-50)">
                    <td colspan="3" style="padding:4px 20px;font-size:12px;font-weight:700;text-transform:uppercase;color:var(--gray-400);letter-spacing:.5px">{{ t('settings.crm.scoring.riskThresholds') }}</td>
                  </tr>
                  @for (f of churnRiskFields(); track f.key) {
                    <tr style="border-top:1px solid var(--gray-100)">
                      <td style="padding:8px 20px;color:var(--gray-700)">{{ fieldLabel(f) }}</td>
                      <td style="padding:8px 12px;color:var(--gray-400);font-size:12px">{{ fieldDescription(f) }}</td>
                      <td style="padding:8px 16px;text-align:right">
                        <input class="fi" type="number" min="0" style="width:76px;text-align:right;padding:4px 8px;font-size:12px"
                               [(ngModel)]="f.draft" (ngModelChange)="onFieldChange(f)" [class.fi-err]="!!f.error">
                      </td>
                    </tr>
                  }
                  @if (churnTimeField()) {
                    <tr style="background:var(--gray-50)">
                      <td colspan="3" style="padding:4px 20px;font-size:12px;font-weight:700;text-transform:uppercase;color:var(--gray-400);letter-spacing:.5px">{{ t('settings.crm.scoring.schedule') }}</td>
                    </tr>
                    <tr style="border-top:1px solid var(--gray-100)">
                      <td style="padding:8px 20px;color:var(--gray-700)">{{ fieldLabel(churnTimeField()!) }}</td>
                      <td style="padding:8px 12px;color:var(--gray-400);font-size:12px">{{ fieldDescription(churnTimeField()!) }}</td>
                      <td style="padding:8px 16px;text-align:right">
                        <input class="fi" type="text" placeholder="HH:MM"
                               style="width:76px;text-align:center;padding:4px 8px;font-size:12px"
                               [(ngModel)]="churnTimeField()!.draft"
                               (ngModelChange)="onFieldChange(churnTimeField()!)"
                               [class.fi-err]="!!churnTimeField()!.error">
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }

          <!-- Algorytm Health Score -->
          @if (healthFields().length > 0) {
            <div class="card" style="margin-bottom:16px;overflow:hidden">
              <div class="cat-header" style="padding:12px 20px">
                <span class="cat-title" style="font-size:14px;display:inline-flex;align-items:center;gap:8px">💚 {{ t('settings.crm.scoring.healthTitle') }}</span>
                @if (healthFields().some(f => f.dirty)) {
                  <span class="field-dirty" style="margin-left:auto">● {{ t('settings.fields.changed') }}</span>
                }
              </div>
              <table style="width:100%;border-collapse:collapse;font-size:12px">
                <thead>
                  <tr style="background:var(--gray-50)">
                    <th style="padding:8px 20px;text-align:left;font-weight:600;color:var(--gray-600);border-bottom:1px solid var(--gray-200)">{{ t('settings.crm.scoring.parameter') }}</th>
                    <th style="padding:8px 12px;text-align:left;font-weight:600;color:var(--gray-600);border-bottom:1px solid var(--gray-200)">{{ t('settings.crm.scoring.description') }}</th>
                    <th style="padding:8px 16px;text-align:right;font-weight:600;color:var(--gray-600);border-bottom:1px solid var(--gray-200);width:110px">{{ t('settings.crm.scoring.value') }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr style="background:var(--gray-50)">
                    <td colspan="3" style="padding:4px 20px;font-size:12px;font-weight:700;text-transform:uppercase;color:var(--gray-400);letter-spacing:.5px">{{ t('settings.crm.scoring.activityLast20Days') }}</td>
                  </tr>
                  @for (f of healthActFields(); track f.key) {
                    <tr style="border-top:1px solid var(--gray-100)">
                      <td style="padding:8px 20px;color:var(--gray-700)">{{ fieldLabel(f) }}</td>
                      <td style="padding:8px 12px;color:var(--gray-400);font-size:12px">{{ fieldDescription(f) }}</td>
                      <td style="padding:8px 16px;text-align:right">
                        <input class="fi" type="number" min="0" style="width:76px;text-align:right;padding:4px 8px;font-size:12px"
                               [(ngModel)]="f.draft" (ngModelChange)="onFieldChange(f)" [class.fi-err]="!!f.error">
                      </td>
                    </tr>
                  }
                  <tr style="background:var(--gray-50)">
                    <td colspan="3" style="padding:4px 20px;font-size:12px;font-weight:700;text-transform:uppercase;color:var(--gray-400);letter-spacing:.5px">{{ t('settings.crm.scoring.revenueGrowth') }}</td>
                  </tr>
                  @for (f of healthRevFields(); track f.key) {
                    <tr style="border-top:1px solid var(--gray-100)">
                      <td style="padding:8px 20px;color:var(--gray-700)">{{ fieldLabel(f) }}</td>
                      <td style="padding:8px 12px;color:var(--gray-400);font-size:12px">{{ fieldDescription(f) }}</td>
                      <td style="padding:8px 16px;text-align:right">
                        <input class="fi" type="number" min="0" style="width:76px;text-align:right;padding:4px 8px;font-size:12px"
                               [(ngModel)]="f.draft" (ngModelChange)="onFieldChange(f)" [class.fi-err]="!!f.error">
                      </td>
                    </tr>
                  }
                  <tr style="background:var(--gray-50)">
                    <td colspan="3" style="padding:4px 20px;font-size:12px;font-weight:700;text-transform:uppercase;color:var(--gray-400);letter-spacing:.5px">{{ t('settings.crm.scoring.healthLevelThresholds') }}</td>
                  </tr>
                  @for (f of healthLevelFields(); track f.key) {
                    <tr style="border-top:1px solid var(--gray-100)">
                      <td style="padding:8px 20px;color:var(--gray-700)">{{ fieldLabel(f) }}</td>
                      <td style="padding:8px 12px;color:var(--gray-400);font-size:12px">{{ fieldDescription(f) }}</td>
                      <td style="padding:8px 16px;text-align:right">
                        <input class="fi" type="number" min="0" style="width:76px;text-align:right;padding:4px 8px;font-size:12px"
                               [(ngModel)]="f.draft" (ngModelChange)="onFieldChange(f)" [class.fi-err]="!!f.error">
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }

          <!-- Pola dodatkowe formatek leada i partnera. Dwie osobne listy, bo
               pola są rozłączne — pole partnera nie pojawia się na leadzie. -->
          <div class="card" style="margin-top:24px;overflow:hidden">
            <div class="cat-header">
              <span style="font-size:18px;flex-shrink:0">🧩</span>
              <span class="cat-title">{{ t('settings.customFields.titleLead') }}</span>
            </div>
            <div style="padding:16px 20px">
              <app-tenant-fields-editor
                entity="lead"
                [definitions]="fieldDefinitions().lead"
                (definitionsChanged)="fieldDefinitions.set($event)" />
            </div>
          </div>

          <div class="card" style="margin-top:16px;overflow:hidden">
            <div class="cat-header">
              <span style="font-size:18px;flex-shrink:0">🧩</span>
              <span class="cat-title">{{ t('settings.customFields.titlePartner') }}</span>
            </div>
            <div style="padding:16px 20px">
              <app-tenant-fields-editor
                entity="partner"
                [definitions]="fieldDefinitions().partner"
                (definitionsChanged)="fieldDefinitions.set($event)" />
            </div>
          </div>
          @if (auth.hasFeature('email_inbox')) {
            <div class="card" style="margin-top:16px;overflow:hidden">
              <div class="cat-header">
                <span style="font-size:18px;flex-shrink:0">✉️</span>
                <span class="cat-title">{{ t('settings.inbox.title') }}</span>
              </div>
              <div style="padding:16px 20px"><wt-inbox-settings /></div>
            </div>
          }
        }

        <!-- TAB: Słowniki dokumentów -->
        @if (activeTab() === 'documents') {

          <div style="background:var(--gray-50);border:1px solid color-mix(in srgb, #bbf7d0 var(--tint-mix), var(--surface));border-radius:12px;padding:16px 20px;margin-bottom:24px;font-size:14px;color:oklch(from #166534 max(l, var(--text-min-l)) c h);display:flex;gap:12px;align-items:flex-start">
            <span style="font-size:18px;flex-shrink:0">📄</span>
            <div>
              <strong>{{ t('settings.tabs.documents') }}</strong> {{ t('settings.documents.intro') }}
            </div>
          </div>

          @for (field of docFields(); track field.key) {
            <div class="card" style="margin-bottom:16px;overflow:hidden">
              <div class="cat-header" style="padding:12px 20px">
                <span class="cat-title" style="font-size:14px">{{ fieldLabel(field) }}</span>
                @if (field.dirty) { <span class="field-dirty" style="margin-left:auto">● {{ t('settings.fields.changed') }}</span> }
              </div>
              <div style="padding:16px 20px">
                <div class="field-desc" style="margin-bottom:12px">{{ fieldDescription(field) }}</div>

                @if (field.value_type === 'json') {
                  <div class="json-list">
                    @for (item of displayItems(field); track item; let idx = $index) {
                      <div class="json-item">
                        <span class="json-item-val">{{ jsonItemLabel(field.key, item) }}</span>
                        <span class="json-item-raw">{{ item }}</span>
                        <button class="json-del" (click)="removeJsonItem(field, jsonItems(field).indexOf(item))" [title]="t('settings.actions.delete')">✕</button>
                      </div>
                    }
                    @if (jsonItems(field).length === 0) {
                      <div style="color:var(--gray-400);font-size:12px;padding:6px 0">{{ t('settings.fields.emptyList') }}</div>
                    }
                  </div>
                  <div class="json-add-row">
                    <input class="fi" style="flex:1" type="text" [placeholder]="t('settings.fields.newValueTechnicalKey')"
                           [(ngModel)]="jsonNewItem[field.key]"
                           (keydown.enter)="addJsonItem(field)">
                    <button class="btn btn-p" (click)="addJsonItem(field)">+ {{ t('settings.actions.add') }}</button>
                  </div>
                  @if (field.error) { <span class="field-err">{{ field.error }}</span> }
                }

                @if (field.updated_by_name) {
                  <div class="field-meta" style="margin-top:12px">
                    {{ t('settings.fields.changedBy') }} <strong>{{ field.updated_by_name }}</strong> · {{ field.updated_at | date:'dd.MM.yyyy HH:mm' }}
                  </div>
                }
              </div>
            </div>
          }

          @if (docFields().length === 0) {
            <div style="text-align:center;color:var(--gray-400);padding:40px;font-size:14px">
              {{ t('settings.documents.empty') }}
            </div>
          }

          <!-- Pola dodatkowe formatki dokumentu, definiowane przez admina
               tenanta. Stoją tutaj, a nie w osobnej zakładce, bo to słownik
               dokumentów tak samo jak typy i statusy wyżej. -->
          <div class="card" style="margin-top:24px;overflow:hidden">
            <div class="cat-header">
              <span style="font-size:18px;flex-shrink:0">🧩</span>
              <span class="cat-title">{{ t('settings.customFields.titleDocument') }}</span>
            </div>
            <div style="padding:16px 20px">
              <app-tenant-fields-editor
                entity="document"
                [definitions]="fieldDefinitions().document"
                (definitionsChanged)="fieldDefinitions.set($event)" />
            </div>
          </div>
        }

        <!-- TAB: Grupy użytkowników -->
        @if (activeTab() === 'users') {

          <div style="background:var(--gray-50);border:1px solid color-mix(in srgb, #bae6fd var(--tint-mix), var(--surface));border-radius:12px;padding:16px 20px;margin-bottom:24px;font-size:14px;color:oklch(from #0369a1 max(l, var(--text-min-l)) c h);display:flex;gap:12px;align-items:flex-start">
            <span style="font-size:18px;flex-shrink:0">👥</span>
            <div>
              <strong>{{ t('settings.tabs.users') }}</strong> {{ t('settings.groups.intro') }}
            </div>
          </div>

          <!-- Formularz dodawania grupy -->
          <div class="card" style="margin-bottom:24px;padding:20px">
            <div class="cat-title" style="margin-bottom:16px;display:flex;align-items:center;gap:8px">➕ {{ t('settings.groups.addTitle') }}</div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-bottom:20px">
              <div>
                <label class="field-label">{{ t('settings.groups.technicalName') }} <span class="req">*</span></label>
                <div class="field-desc">{{ t('settings.groups.technicalNameHint') }}</div>
                <input class="fi" style="width:100%;box-sizing:border-box;margin-top:8px"
                       [placeholder]="t('settings.groups.technicalNamePlaceholder')"
                       [(ngModel)]="newGroup.name" [class.fi-err]="isGroupSubmitted && !newGroup.name.trim()">
                @if (isGroupSubmitted && !newGroup.name.trim()) { <span class="ferr">{{ t('settings.groups.errors.technicalName') }}</span> }
              </div>
              <div>
                <label class="field-label">{{ t('settings.groups.displayName') }} <span class="req">*</span></label>
                <div class="field-desc">{{ t('settings.groups.displayNameHint') }}</div>
                <input class="fi" style="width:100%;box-sizing:border-box;margin-top:8px"
                       [placeholder]="t('settings.groups.displayNamePlaceholder')"
                       [(ngModel)]="newGroup.display_name" [class.fi-err]="isGroupSubmitted && !newGroup.display_name.trim()">
                @if (isGroupSubmitted && !newGroup.display_name.trim()) { <span class="ferr">{{ t('settings.groups.errors.displayName') }}</span> }
              </div>
              <div>
                <label class="field-label">{{ t('settings.groups.description') }}</label>
                <input class="fi" style="width:100%;box-sizing:border-box;margin-top:8px"
                       [placeholder]="t('settings.groups.descriptionPlaceholder')"
                       [(ngModel)]="newGroup.description">
              </div>
              <div style="display:flex;flex-direction:column;justify-content:flex-end">
                <label style="display:flex;align-items:center;gap:8px;font-size:14px;cursor:pointer;margin-bottom:12px">
                  <input type="checkbox" [(ngModel)]="newGroup.has_owner_restriction">
                  {{ t('settings.groups.ownerRestrictionOption') }}
                </label>
              </div>
            </div>
            @if (groupError()) {
              <div style="background:color-mix(in srgb, #FEF2F2 var(--tint-mix), var(--surface));border-radius:12px;padding:12px 16px;font-size:12px;color:oklch(from #dc2626 max(l, var(--text-min-l)) c h);margin-bottom:20px;display:flex;align-items:center;gap:8px">
                ⚠️ {{ groupError() }}
              </div>
            }
            <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
              <button class="btn btn-p"
                      [disabled]="groupSaving()"
                      (click)="addGroup()">
                @if (groupSaving()) { {{ t('settings.groups.adding') }} } @else { ➕ {{ t('settings.groups.addGroup') }} }
              </button>
              @if (isGroupSubmitted) { <wt-form-error-summary [count]="(newGroup.name.trim() ? 0 : 1) + (newGroup.display_name.trim() ? 0 : 1)" /> }
            </div>
          </div>

          <!-- Lista istniejących grup -->
          @if (groupsLoading()) {
            <div style="text-align:center;padding:40px"><div class="spinner"></div></div>
          } @else if (groups().length === 0) {
            <div style="text-align:center;color:var(--gray-400);padding:40px;font-size:14px">
              {{ t('settings.groups.empty') }}
            </div>
          } @else {
            @for (g of groups(); track g.id) {
              <div class="card" style="margin-bottom:12px;overflow:hidden">
                <div style="padding:16px 20px;display:flex;align-items:center;gap:12px">
                  <div style="width:36px;height:36px;background:color-mix(in srgb, #eff6ff var(--tint-mix), var(--surface));color:oklch(from #1d4ed8 max(l, var(--text-min-l)) c h);border-radius:50%;display:flex;align-items:center;justify-content:center;flex-shrink:0"><span style="font-size:18px;flex-shrink:0">👥</span></div>
                  <div style="flex:1;min-width:0">
                    <div style="font-size:14px;font-weight:700;color:var(--gray-900)">{{ groupDisplayName(g) }}</div>
                    <div style="font-size:12px;color:var(--gray-400);margin-top:1px">
                      <span style="font-family:monospace;background:var(--gray-100);padding:1px 6px;border-radius:4px">{{ g.name }}</span>
                      <span style="margin:0 6px">·</span>
                      <span>{{ t('settings.groups.memberCount', { count: g.member_count }) }}</span>
                      <span style="margin:0 6px">·</span>
                      <span>{{ t('settings.groups.documentCount', { count: g.document_count }) }}</span>
                      @if (g.has_owner_restriction) {
                        <span style="margin-left:8px;background:color-mix(in srgb, #fef3c7 var(--tint-mix), var(--surface));color:oklch(from #92400e max(l, var(--text-min-l)) c h);padding:1px 8px;border-radius:10px;font-size:10px;font-weight:700">{{ t('settings.groups.ownerRestriction') }}</span>
                      }
                      @if (!g.is_active) {
                        <span style="margin-left:8px;background:var(--gray-100);color:var(--gray-500);padding:1px 8px;border-radius:10px;font-size:10px;font-weight:700">{{ t('settings.groups.inactive') }}</span>
                      }
                    </div>
                    @if (g.description) {
                      <div style="font-size:12px;color:var(--gray-500);margin-top:4px">{{ groupDescription(g) }}</div>
                    }
                  </div>
                  <button class="btn btn-d btn-sm"
                          [title]="g.member_count > 0 || g.document_count > 0 ? t('settings.groups.cannotDelete') : t('settings.groups.deleteGroup')"
                          (click)="deleteGroup(g)">
                    🗑 {{ t('settings.actions.delete') }}
                  </button>
                </div>
              </div>
            }
          }
        }

        <!-- TAB: Szablony zadań onboardingowych -->
        @if (activeTab() === 'onboarding') {

          <div style="background:color-mix(in srgb, #fff7ed var(--tint-mix), var(--surface));border:1px solid color-mix(in srgb, #fed7aa var(--tint-mix), var(--surface));border-radius:12px;padding:16px 20px;margin-bottom:24px;font-size:14px;color:oklch(from #9a3412 max(l, var(--text-min-l)) c h);display:flex;gap:12px;align-items:flex-start">
            <span style="font-size:18px;flex-shrink:0">🚀</span>
            <div>
              <strong>{{ t('settings.onboarding.introTitle') }}</strong> {{ t('settings.onboarding.intro') }}
              {{ t('settings.onboarding.jsonFormat') }} <code style="background:var(--surface);padding:1px 6px;border-radius:4px;font-size:12px">[ {{ '{' }}"id":"...", "title":"...", "type":"task|call|...", "step":0{{ '}' }} ]</code>
              {{ t('settings.onboarding.stepsLegend') }}
            </div>
          </div>

          @for (field of crmDictFields(); track field.key) {
            <div class="card" style="margin-bottom:16px;overflow:hidden">
              <div class="cat-header" style="padding:12px 20px;display:flex;align-items:center">
                <span class="cat-title" style="font-size:14px">{{ fieldLabel(field) }}</span>
                @if (field.dirty) { <span class="field-dirty" style="margin-left:8px">● {{ t('settings.fields.changed') }}</span> }
                @if (field.updated_by_name) {
                  <span class="field-meta" style="margin-left:auto;font-size:12px;color:var(--gray-400)">
                    {{ t('settings.fields.changedBy') }} {{ field.updated_by_name }} · {{ field.updated_at | date:'dd.MM.yyyy' }}
                  </span>
                }
              </div>
              <div style="padding:16px 20px">
                <div class="field-desc" style="margin-bottom:12px">{{ fieldDescription(field) }}</div>

                <!-- Edytor tabeli szablonów -->
                @if (field.key === 'crm_lead_sources') {
                  <div style="overflow-x:auto">
                    <table style="width:100%;border-collapse:collapse;font-size:12px">
                      <thead>
                        <tr style="background:var(--gray-50);border-bottom:2px solid var(--gray-200)">
                          <th style="padding:8px 10px;text-align:left;font-weight:600">{{ t('settings.onboarding.leadSources.value') }}</th>
                          <th style="padding:8px 10px;text-align:left;font-weight:600">{{ t('settings.onboarding.leadSources.label') }}</th>
                          <th style="padding:8px 10px;text-align:left;font-weight:600;width:160px"
                              [title]="t('settings.onboarding.leadSources.groupHint')">{{ t('settings.onboarding.leadSources.group') }}</th>
                          <th style="padding:8px 10px;width:40px"></th>
                        </tr>
                      </thead>
                      <tbody>
                        @for (src of getTemplates(field); track src.value; let idx = $index) {
                          <tr style="border-bottom:1px solid var(--gray-100)"
                              [style.background]="src.group ? 'color-mix(in srgb, #eff6ff var(--tint-mix), var(--surface))' : 'var(--surface)'">
                            <td style="padding:6px 10px">
                              <input style="width:100%;border:1px solid var(--gray-200);border-radius:4px;padding:4px 8px;font-size:12px;box-sizing:border-box"
                                     [ngModel]="src.value"
                                     (ngModelChange)="updateTemplate(field, idx, 'value', $event)">
                            </td>
                            <td style="padding:6px 10px">
                              <input style="width:100%;border:1px solid var(--gray-200);border-radius:4px;padding:4px 8px;font-size:12px;box-sizing:border-box"
                                     [ngModel]="src.label"
                                     (ngModelChange)="updateTemplate(field, idx, 'label', $event)">
                            </td>
                            <td style="padding:6px 10px">
                              <input style="width:100%;border:1px solid var(--gray-200);border-radius:4px;padding:4px 8px;font-size:12px;box-sizing:border-box"
                                     [ngModel]="src.group || ''"
                                     (ngModelChange)="updateTemplate(field, idx, 'group', $event || null)"
                                     [placeholder]="t('settings.onboarding.leadSources.noGroup')">
                            </td>
                            <td style="padding:6px 10px;text-align:center">
                              <button class="btn btn-d btn-sm"
                                      (click)="removeTemplate(field, idx)">✕</button>
                            </td>
                          </tr>
                        }
                      </tbody>
                    </table>
                  </div>
                  <div style="margin-top:8px;font-size:12px;color:var(--gray-400)">
                    🔵 {{ t('settings.onboarding.leadSources.legend') }}
                  </div>
                  <button class="btn btn-g" style="margin-top:12px"
                          (click)="addLeadSource(field)">+ {{ t('settings.onboarding.leadSources.add') }}</button>
                }

                @if (field.key === 'onboarding_task_templates') {
                  <div style="overflow-x:auto">
                    <table style="width:100%;border-collapse:collapse;font-size:12px">
                      <thead>
                        <tr style="background:var(--gray-50);border-bottom:2px solid var(--gray-200)">
                          <th style="padding:8px 10px;text-align:left;font-weight:600">{{ t('settings.onboarding.templates.title') }}</th>
                          <th style="padding:8px 10px;text-align:left;font-weight:600;width:110px">{{ t('settings.onboarding.templates.type') }}</th>
                          <th style="padding:8px 10px;text-align:left;font-weight:600;width:140px">{{ t('settings.onboarding.templates.step') }}</th>
                          <th style="padding:8px 10px;text-align:center;font-weight:600;width:80px"
                              [title]="t('settings.onboarding.templates.standardHint')">{{ t('settings.onboarding.templates.standard') }}</th>
                          <th style="padding:8px 10px;text-align:left;font-weight:600;width:160px"
                              [title]="t('settings.onboarding.templates.assigneeHint')">{{ t('settings.onboarding.templates.assignee') }}</th>
                          <th style="padding:8px 10px;text-align:center;font-weight:600;width:70px"
                              [title]="t('settings.onboarding.templates.daysHint')">{{ t('settings.onboarding.templates.days') }}</th>
                          <th style="padding:8px 10px;width:40px"></th>
                        </tr>
                      </thead>
                      <tbody>
                        @for (tpl of getTemplates(field); track tpl.id; let idx = $index) {
                          <tr style="border-bottom:1px solid var(--gray-100)" [style.background]="tpl.standard ? 'color-mix(in srgb, #f0fdf4 var(--tint-mix), var(--surface))' : 'var(--surface)'">
                            <td style="padding:6px 10px">
                              <input style="width:100%;border:1px solid var(--gray-200);border-radius:4px;padding:4px 8px;font-size:12px;box-sizing:border-box"
                                     [ngModel]="tpl.title"
                                     (ngModelChange)="updateTemplate(field, idx, 'title', $event)">
                            </td>
                            <td style="padding:6px 10px">
                              <select style="width:100%;border:1px solid var(--gray-200);border-radius:4px;padding:4px 6px;font-size:12px"
                                      [ngModel]="tpl.type"
                                      (ngModelChange)="updateTemplate(field, idx, 'type', $event)">
                                <option value="task">{{ t('settings.onboarding.taskTypes.task') }}</option>
                                <option value="call">{{ t('settings.onboarding.taskTypes.call') }}</option>
                                <option value="email">{{ t('settings.onboarding.taskTypes.email') }}</option>
                                <option value="meeting">{{ t('settings.onboarding.taskTypes.meeting') }}</option>
                                <option value="doc_sent">{{ t('settings.onboarding.taskTypes.doc_sent') }}</option>
                                <option value="training">{{ t('settings.onboarding.taskTypes.training') }}</option>
                              </select>
                            </td>
                            <td style="padding:6px 10px">
                              <select style="width:100%;border:1px solid var(--gray-200);border-radius:4px;padding:4px 6px;font-size:12px"
                                      [ngModel]="tpl.step"
                                      (ngModelChange)="updateTemplate(field, idx, 'step', +$event)">
                                <option [value]="0">{{ t('settings.onboarding.steps.contractSigning') }}</option>
                                <option [value]="1">{{ t('settings.onboarding.steps.configuration') }}</option>
                                <option [value]="2">{{ t('settings.onboarding.steps.training') }}</option>
                                <option [value]="3">{{ t('settings.onboarding.steps.launch') }}</option>
                              </select>
                            </td>
                            <td style="padding:6px 10px;text-align:center">
                              <input type="checkbox"
                                     [ngModel]="tpl.standard"
                                     (ngModelChange)="updateTemplate(field, idx, 'standard', $event)"
                                     [title]="t('settings.onboarding.templates.standardCheckboxHint')">
                            </td>
                            <td style="padding:6px 10px">
                              @if (tpl.step === 0) {
                                <span style="font-size:12px;color: var(--orange-text);font-style:italic">← {{ t('settings.onboarding.templates.leadOwner') }}</span>
                              } @else {
                                <select style="width:100%;border:1px solid var(--gray-200);border-radius:4px;padding:4px 6px;font-size:12px"
                                        [ngModel]="tpl.assignee"
                                        (ngModelChange)="updateTemplate(field, idx, 'assignee', $event || null)">
                                  <option [ngValue]="null">{{ t('settings.onboarding.templates.noAssignee') }}</option>
                                  @for (u of allUsers(); track u.id) {
                                    <option [value]="u.id">{{ u.display_name }}</option>
                                  }
                                </select>
                              }
                            </td>
                            <td style="padding:6px 10px;text-align:center">
                              <input type="number" min="0" max="365"
                                     style="width:54px;border:1px solid var(--gray-200);border-radius:4px;padding:4px 6px;font-size:12px;text-align:center"
                                     [ngModel]="tpl.days"
                                     (ngModelChange)="updateTemplate(field, idx, 'days', $event === '' || $event === null ? null : +$event)"
                                     placeholder="—">
                            </td>
                            <td style="padding:6px 10px;text-align:center">
                              <button class="btn btn-d btn-sm"
                                      (click)="removeTemplate(field, idx)">✕</button>
                            </td>
                          </tr>
                        }
                      </tbody>
                    </table>
                  </div>
                  <div style="margin-top:8px;font-size:12px;color:var(--gray-400)">
                    🟢 {{ t('settings.onboarding.templates.legend') }}
                  </div>
                  <button class="btn btn-g" style="margin-top:12px"
                          (click)="addTemplate(field)">+ {{ t('settings.onboarding.templates.add') }}</button>
                }

                @if (field.error) { <div class="field-err" style="margin-top:8px">{{ field.error }}</div> }
              </div>
            </div>
          }

          @if (crmDictFields().length === 0) {
            <div style="text-align:center;color:var(--gray-400);padding:40px;font-size:14px">
              {{ t('settings.onboarding.templates.empty') }}
            </div>
          }
        }

        <!-- TAB: Podpowiedzi (Tooltips) -->
        @if (activeTab() === 'tooltips') {

          <div style="background:color-mix(in srgb, #ede9fe var(--tint-mix), var(--surface));border:1px solid color-mix(in srgb, #c4b5fd var(--tint-mix), var(--surface));border-radius:12px;padding:16px 20px;margin-bottom:24px;font-size:14px;color:oklch(from #5b21b6 max(l, var(--text-min-l)) c h);display:flex;gap:12px;align-items:flex-start">
            <span style="font-size:18px;flex-shrink:0">💬</span>
            <div>
              <strong>{{ t('settings.tooltips.introTitle') }}</strong> {{ t('settings.tooltips.introBeforeIcon') }}
              <strong style="font-family:sans-serif;background:color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface));border-radius:50%;width:15px;height:15px;display:inline-flex;align-items:center;justify-content:center;font-size:10px;font-weight:800">?</strong>
              {{ t('settings.tooltips.introAfterIcon') }}
            </div>
          </div>

          <!-- Formularz dodawania nowego -->
          <div class="card" style="padding:20px;margin-bottom:24px">
            <div class="cat-title" style="margin-bottom:16px;display:flex;align-items:center;gap:8px">+ {{ t('settings.tooltips.add') }}</div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-bottom:20px">
              <div>
                <label class="field-label" style="display:block;margin-bottom:8px">{{ t('settings.tooltips.screen') }} <span class="req">*</span></label>
                <select class="fsel" [(ngModel)]="newTipScreen" (ngModelChange)="onNewTipScreenChange()">
                  <option value="">{{ t('settings.tooltips.chooseScreen') }}</option>
                  @for (s of catalogScreens; track s) {
                    <option [value]="s">{{ t('settings.tooltips.screens.' + s) }}</option>
                  }
                </select>
              </div>
              <div>
                <label class="field-label" style="display:block;margin-bottom:8px">{{ t('settings.tooltips.label') }} <span class="req">*</span></label>
                <select class="fsel" [(ngModel)]="newTipLabelKey" [disabled]="!newTipScreen">
                  <option value="">{{ t('settings.tooltips.chooseLabel') }}</option>
                  @for (e of catalogForScreen; track e.key) {
                    <option [value]="e.key" [disabled]="isAlreadyDefined(e.key)">
                      {{ t('settings.tooltips.catalog.' + e.labelKey) }}{{ isAlreadyDefined(e.key) ? ' ✓' : '' }}
                    </option>
                  }
                </select>
              </div>
            </div>
            <div style="margin-bottom:20px">
              <label class="field-label" style="display:block;margin-bottom:8px">{{ t('settings.tooltips.content') }} <span class="req">*</span></label>
              <textarea class="fi" style="width:100%;box-sizing:border-box;resize:vertical;min-height:72px"
                        [(ngModel)]="newTipValue"
                        [placeholder]="t('settings.tooltips.contentPlaceholder')"></textarea>
            </div>
            @if (tipError()) {
              <div style="background:color-mix(in srgb, #fef2f2 var(--tint-mix), var(--surface));border-radius:12px;padding:12px 16px;font-size:12px;color:oklch(from #dc2626 max(l, var(--text-min-l)) c h);margin-bottom:20px;display:flex;align-items:center;gap:8px">⚠ {{ tipError() }}</div>
            }
            <button class="btn btn-p"
                    [disabled]="tipSaving()"
                    (click)="addTooltip()">
              {{ tipSaving() ? t('settings.actions.saving') : '+ ' + t('settings.tooltips.add') }}
            </button>
          </div>

          <!-- Lista istniejących, pogrupowana po ekranach -->
          @if (tooltipFields().length === 0) {
            <div style="text-align:center;color:var(--gray-400);padding:40px;font-size:14px">
              {{ t('settings.tooltips.empty') }}
            </div>
          }

          @for (screen of catalogScreens; track screen) {
            @if (tooltipFieldsForScreen(screen).length > 0) {
              <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:var(--gray-400);margin:24px 0 8px;padding-left:2px">
                {{ t('settings.tooltips.screens.' + screen) }}
              </div>
              @for (tip of tooltipFieldsForScreen(screen); track tip.key) {
                <div class="card" style="margin-bottom:12px;overflow:hidden">
                  <div class="cat-header" style="padding:12px 20px;display:flex;align-items:center;gap:12px">
                    <span class="cat-title" style="font-size:14px;font-weight:600">{{ t('settings.tooltips.catalog.' + catalogEntry(tip.key)?.labelKey) }}</span>
                    <code style="font-size:10px;font-family:monospace;color:#a78bfa;background:color-mix(in srgb, #f3f0ff var(--tint-mix), var(--surface));padding:1px 6px;border-radius:4px">{{ tip.key }}</code>
                    <span style="flex:1"></span>
                    @if (tip.updated_by_name) {
                      <span class="field-meta">{{ tip.updated_by_name }} · {{ tip.updated_at | date:'dd.MM.yy HH:mm' }}</span>
                    }
                    <button class="btn btn-d btn-sm" style="flex-shrink:0"
                            (click)="deleteTooltip(tip.key)">🗑 {{ t('settings.actions.delete') }}</button>
                  </div>
                  <div style="padding:16px 20px;display:grid;grid-template-columns:1fr auto;gap:12px;align-items:end">
                    <textarea class="fi" style="width:100%;box-sizing:border-box;resize:vertical;min-height:60px;font-size:14px"
                              [(ngModel)]="tipDrafts[tip.key]"
                              (ngModelChange)="tipDirty[tip.key] = true"></textarea>
                    <button class="btn btn-p"
                            [disabled]="!tipDirty[tip.key] || tipSaving()"
                            [title]="tipDirty[tip.key] ? '' : ('form.noChanges' | transloco)"
                            (click)="saveTooltip(tip.key, tipDrafts[tip.key])">
                      💾 {{ 'actions.save' | transloco }}
                    </button>
                  </div>
                </div>
              }
            }
          }

          <!-- Klucze spoza katalogu (legacy / ręcznie dodane wcześniej) -->
          @if (uncategorizedTooltips().length > 0) {
            <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:var(--gray-400);margin:24px 0 8px;padding-left:2px">
              {{ t('settings.tooltips.other') }}
            </div>
            @for (tip of uncategorizedTooltips(); track tip.key) {
              <div class="card" style="margin-bottom:12px;overflow:hidden">
                <div class="cat-header" style="padding:12px 20px;display:flex;align-items:center;gap:12px">
                  <code style="font-size:12px;font-family:monospace;color:oklch(from #7c3aed max(l, var(--text-min-l)) c h);background:color-mix(in srgb, #f3f0ff var(--tint-mix), var(--surface));padding:2px 8px;border-radius:4px">{{ tip.key }}</code>
                  <span class="cat-title" style="font-size:12px;color:var(--gray-600);font-weight:500">{{ tip.label }}</span>
                  <span style="flex:1"></span>
                  @if (tip.updated_by_name) {
                    <span class="field-meta">{{ tip.updated_by_name }} · {{ tip.updated_at | date:'dd.MM.yy HH:mm' }}</span>
                  }
                  <button class="btn btn-d btn-sm" style="flex-shrink:0"
                          (click)="deleteTooltip(tip.key)">🗑 {{ t('settings.actions.delete') }}</button>
                </div>
                <div style="padding:16px 20px;display:grid;grid-template-columns:1fr auto;gap:12px;align-items:end">
                  <textarea class="fi" style="width:100%;box-sizing:border-box;resize:vertical;min-height:60px;font-size:14px"
                            [(ngModel)]="tipDrafts[tip.key]"
                            (ngModelChange)="tipDirty[tip.key] = true"></textarea>
                  <button class="btn btn-p"
                          [disabled]="!tipDirty[tip.key] || tipSaving()"
                          [title]="tipDirty[tip.key] ? '' : ('form.noChanges' | transloco)"
                          (click)="saveTooltip(tip.key, tipDrafts[tip.key])">
                    💾 {{ 'actions.save' | transloco }}
                  </button>
                </div>
              </div>
            }
          }
        }


        <!-- TAB: Enrichment / ICP — sygnały ICP tenanta. Admin tenanta edytuje
             WYŁĄCZNIE swojego (endpoint bierze tenant z sesji); superadmin
             dostaje dodatkowo dropdown i edytuje dowolnego, tą samą logiką
             ekranu — patrz icpApiBase(). -->
        @if (activeTab() === 'icp') {
          <div style="background:color-mix(in srgb, #fff7ed var(--tint-mix), var(--surface));border:1px solid color-mix(in srgb, #fed7aa var(--tint-mix), var(--surface));border-radius:12px;padding:16px 20px;margin-bottom:24px;font-size:14px;color:oklch(from #9a3412 max(l, var(--text-min-l)) c h);display:flex;gap:12px;align-items:flex-start">
            <span style="font-size:18px;flex-shrink:0">🎯</span>
            <div>
              <strong>{{ t('settings.icp.introTitle') }}</strong> {{ t('settings.icp.intro') }}
            </div>
          </div>

          @if (auth.isSuperAdmin()) {
            <!-- Nazwa tenanta jest też POZA selectem, na stałe widoczna: bez tego
                 łatwo opublikować zmianę u złego klienta, bo cały ekran wygląda
                 identycznie dla każdego tenanta. -->
            <div class="icp-tenant-bar">
              <label class="fl" style="margin:0;white-space:nowrap">{{ t('settings.icp.tenantConfig') }}</label>
              <select class="fsel" style="min-width:240px"
                      [ngModel]="icpTenantId()"
                      (ngModelChange)="switchIcpTenant($event)"
                      [disabled]="icpLoading() || icpSaving()">
                @for (tenant of superAdminTenants(); track tenant.id) {
                  <option [value]="tenant.id">{{ tenant.name }}{{ tenant.id === auth.user()?.tenant_id ? ' ' + t('settings.icp.ownTenantSuffix') : '' }}</option>
                }
              </select>
              <span class="icp-tenant-current">{{ t('settings.icp.editing') }} <strong>{{ icpTenantName() }}</strong></span>
            </div>
          }

          @if (icpLoading()) {
            <div class="state-msg">{{ t('settings.icp.loading') }}</div>
          } @else if (icpError(); as err) {
            <div class="icp-error">
              <div><strong>{{ t('settings.icp.loadFailedTitle') }}</strong></div>
              <div style="margin-top:4px">{{ err }}</div>
              <button class="btn-secondary" style="margin-top:12px" (click)="loadIcpConfig()">{{ t('settings.icp.retry') }}</button>
            </div>
          } @else if (icpConfig(); as cfg) {

            <div class="icp-summary">
              <span>
                {{ t('settings.icp.pointsSum') }}
                <strong [style.color]="cfg.is_valid ? null : 'oklch(from #dc2626 max(l, var(--text-min-l)) c h)'">{{ cfg.final_max_score }} / 100</strong>
              </span>
            </div>
            @if (!cfg.is_valid) {
              <div class="hint-inline" style="margin-top:6px;color:oklch(from #dc2626 max(l, var(--text-min-l)) c h)">
                {{ t('settings.icp.draftInvalid', { score: cfg.final_max_score }) }}
              </div>
            }
            <!-- Wersja opublikowana = ta, której realnie używa enrichment; nie to
                 samo co stan roboczy na tej liście (config_revision).
                 Brak autora NIE znaczy "nie wiadomo kto" — wersje wstawiane
                 migracjami (aktualizacja wbudowanych defaultów po stronie CRM
                 Tree, np. 0288-0293) nie mają usera, bo nie stoi za nimi
                 człowiek. Każda zmiana zrobiona z UI zawsze ma autora. -->
            <div class="field-meta" style="margin-top:6px">
              @if (cfg.current_version) {
                {{ t('settings.icp.lastUpdateVersion') }} <strong>{{ cfg.current_version }}</strong>
                @if (cfg.current_version_published_at) { · {{ cfg.current_version_published_at | date:'dd.MM.yyyy HH:mm' }} }
                @if (cfg.current_version_author) {
                  · {{ cfg.current_version_author }}
                } @else {
                  · {{ t('settings.icp.systemUpdate') }}
                }
              } @else {
                {{ t('settings.icp.defaultConfig') }}
              }
            </div>

            <div class="icp-list">
              @for (row of icpRows(); track row.signal.id) {
                <div class="icp-row">
                  <div class="icp-row-main">
                    <button type="button" class="icp-toggle" [class.on]="row.active" [disabled]="icpSaving()"
                            [attr.aria-label]="row.active ? t('settings.icp.disableSignal') : t('settings.icp.enableSignal')"
                            (click)="toggleIcpSignalActive(row)"></button>
                    <div class="icp-row-text">
                      <div class="icp-row-name" [class.inactive]="!row.active">{{ row.signal.label }}</div>
                      <div class="icp-row-desc">{{ row.signal.short_description || row.signal.ai_definition }}</div>
                    </div>
                  </div>
                  <div class="icp-row-side">
                    <input type="number" min="0" class="icp-points-input" [(ngModel)]="row.points">
                    @if (isIcpRowDirty(row)) {
                      <button class="icp-save-check" [disabled]="icpSaving()" [title]="t('settings.actions.saveChanges')" (click)="saveIcpRowQuickFields(row)">✓</button>
                    }
                    <button class="btn-secondary" style="padding:4px 10px;font-size:12px" [disabled]="icpSaving()" (click)="openIcpEditModal(row.signal)">{{ t('settings.icp.edit') }}</button>
                    <button class="btn-danger-sm" style="padding:4px 10px;font-size:12px" [disabled]="icpSaving()" (click)="deleteIcpRow(row)">{{ t('settings.actions.delete') }}</button>
                  </div>
                </div>
              } @empty {
                <div class="icp-row"><span class="td-muted">{{ t('settings.icp.noSignals') }}</span></div>
              }
            </div>

            <div class="panel-footer">
              <button class="btn-primary" [disabled]="icpSaving()" (click)="openIcpEditModal(null)">+ {{ t('settings.icp.addSignal') }}</button>
            </div>
          }
        }

      </div>
    </div>

    <!-- ICP signal edit modal — the only place the full "jak rozpoznać ten
         sygnał" text is edited; the list only ever shows a truncated preview. -->
    @if (icpModalTarget() !== null) {
      <div class="modal-backdrop"
           (mousedown)="onIcpBackdropMouseDown($event)"
           (mouseup)="onIcpBackdropMouseUp($event)">
        <div class="modal" (click)="$event.stopPropagation()">
          <div class="modal-header">
            <h2>{{ icpModalTarget() === 'new' ? t('settings.icp.modal.newTitle') : t('settings.icp.modal.editTitle') }}</h2>
            <button class="btn-icon" (click)="closeIcpEditModal()">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </button>
          </div>
          <div class="modal-body">
            <div class="field">
              <label>{{ t('settings.icp.modal.name') }} <span class="req">*</span></label>
              <input [(ngModel)]="icpModalDraft.label" [placeholder]="t('settings.icp.modal.namePlaceholder')" [class.fi-err]="isIcpSubmitted && !icpModalDraft.label.trim()">
              @if (isIcpSubmitted && !icpModalDraft.label.trim()) { <span class="ferr">{{ t('settings.icp.modal.errors.name') }}</span> }
            </div>
            <div class="field">
              <label>{{ t('settings.icp.modal.definition') }} <span class="req">*</span></label>
              <textarea [(ngModel)]="icpModalDraft.ai_definition" rows="8"
                [placeholder]="t('settings.icp.modal.definitionPlaceholder')" [class.fi-err]="isIcpSubmitted && !icpModalDraft.ai_definition.trim()"></textarea>
              @if (isIcpSubmitted && !icpModalDraft.ai_definition.trim()) { <span class="ferr">{{ t('settings.icp.modal.errors.definition') }}</span> }
              <div class="hint">{{ t('settings.icp.modal.definitionHint') }}</div>
            </div>
            <div class="field">
              <label>{{ t('settings.icp.modal.shortDescription') }}</label>
              <textarea [(ngModel)]="icpModalDraft.short_description" rows="2" maxlength="500"
                [placeholder]="t('settings.icp.modal.shortDescriptionPlaceholder')"></textarea>
              <div class="hint">{{ t('settings.icp.modal.shortDescriptionHint') }}</div>
            </div>
            <div class="edit-grid">
              <div class="field">
                <label>{{ t('settings.icp.modal.points') }} <span class="req">*</span></label>
                <input type="number" min="0" [(ngModel)]="icpModalDraft.points">
              </div>
              <div class="field field-check">
                <label class="check-label">
                  <input type="checkbox" [(ngModel)]="icpModalDraft.active"> {{ t('settings.icp.modal.active') }}
                </label>
              </div>
            </div>
          </div>
          <div class="modal-footer">
            @if (isIcpSubmitted) { <wt-form-error-summary [count]="(icpModalDraft.label.trim() ? 0 : 1) + (icpModalDraft.ai_definition.trim() ? 0 : 1)" /> }
            <button class="btn-secondary" [disabled]="icpSaving()" (click)="closeIcpEditModal()">{{ 'actions.cancel' | transloco }}</button>
            <button class="btn-primary" [disabled]="icpSaving()"
                    (click)="saveIcpModalDraft()">
              {{ icpSaving() ? t('settings.icp.modal.saving') : ('actions.save' | transloco) }}
            </button>
          </div>
        </div>
      </div>
    }
    </ng-container>
  `,
  styles: [`
    #topbar { height:60px;background:var(--surface);border-bottom:1px solid var(--gray-200);display:flex;align-items:center;gap:8px;padding:0 24px;flex-shrink:0; }
    .page-title { font-family:'Sora',sans-serif;font-size:18px;font-weight:700;color:var(--gray-900); }
    .tsp { flex:1; }
    #content { flex:1;overflow-y:auto;padding:24px; }
    /* flex-wrap: zakładek jest już 9 (Etapy leada + Projekty za flagą) i przy
       kontenerze 820px nie mieszczą się w jednym rzędzie — bez zawijania
       wychodziły poza szary obszar. Zawijają się teraz pod spód. */
    .tabs { display:flex;flex-wrap:wrap;column-gap:4px;row-gap:4px;margin-bottom:24px;border-bottom:1px solid var(--gray-200);padding-bottom:0; }
    .tab-btn { background:none;border:none;padding:10px 16px;font-size:14px;font-weight:500;color:var(--gray-500);cursor:pointer;border-bottom:2.5px solid transparent;margin-bottom:-1px;white-space:nowrap;transition:all .15s;display:inline-flex;align-items:center;justify-content:center;gap:8px; }
    /* Ta sama grubość co reszta: pogrubienie poszerzało zakładkę i ostatnia spadała do kolejnego wiersza. */
    .tab-btn.active { color:var(--orange-dark);font-weight:500;border-bottom-color:var(--orange); }
    .tab-btn:hover:not(.active) { color:var(--gray-700); }
    .cat-header { padding:16px 20px;background:var(--gray-50);border-bottom:1px solid var(--gray-100);display:flex;align-items:center;gap:12px; }
    .cat-title { font-family:'Sora',sans-serif;font-size:14px;font-weight:700;color:var(--gray-900); }
    .field-label { font-size:14px;font-weight:600;color:var(--gray-900);margin-bottom:4px; }
    .field-desc { font-size:12px;color:var(--gray-500);line-height:1.5;margin-bottom:8px; }
    .field-meta { font-size:12px;color:var(--gray-400); }
    .field-err { font-size:12px;color:oklch(from #ef4444 max(l, var(--text-min-l)) c h); }
    .field-dirty { font-size:12px;color: var(--orange-text); }
    .fi-err { border-color:#EF4444 !important; }
    /* JSON list editor */
    .json-list { display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px; }
    .json-item { display:flex;align-items:center;gap:8px;background:var(--gray-100);border-radius:999px;padding:4px 12px;font-size:12px; }
    .json-item-val { font-weight:600;color:var(--gray-700); }
    .json-item-raw { color:var(--gray-400);font-family:monospace;font-size:10px; }
    .json-del { background:none;border:none;color:var(--gray-400);cursor:pointer;font-size:14px;padding:0 2px;line-height:1; }
    .json-del:hover { color:oklch(from #ef4444 max(l, var(--text-min-l)) c h); }
    .json-add-row { display:flex;gap:8px;align-items:center; }
    .loading-overlay { display:flex;align-items:center;justify-content:center;padding:60px; }
    .spinner { width:32px;height:32px;border:3px solid var(--gray-200);border-top-color:var(--orange);border-radius:50%;animation:spin .8s linear infinite; }
    @keyframes spin { to { transform:rotate(360deg); } }

    /* Etapy leada */
    .stage-list { border: 1px solid var(--gray-100); border-radius: 10px; overflow: hidden; }
    .stage-row {
      display: flex; align-items: center; gap: 12px; padding: 8px 12px;
      border-bottom: 1px solid var(--gray-100); background: var(--surface);
    }
    .stage-row:last-child { border-bottom: none; }
    .stage-row-add { background: var(--gray-50); }
    .stage-row-spacer { flex: 1; }
    .stage-ordinal {
      width: 20px; flex-shrink: 0; text-align: center; font-size: 12px; font-weight: 700;
      color: var(--gray-400); font-variant-numeric: tabular-nums;
    }
    .stage-kind-dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; margin: 0 6px; }
    .stage-kind { font-size: 12px; color: var(--gray-400); white-space: nowrap; }
    .stage-name-input {
      flex: 0 1 240px; min-width: 120px; padding: 6px 8px; font-size: 14px; font-weight: 600;
      color: var(--gray-800); background: var(--surface);
      border: 1px solid var(--gray-200); border-radius: 6px;
    }
    .stage-name-input:focus { outline: none; border-color: var(--orange); }
    .stage-name-input:disabled { background: var(--gray-50); color: var(--gray-400); }
    .stage-save {
      border: none; background: #16a34a; color: white; border-radius: 6px;
      padding: 4px 8px; font-size: 12px; font-weight: 700; cursor: pointer; flex-shrink: 0;
    }
    .stage-del {
      border: 1px solid color-mix(in srgb, #fecaca var(--tint-mix), var(--surface)); background: var(--gray-50); color: oklch(from #dc2626 max(l, var(--text-min-l)) c h);
      border-radius: 6px; padding: 4px 12px; font-size: 12px; font-weight: 600;
      cursor: pointer; flex-shrink: 0; min-width: 62px;
    }
    .stage-del:hover:not(:disabled) { background: #dc2626; border-color: #dc2626; color: white; }
    .stage-del:disabled { opacity: .4; cursor: not-allowed; }
    /* Etap, którego nie da się usunąć — zamiast martwego przycisku sam myślnik
       z wyjaśnieniem w tooltipie. */
    /* Zamiast martwego przycisku „Usuń" — znak zapytania z wyjaśnieniem w
       tooltipie, dlaczego tego etapu usunąć nie można. */
    .stage-no-del {
      min-width: 62px; text-align: center; flex-shrink: 0; cursor: help;
      font-size: 12px; font-weight: 700; color: var(--gray-400);
    }
    .stage-no-del:hover { color: var(--gray-700); }
    .stage-add {
      border: none; background: var(--orange-strong); color: white; border-radius: 6px;
      padding: 4px 12px; font-size: 12px; font-weight: 600; cursor: pointer; flex-shrink: 0;
    }
    .stage-add:disabled { opacity: .45; cursor: not-allowed; }

    /* Enrichment / ICP tab */
    .state-msg { color: var(--gray-500); font-size: 14px; padding: 24px 0; text-align: center; }

    /* Dostawca AI */
    .ai-row { display:flex; align-items:center; gap:12px; margin-bottom:8px; }
    .ai-label { flex:0 0 190px; font-size:14px; font-weight:600; color:var(--gray-800); }
    .ai-row .fsel, .ai-row .fi {
      flex:1; max-width:340px; padding:8px 10px; font-size:14px;
      border:1px solid var(--gray-200); border-radius:7px; background:var(--surface); color:var(--gray-800);
    }
    .ai-row .fi:focus, .ai-row .fsel:focus { outline:none; border-color:var(--orange); }
    .ai-sub { font-size:12px; color:var(--gray-400); margin:0 0 14px 202px; line-height:1.5; }
    .ai-models-state { display:block; margin-top:4px; color:var(--gray-400); font-style:italic; }
    .ai-link-btn {
      display:inline-block; margin-top:4px; padding:0; border:0; background:none;
      font-size:12px; color:var(--orange-dark); text-decoration:underline; cursor:pointer;
    }
    .ai-link-btn:disabled { color:var(--gray-400); cursor:default; }
    .ai-models-title {
      margin:18px 0 2px; font-size:12px; font-weight:700; letter-spacing:.04em;
      text-transform:uppercase; color:var(--gray-400);
    }
    /* Funkcja niedostępna u wybranego dostawcy: wiersz zostaje widoczny z podanym
       powodem, zamiast znikać — inaczej admin nie wiedziałby, że ją traci. */
    .ai-row-off .ai-label { color:var(--gray-400); font-weight:500; }
    .ai-unavailable {
      flex:1; min-width:0; font-size:12px; color:var(--gray-400);
      background:var(--gray-50); border:1px dashed var(--gray-200);
      border-radius:8px; padding:8px 10px;
    }
    .ai-hint-link { font-size:12px; color:oklch(from #1d4ed8 max(l, var(--text-min-l)) c h); text-decoration:none; white-space:nowrap; }
    .ai-hint-link:hover { text-decoration:underline; }
    .ai-badge { margin-left:auto; font-size:12px; font-weight:700; padding:4px 8px; border-radius:10px; }
    .ai-badge-ok  { background:color-mix(in srgb, #dcfce7 var(--tint-mix), var(--surface)); color:oklch(from #166534 max(l, var(--text-min-l)) c h); border:var(--pill-border); }
    .ai-badge-bad { background:color-mix(in srgb, #fee2e2 var(--tint-mix), var(--surface)); color:oklch(from #991b1b max(l, var(--text-min-l)) c h); border:var(--pill-border); }
    .ai-badge-off { background:var(--gray-100); color:var(--gray-500); border:var(--pill-border); }
    .ai-error {
      background:var(--gray-50); border:1px solid color-mix(in srgb, #fecaca var(--tint-mix), var(--surface)); color:oklch(from #991b1b max(l, var(--text-min-l)) c h);
      border-radius:8px; padding:10px 12px; font-size:12px; margin-bottom:14px;
    }
    .ai-ok {
      background:var(--gray-50); border:1px solid color-mix(in srgb, #bbf7d0 var(--tint-mix), var(--surface)); color:oklch(from #166534 max(l, var(--text-min-l)) c h);
      border-radius:8px; padding:10px 12px; font-size:12px; margin-top:14px;
    }
    .td-muted { color: var(--gray-500); font-size: 14px; }
    .hint { font-size: 12px; color: var(--gray-400); margin-top: 4px; }
    .hint-inline { font-size: 12px; color: var(--gray-400); font-weight: 400; }
    .req { color: oklch(from #dc2626 max(l, var(--text-min-l)) c h); }
    .badge { display: inline-block; padding: 2px 10px; border-radius: 99px; font-size: 12px; font-weight: 500; }
    .badge-off { background: var(--gray-100); color: var(--gray-500); border:var(--pill-border); }
    .panel-footer { display: flex; gap: 8px; justify-content: flex-end; margin-top: 20px; }

    .icp-tenant-bar {
      display: flex; flex-wrap: wrap; align-items: center; gap: 10px 14px;
      padding: 12px 16px; margin-bottom: 14px; border-radius: 10px;
      background: color-mix(in srgb, #eff6ff var(--tint-mix), var(--surface)); border: 1px solid color-mix(in srgb, #bfdbfe var(--tint-mix), var(--surface));
    }
    .icp-tenant-current { font-size: 12px; color: oklch(from #1d4ed8 max(l, var(--text-min-l)) c h); margin-left: auto; }
    .icp-summary {
      display: flex; flex-wrap: wrap; align-items: center; gap: 6px 16px;
      padding: 10px 16px; font-size: 12px; color: var(--gray-600);
      background: var(--gray-50); border: 1px solid var(--gray-100); border-radius: 8px;
    }
    .icp-error {
      border: 1px solid color-mix(in srgb, #fecaca var(--tint-mix), var(--surface)); background: var(--gray-50); color: oklch(from #991b1b max(l, var(--text-min-l)) c h);
      border-radius: 10px; padding: 16px 18px; font-size: 14px;
    }
    .icp-list { border: 1px solid var(--gray-100); border-radius: 12px; overflow: hidden; margin-top: 16px; }
    .icp-row {
      display: flex; align-items: flex-start; justify-content: space-between; gap: 12px;
      padding: 10px 14px; border-bottom: 1px solid var(--gray-100); background: var(--surface);
    }
    .icp-row:last-child { border-bottom: none; }
    .icp-row-main { display: flex; align-items: flex-start; gap: 10px; min-width: 0; flex: 1; }
    .icp-row-text { min-width: 0; }
    .icp-row-name { font-size: 14px; font-weight: 600; color: var(--gray-800); }
    .icp-row-name.inactive { color: var(--gray-400); font-weight: 500; }
    .icp-row-desc {
      font-size: 12px; color: var(--gray-500); margin-top: 2px; max-width: 480px;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .icp-row-side { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
    .icp-points-input {
      width: 40px; padding: 4px 4px; border: 1px solid var(--gray-200); border-radius: 6px;
      font-size: 12px; text-align: center;
    }
    .icp-save-check {
      width: 22px; height: 22px; border-radius: 50%; border: none; background: color-mix(in srgb, #dcfce7 var(--tint-mix), var(--surface)); color: oklch(from #16a34a max(l, var(--text-min-l)) c h);
      cursor: pointer; font-size: 12px; line-height: 1; display: inline-flex; align-items: center; justify-content: center;
    }
    .icp-save-check:disabled { opacity: .55; cursor: not-allowed; }
    .icp-toggle {
      position: relative; width: 32px; height: 18px; border-radius: 999px; border: none; cursor: pointer;
      background: var(--gray-200); flex-shrink: 0; margin-top: 2px; transition: background .15s; padding: 0;
    }
    .icp-toggle::after {
      content: ''; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%;
      background: var(--surface); transition: left .15s; box-shadow: 0 1px 2px rgba(0,0,0,.25);
    }
    .icp-toggle.on { background: #16a34a; }
    .icp-toggle.on::after { left: 16px; }
    .icp-toggle:disabled { opacity: .55; cursor: not-allowed; }

    /* ICP modal */
    .modal-backdrop {
      position: fixed; inset: 0; background: rgba(0,0,0,.45);
      display: flex; align-items: center; justify-content: center; z-index: 1000;
    }
    .modal { background: var(--surface); border-radius: 12px; width: 480px; max-width: 95vw; box-shadow: 0 12px 39px rgba(0,0,0,0.163); }
    .modal-header {
      display: flex; align-items: center; justify-content: space-between;
      padding: 20px 24px 16px; border-bottom: 1px solid var(--gray-200);
    }
    .modal-header h2 { margin: 0; font-size: 16px; font-weight: 600; }
    .modal-body { padding: 24px; display: flex; flex-direction: column; gap: 16px; }
    .modal-footer {
      display: flex; gap: 8px; justify-content: flex-end;
      padding: 16px 24px; border-top: 1px solid var(--gray-200);
    }
    .btn-icon {
      width: 30px; height: 30px; border-radius: 6px; border: none; background: none;
      cursor: pointer; color: var(--gray-500);
      display: flex; align-items: center; justify-content: center; transition: background .12s, color .12s;
    }
    .btn-icon:hover { background: var(--gray-100); color: var(--gray-700); }
    .btn-icon svg { width: 15px; height: 15px; }
    .edit-grid {
      display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
      gap: 12px 16px;
    }
    .field label { display: block; font-size: 12px; font-weight: 600; color: var(--gray-600); margin-bottom: 4px; }
    .field input:not([type=checkbox]) {
      width: 100%; padding: 8px 10px; border: 1px solid var(--gray-300);
      border-radius: 6px; font-size: 14px; background: var(--surface); box-sizing: border-box;
    }
    .field input:focus, .field textarea:focus { outline: none; border-color: var(--orange); box-shadow: 0 0 0 2px rgba(59,170,93,.15); }
    .field textarea {
      width: 100%; padding: 8px 10px; border: 1px solid var(--gray-300);
      border-radius: 6px; font-size: 14px; background: var(--surface); box-sizing: border-box;
      font-family: inherit; resize: vertical;
    }
    .field-check { display: flex; align-items: flex-end; padding-bottom: 2px; }
    .check-label { display: flex; align-items: center; gap: 8px; font-size: 14px; color: var(--gray-700); cursor: pointer; }
    .btn-primary {
      padding: 8px 18px; background: var(--orange-strong); color: white;
      border: none; border-radius: 7px; font-size: 14px; font-weight: 500;
      cursor: pointer; transition: background .12s;
    }
    .btn-primary:hover:not(:disabled) { background: var(--orange-dark); }
    .btn-primary:disabled { opacity: .55; cursor: not-allowed; }
    .btn-secondary {
      padding: 8px 18px; background: var(--surface); color: var(--gray-700);
      border: 1px solid var(--gray-300); border-radius: 7px; font-size: 14px;
      cursor: pointer; transition: background .12s;
    }
    .btn-secondary:hover { background: var(--gray-50); }
    .btn-danger-sm {
      padding: 6px 12px; background: color-mix(in srgb, #fee2e2 var(--tint-mix), var(--surface)); color: oklch(from #dc2626 max(l, var(--text-min-l)) c h);
      border: 1px solid #fca5a5; border-radius: 6px; font-size: 12px; cursor: pointer;
      transition: background .12s;
    }
    .btn-danger-sm:hover:not(:disabled) { background: color-mix(in srgb, #fecaca var(--tint-mix), var(--surface)); }
    .btn-danger-sm:disabled { opacity: .55; cursor: not-allowed; }
    .survey-link {
      display: flex; align-items: center; gap: 12px; margin-bottom: 20px; padding: 12px 18px;
      background: var(--orange-pale); border: 1px solid var(--orange); border-radius: 10px;
      font-size: 14px; color: var(--gray-800); text-decoration: none;
    }
    .survey-link:hover { background: var(--surface); }
    .survey-link-cta { margin-left: auto; font-weight: 600; color: var(--orange-dark); white-space: nowrap; }
    @media (max-width: 767px) {
      #topbar .page-title { flex: 1 1 100%; }
      .survey-link { flex-wrap: wrap; align-items: flex-start; }
      .survey-link > span:nth-child(2) { flex: 1 1 0; min-width: 0; }
      .survey-link-cta { flex: 1 1 100%; margin-left: 30px; }
    }
  `],
})
export class SettingsComponent implements OnInit {
  private settingsSvc = inject(AppSettingsService);
  private aiConfigSvc = inject(AiConfigService);
  private tenantFieldsSvc = inject(TenantFieldsService);
  private leadStages  = inject(LeadStagesService);
  private toast       = inject(ToastService);

  // ── Pola dodatkowe formatek (lead / partner / dokument) ───────────────────
  // Definiowane przez admina tenanta, odpowiednik pól dodatkowych w Projektach.
  // Trzymane razem dla wszystkich trzech formatek, bo API zwraca je jednym
  // żądaniem i każda mutacja oddaje pełny, świeży komplet.
  fieldDefinitions = signal<TenantFieldDefinitions>({ lead: [], partner: [], document: [] });

  loadFieldDefinitions(): void {
    this.tenantFieldsSvc.get().subscribe({
      next: res => this.fieldDefinitions.set(res.definitions),
      error: () => { /* brak pól to nie powód, żeby psuć cały ekran ustawień */ },
    });
  }

  // ── Dostawcy AI (klucz tenanta, osobno dla każdej funkcji) ────────────────
  // Każda funkcja AI ma własnego dostawcę, klucz i model — klient może mieć
  // enrichment na tanim dostawcy, a „Znajdź konkurencję" na innym. Szczegóły
  // jednego wiersza obsługuje AiPurposeRowComponent; tutaj zostaje tylko
  // wczytanie całości i rozdanie jej wierszom.
  //
  // Klucz nie wraca z API — po zapisie widać wyłącznie 4 ostatnie znaki.
  aiLoading   = signal(false);
  aiConfig    = signal<Record<string, AiConfig>>({});
  aiProviders = signal<AiProviderOption[]>([]);
  aiPurposes  = signal<AiPurpose[]>([]);

  /**
   * Dostawcy skonfigurowani już przy którejkolwiek funkcji, z hintem klucza.
   * Wiersz nieskonfigurowanej funkcji oferuje ich jednym kliknięciem — klucz
   * jest już zapisany, więc nie trzeba go wklejać po raz drugi.
   */
  aiSavedProviders = computed(() => {
    const seen = new Map<string, SavedProvider>();
    for (const config of Object.values(this.aiConfig())) {
      if (seen.has(config.provider)) continue;
      seen.set(config.provider, {
        provider: config.provider, hint: config.api_key_hint, apiAddress: config.base_url,
      });
    }
    return [...seen.values()];
  });

  private hasAiModule = computed(() =>
    this.auth.hasFeature('prospects')
    || this.auth.hasFeature('call_analysis')
    || this.auth.hasFeature('seo_bot'));

  /** The mobile app's form assistant works on leads, partners and project tasks. */
  private hasFormAssistant = computed(() =>
    this.auth.hasFeature('leads')
    || this.auth.hasFeature('partner_registry')
    || this.auth.hasFeature('projects'));

  /**
   * Konfiguracja AI jest pokazywana tylko tenantowi, który ma włączony
   * jakikolwiek moduł z niej korzystający. Bez nich byłaby samym szumem.
   */
  aiFeatureEnabled = computed(() => this.hasAiModule() || this.hasFormAssistant());

  /**
   * A tenant with CRM or Projects alone gets just the assistant row: the other
   * features belong to modules it does not have.
   */
  visibleAiPurposes = computed(() => this.hasAiModule() || this.aiForeignTenantId()
    ? this.aiPurposes()
    : this.aiPurposes().filter(purpose => purpose.key === AI_ASSISTANT_PURPOSE));

  switchAiTenant(tenantId: string): void {
    if (!tenantId || tenantId === this.aiTenantId()) return;
    this.aiTenantId.set(tenantId);
    this.loadAiConfig();
  }

  loadAiConfig(): void {
    if (!this.aiFeatureEnabled() && !this.auth.isSuperAdmin()) return;
    const tenantId = this.aiForeignTenantId();
    this.aiLoading.set(true);
    this.aiConfigSvc.get(tenantId).subscribe({
      next: res => {
        this.aiProviders.set(res.providers);
        this.aiPurposes.set(res.purposes);
        this.aiConfig.set(res.config);
        this.aiLoading.set(false);
        this.recheckFailedAiConfigs(res.config, tenantId);
      },
      error: () => this.aiLoading.set(false),
    });
  }

  /**
   * Status funkcji AI jest zapamiętany z ostatniego sprawdzenia, więc sam z
   * siebie nigdy się nie zmienia — admin, który doładował konto u dostawcy,
   * widziałby „brak środków" bez końca, a panel nie ma przycisku do ponownego
   * sprawdzenia. Dlatego odpytujemy dostawcę przy wejściu na ekran, ale tylko
   * dla statusu `error` (przejściowy: brak środków, limit, sieć). Statusu
   * `invalid` nie ponawiamy — dostawca odrzucił klucz albo model, więc do
   * zmiany w ustawieniach ponowienie nic nie wniesie, a każde kosztuje realne
   * (drobne) wywołanie modelu. Odstęp chroni przed serią wywołań, gdy ktoś
   * przeklikuje zakładki tam i z powrotem.
   */
  private recheckFailedAiConfigs(config: Record<string, AiConfig>, tenantId: string | null): void {
    const RECHECK_AFTER_MS = 60_000;
    const now = Date.now();
    const stale = Object.values(config).filter(c => {
      if (c.status !== 'error') return false;
      const checkedAt = c.last_checked_at ? Date.parse(c.last_checked_at) : 0;
      return !Number.isFinite(checkedAt) || now - checkedAt > RECHECK_AFTER_MS;
    });
    for (const cfg of stale) {
      this.aiConfigSvc.recheck(cfg.purpose, tenantId).subscribe({
        next: res => this.aiConfig.update(current => ({
          ...current,
          [res.purpose]: { ...current[res.purpose], status: res.status, last_error: res.last_error },
        })),
        // Nieudane ponowienie zostawia status taki, jaki był — nie ma sensu
        // zamieniać jednego błędu na drugi, gorszy.
        error: () => undefined,
      });
    }
  }

  auth                = inject(AuthService);
  private transloco     = inject(TranslocoService);
  private readonly tenantLabels = inject(TenantDefaultLabels);
  private localeService = inject(LocaleService);

  loading   = signal(true);
  saving    = signal(false);
  fields    = signal<SettingField[]>([]);
  activeTab = signal<Tab>('global');

  private http        = inject(HttpClient);
  allUsers            = signal<{id:string;display_name:string}[]>([]);
  private templateDrafts = new Map<string, any[]>();

  // ── Grupy użytkowników ────────────────────────────────────────────────────
  groups        = signal<any[]>([]);
  groupsLoading = signal(false);
  groupSaving   = signal(false);
  groupError    = signal('');
  newGroup      = { name: '', display_name: '', description: '', has_owner_restriction: false };
  private groupsLoaded = false;

  loadGroups(): void {
    if (this.groupsLoaded) return;
    this.groupsLoading.set(true);
    this.http.get<any[]>(`${environment.apiUrl}/admin/settings/groups`).subscribe({
      next: list => {
        this.groups.set(list);
        this.groupsLoading.set(false);
        this.groupsLoaded = true;
      },
      error: () => this.groupsLoading.set(false),
    });
  }

  addGroup(): void {
    const { name, display_name, description, has_owner_restriction } = this.newGroup;
    this.isGroupSubmitted = !name.trim() || !display_name.trim();
    if (this.isGroupSubmitted) return;
    this.groupSaving.set(true);
    this.groupError.set('');
    this.http.post<any>(`${environment.apiUrl}/admin/settings/groups`, {
      name: name.trim(), display_name: display_name.trim(),
      description: description.trim() || null, has_owner_restriction,
    }).subscribe({
      next: created => {
        this.groups.update(list => [...list, created].sort((a, b) => a.name.localeCompare(b.name)));
        this.newGroup = { name: '', display_name: '', description: '', has_owner_restriction: false };
        this.groupSaving.set(false);
        this.toast.success(this.transloco.translate('admin.settings.groups.added', { name: created.display_name }));
      },
      error: err => {
        this.groupError.set(localizedApiErrorMessage(err?.error?.error, this.transloco) ?? this.transloco.translate('admin.settings.groups.addFailed'));
        this.groupSaving.set(false);
      },
    });
  }

  // ── Edytor szablonów onboardingowych ─────────────────────────────────────
  getTemplates(field: any): any[] {
    if (!this.templateDrafts.has(field.key)) {
      try {
        const raw = field.draft || field.value || '[]';
        this.templateDrafts.set(field.key, JSON.parse(String(raw)));
      } catch {
        this.templateDrafts.set(field.key, []);
      }
    }
    return this.templateDrafts.get(field.key)!;
  }

  onTemplatesChange(field: any): void {
    const tpls = this.templateDrafts.get(field.key) || [];
    field.draft = JSON.stringify(tpls);
    field.dirty = true;
    this.fields.update(f => [...f]);
  }

  updateTemplate(field: any, idx: number, prop: string, value: any): void {
    const tpls = this.getTemplates(field);
    if (tpls[idx]) {
      tpls[idx] = { ...tpls[idx], [prop]: value };
      this.templateDrafts.set(field.key, tpls);
      field.draft = JSON.stringify(tpls);
      field.dirty = true;
      this.fields.update(f => [...f]);
    }
  }

  addTemplate(field: any): void {
    const tpls = this.getTemplates(field); // ensures cache exists
    tpls.push({ id: 'tpl_' + Date.now(), title: '', type: 'task', step: 0, standard: false, assignee: null, days: null });
    this.templateDrafts.set(field.key, [...tpls]); // update cache with new array
    field.draft = JSON.stringify(tpls);
    field.dirty = true;
    this.fields.update(f => [...f]);
  }

  addLeadSource(field: any): void {
    const items = this.getTemplates(field);
    items.push({ value: '', label: '', group: null });
    this.templateDrafts.set(field.key, [...items]);
    field.draft = JSON.stringify(items);
    field.dirty = true;
    this.fields.update(f => [...f]);
  }

  removeTemplate(field: any, idx: number): void {
    const tpls = this.getTemplates(field);
    tpls.splice(idx, 1);
    this.templateDrafts.set(field.key, [...tpls]);
    field.draft = JSON.stringify(tpls);
    field.dirty = true;
    this.fields.update(f => [...f]);
  }

  deleteGroup(g: any): void {
    if (g.member_count > 0 || g.document_count > 0) {
      this.toast.info(this.transloco.translate('admin.settings.groups.cannotDelete'));
      return;
    }
    if (!confirm(this.transloco.translate('admin.settings.groups.deleteConfirm', { name: this.groupDisplayName(g) }))) return;
    this.http.delete(`${environment.apiUrl}/admin/settings/groups/${g.id}`).subscribe({
      next: () => {
        this.groups.update(list => list.filter(x => x.id !== g.id));
        this.toast.success(this.transloco.translate('admin.settings.groups.deleted', { name: this.groupDisplayName(g) }));
      },
      error: err => this.toast.error(localizedApiErrorMessage(err?.error?.error, this.transloco) ?? this.transloco.translate('admin.settings.groups.deleteFailed')),
    });
  }

  // buffer for new JSON items
  jsonNewItem: Record<string, string> = {};

  dirty = computed(() => this.fields().some(f => f.dirty));

  previewRedDays  = computed(() => Number(this.fields().find(x => x.key === 'expiration_red_days')?.draft)  || 90);
  previewSoonDays = computed(() => Number(this.fields().find(x => x.key === 'expiration_soon_days')?.draft) || 30);

  globalCategories = computed(() => {
    const byCategory: Record<string, SettingField[]> = {};
    for (const f of this.fields().filter(f => GLOBAL_CATEGORIES.includes(f.category) && !DOC_DICT_KEYS.includes(f.key))) {
      (byCategory[f.category] ??= []).push(f);
    }
    return Object.entries(byCategory).map(([key, flds]) => ({
      key,
      label: CATEGORY_LABELS[key] ? this.transloco.translate(CATEGORY_LABELS[key].labelKey) : key,
      icon:  CATEGORY_LABELS[key]?.icon  ?? '⚙️',
      fields: flds,
    }));
  });

  crmFields     = computed(() => this.fields().filter(f => f.category === 'crm' && !CRM_DICT_KEYS.includes(f.key) && !f.key.startsWith('churn_') && !f.key.startsWith('health_')));
  docFields     = computed(() => this.fields().filter(f => DOC_DICT_KEYS.includes(f.key)));
  crmDictFields = computed(() => this.fields().filter(f => CRM_DICT_KEYS.includes(f.key)));
  tooltipFields = computed(() => this.fields().filter(f => f.category === 'tooltip').sort((a, b) => a.key.localeCompare(b.key)));

  churnFields      = computed(() => this.fields().filter(f => f.key.startsWith('churn_')));
  churnDayFields   = computed(() => this.churnFields().filter(f => f.key.startsWith('churn_days')));
  churnSalesFields = computed(() => this.churnFields().filter(f => f.key.startsWith('churn_sales')));
  churnRiskFields  = computed(() => this.churnFields().filter(f => f.key.startsWith('churn_risk')));
  churnTimeField   = computed(() => this.fields().find(f => f.key === 'churn_daily_run_time'));

  healthFields      = computed(() => this.fields().filter(f => f.key.startsWith('health_')));
  healthActFields   = computed(() => this.healthFields().filter(f => f.key.startsWith('health_act')));
  healthRevFields   = computed(() => this.healthFields().filter(f => f.key.startsWith('health_rev')));
  healthLevelFields = computed(() => this.healthFields().filter(f => f.key.startsWith('health_good') || f.key.startsWith('health_warn')));

  // ── Tooltips CRUD ─────────────────────────────────────────────────────────
  newTipScreen   = '';
  newTipLabelKey = '';
  newTipValue    = '';
  tipSaving      = signal(false);
  tipError       = signal('');
  tipDrafts:     Record<string, string> = {};
  tipDirty:      Record<string, boolean> = {};

  get catalogScreens(): string[] { return [...new Set(TOOLTIP_CATALOG.map(e => e.screen))]; }
  get catalogForScreen(): TooltipCatalogEntry[] {
    return TOOLTIP_CATALOG.filter(e => e.screen === this.newTipScreen);
  }

  tooltipFieldsForScreen(screen: string): SettingField[] {
    const keys = new Set(TOOLTIP_CATALOG.filter(e => e.screen === screen).map(e => e.key));
    return this.tooltipFields().filter(f => keys.has(f.key));
  }

  uncategorizedTooltips = computed(() => {
    const catalogKeys = new Set(TOOLTIP_CATALOG.map(e => e.key));
    return this.tooltipFields().filter(f => !catalogKeys.has(f.key));
  });

  catalogEntry(key: string): TooltipCatalogEntry | undefined {
    return TOOLTIP_CATALOG.find(e => e.key === key);
  }

  isAlreadyDefined(key: string): boolean {
    return this.tooltipFields().some(t => t.key === key);
  }

  onNewTipScreenChange(): void {
    this.newTipLabelKey = '';
  }

  ngOnInit(): void {
    // Karta dostawcy AI stoi w zakładce otwieranej domyślnie, więc wczytujemy ją od razu.
    this.loadSuperAdminTenants();
    this.loadAiConfig();
    this.loadFieldDefinitions();
    // Załaduj listę userów dla edytora szablonów onboarding
    this.http.get<any[]>(`${environment.apiUrl}/admin/users?limit=200`).subscribe({
      next: r => this.allUsers.set((r as any)?.data || r),
      error: () => {},
    });
    this.settingsSvc.reload().then(() => {
      this.buildFields(this.settingsSvc.meta());
      this.loading.set(false);
    });
  }

  private buildFields(meta: AppSettingsMeta[]): void {
    this.templateDrafts.clear();
    this.fields.set(meta.map(m => ({
      key:             m.key,
      label:           m.label,
      description:     m.description,
      value_type:      m.value_type as any,
      category:        m.category,
      updated_at:      m.updated_at,
      updated_by_name: m.updated_by_name,
      draft:           m.value,
      dirty:           false,
      error:           '',
    })));
    this.jsonNewItem = {};
    for (const m of meta) if (m.value_type === 'json') this.jsonNewItem[m.key] = '';

    // Sync tooltip drafts (preserve dirty edits)
    this.tipDrafts = {};
    this.tipDirty  = {};
    for (const m of meta.filter(x => x.category === 'tooltip')) {
      this.tipDrafts[m.key] = m.value ?? '';
    }
  }

  addTooltip(): void {
    const key   = this.newTipLabelKey;
    const value = this.newTipValue.trim();
    if (!key)   { this.tipError.set(this.transloco.translate('admin.settings.tooltips.errors.chooseLabel')); return; }
    if (!value) { this.tipError.set(this.transloco.translate('admin.settings.tooltips.errors.contentRequired')); return; }
    const entry = this.catalogEntry(key);
    // The label is stored with the tooltip, so it is saved in the admin's current language.
    const label = entry
      ? `${this.transloco.translate('admin.settings.tooltips.screens.' + entry.screen)} › ${this.transloco.translate('admin.settings.tooltips.catalog.' + entry.labelKey)}`
      : key;
    this.tipError.set('');
    this.tipSaving.set(true);
    this.http.post(`${environment.apiUrl}/admin/settings/tooltips`, { key, label, value }).subscribe({
      next: () => {
        this.newTipScreen = ''; this.newTipLabelKey = ''; this.newTipValue = '';
        this.tipSaving.set(false);
        this.toast.success(this.transloco.translate('admin.settings.tooltips.added'));
        this.settingsSvc.reload().then(() => this.buildFields(this.settingsSvc.meta()));
      },
      error: err => { this.tipError.set(localizedApiErrorMessage(err?.error?.error, this.transloco) ?? this.transloco.translate('admin.settings.errors.saveFailed')); this.tipSaving.set(false); },
    });
  }

  saveTooltip(key: string, value: string): void {
    const f = this.tooltipFields().find(t => t.key === key);
    if (!f) return;
    this.tipSaving.set(true);
    this.http.post(`${environment.apiUrl}/admin/settings/tooltips`, { key, label: f.label, value: value.trim() }).subscribe({
      next: () => {
        this.tipDirty[key] = false;
        this.tipSaving.set(false);
        this.toast.success(this.transloco.translate('admin.settings.tooltips.saved', { key }));
        this.settingsSvc.reload().then(() => this.buildFields(this.settingsSvc.meta()));
      },
      error: err => { this.toast.error(localizedApiErrorMessage(err?.error?.error, this.transloco) ?? this.transloco.translate('admin.settings.errors.saveFailed')); this.tipSaving.set(false); },
    });
  }

  deleteTooltip(key: string): void {
    if (!confirm(this.transloco.translate('admin.settings.tooltips.deleteConfirm', { key }))) return;
    this.http.delete(`${environment.apiUrl}/admin/settings/tooltips/${encodeURIComponent(key)}`).subscribe({
      next: () => {
        this.toast.success(this.transloco.translate('admin.settings.tooltips.deleted', { key }));
        this.settingsSvc.reload().then(() => this.buildFields(this.settingsSvc.meta()));
      },
      error: err => this.toast.error(localizedApiErrorMessage(err?.error?.error, this.transloco) ?? this.transloco.translate('admin.settings.tooltips.deleteFailed')),
    });
  }

  onFieldChange(field: SettingField): void {
    field.dirty = true;
    field.error = '';
    if (field.value_type === 'number') {
      const n = Number(field.draft);
      if (isNaN(n) || n < 0) field.error = this.transloco.translate('admin.settings.fields.errors.nonNegativeNumber');
    }
    this.fields.update(fs => [...fs]);
  }

  // JSON list helpers
  jsonItems(field: SettingField): string[] {
    try { return JSON.parse(field.draft); } catch { return []; }
  }

  /** Zwraca elementy posortowane alfabetycznie — tylko dla wybranych kluczy */
  private readonly SORTED_KEYS = new Set(['doc_types', 'crm_contact_titles']);

  displayItems(field: SettingField): string[] {
    const items = this.jsonItems(field);
    if (this.SORTED_KEYS.has(field.key)) {
      return [...items].sort((a, b) =>
        (this.jsonItemLabel(field.key, a)).localeCompare(this.jsonItemLabel(field.key, b), this.localeService.activeLocale())
      );
    }
    return items;
  }

  jsonItemLabel(key: string, item: string): string {
    const labels = JSON_ITEM_LABELS[key];
    if (labels?.codes.includes(item)) {
      return this.transloco.translate(`admin.settings.itemLabels.${labels.group}.${item}`);
    }
    const dictionary = FREE_TEXT_DICTIONARIES[key];
    return dictionary ? this.tenantLabels.label(dictionary, item) : item;
  }

  /**
   * Nazwa i opis ustawienia siedzą w `app_settings` (kolumny label/description),
   * zaseedowane po polsku per tenant — bez tego tłumaczenia cały ekran Ustawień
   * pokazywałby polskie teksty niezależnie od języka. Tłumaczenie po kluczu
   * ustawienia, a gdy go nie ma, zostaje wartość z bazy: nowe ustawienie dodane
   * migracją pokaże się od razu, tylko jeszcze nieprzetłumaczone.
   * Kropki w kluczach (`prospect.ai_provider`) zamieniamy na `_`, bo inaczej
   * rozbiłyby się na kolejne poziomy drzewa tłumaczeń.
   */
  fieldLabel(field: SettingField): string {
    return this.settingText(field.key, 'label') ?? field.label;
  }

  fieldDescription(field: SettingField): string {
    return this.settingText(field.key, 'description') ?? field.description;
  }

  private settingText(key: string, field: 'label' | 'description'): string | null {
    const path = `admin.settings.catalog.${key.replace(/\./g, '_')}.${field}`;
    const value = this.transloco.translate(path);
    return value && value !== path ? value : null;
  }

  /**
   * Display name and description of a permission group (`group_profiles`) are
   * seeded and editable by the tenant admin, so only an unchanged default is
   * translated. The technical `g.name` stays untouched — the CSV import uses it.
   */
  groupDisplayName(g: { display_name?: string | null }): string {
    return this.tenantLabels.label('groups', g.display_name);
  }

  groupDescription(g: { description?: string | null }): string {
    return this.tenantLabels.label('groupDescriptions', g.description);
  }

  addJsonItem(field: SettingField): void {
    const val = (this.jsonNewItem[field.key] || '').trim();
    if (!val) return;
    const items = this.jsonItems(field);
    if (items.includes(val)) { field.error = this.transloco.translate('admin.settings.fields.errors.valueExists'); this.fields.update(fs => [...fs]); return; }
    items.push(val);
    field.draft = JSON.stringify(items);
    field.dirty = true;
    field.error = '';
    this.jsonNewItem[field.key] = '';
    this.fields.update(fs => [...fs]);
  }

  removeJsonItem(field: SettingField, idx: number): void {
    const items = this.jsonItems(field);
    items.splice(idx, 1);
    field.draft = JSON.stringify(items);
    field.dirty = true;
    this.fields.update(fs => [...fs]);
  }

  resetDrafts(): void {
    this.buildFields(this.settingsSvc.meta());
  }

  saveAll(): void {
    const dirtyFields = this.fields().filter(f => f.dirty && !f.error);
    if (!dirtyFields.length) return;

    const updates: Record<string, any> = {};
    for (const f of dirtyFields) {
      if (f.value_type === 'number')       updates[f.key] = Number(f.draft);
      else if (f.value_type === 'boolean') updates[f.key] = f.draft === 'true';
      else if (f.value_type === 'json')    updates[f.key] = JSON.stringify(this.jsonItems(f));
      else                                 updates[f.key] = f.draft;
    }

    this.saving.set(true);
    this.settingsSvc.save(updates).subscribe({
      next: (res) => {
        this.settingsSvc.settings.set({ ...res.settings });
        this.settingsSvc.meta.set(res.meta);
        this.buildFields(res.meta);
        this.saving.set(false);
        this.toast.success(this.transloco.translate('admin.settings.saved', { count: dirtyFields.length }));
      },
      error: (err) => {
        this.saving.set(false);
        this.toast.error(localizedApiErrorMessage(err?.error?.error, this.transloco) ?? this.transloco.translate('admin.settings.errors.settingsSaveFailed'));
      },
    });
  }

  // ── Lead stages tab ────────────────────────────────────────────────────────
  // What a tenant admin may change, and what it costs, is decided by the backend
  // (leadStageService.js): renaming is always allowed, because the stage code
  // that reports and lead records use never changes. Removing or disabling a
  // stage is refused for system stages and for stages that still hold leads —
  // the panel shows both so the refusal is never a surprise.
  stagesLoading = signal(false);
  stagesSaving  = signal(false);
  // Osobny stan błędu, żeby 403/5xx nie wyglądało jak poprawnie wczytana,
  // pusta lista etapów (ta sama lekcja co w zakładce ICP).
  stagesError   = signal<string | null>(null);
  stageRows     = signal<LeadStageRow[]>([]);
  maxOpenStages = signal(10);
  newStageLabel = '';


  loadLeadStages(): void {
    this.stagesLoading.set(true);
    this.stagesError.set(null);
    this.leadStages.list().subscribe({
      next: res => {
        this.maxOpenStages.set(res.max_open_stages);
        this.stageRows.set(res.stages.map(stage => this.toStageRow(stage)));
        this.leadStages.applyToApp(res.stages);
        this.stagesLoading.set(false);
      },
      error: err => {
        this.stagesError.set(localizedApiErrorMessage(err?.error?.error, this.transloco) || this.transloco.translate('admin.settings.leadStages.loadFailedTitle'));
        this.stagesLoading.set(false);
      },
    });
  }

  /**
   * Pole nazwy jest WYPEŁNIONE aktualną nazwą etapu, a nie puste z nazwą w
   * placeholderze. Inaczej nie da się jej zaznaczyć, poprawić jednej litery ani
   * skrócić — trzeba przepisać od zera. Dla etapu, którego tenant nie zmieniał,
   * wpisujemy wbudowane tłumaczenie; zapis i tak odłoży `null`, jeśli tekst nie
   * różni się od tłumaczenia (patrz saveStageRow), więc pozostałe 9 języków się
   * nie psuje przez samo wejście w pole.
   */
  private toStageRow(stage: LeadStageConfig): LeadStageRow {
    return { stage, label: this.effectiveStageLabel(stage) };
  }

  /** Nazwa aktualnie widoczna w aplikacji: własna tenanta albo wbudowane tłumaczenie. */
  private effectiveStageLabel(stage: LeadStageConfig): string {
    return stage.label ?? this.builtinStageLabel(stage.key);
  }

  funnelRows = computed(() => this.stageRows().filter(r => r.stage.kind === 'open'));

  /**
   * Gdzie w zakładce „Parametry biznesowe CRM" stanie karta etapów. Karty
   * słowników idą w kolejności klucza (API sortuje ORDER BY category, key), a
   * etapy leada były tam dawniej zwykłym wpisem `crm_lead_stages` — stają więc
   * dokładnie w tym miejscu, co w worktrips-doc, mimo że mają już własną tabelę.
   */
  leadStagesCardIndex = computed(() => {
    const index = this.crmFields().findIndex(f => f.key > LEAD_STAGES_CARD_SORT_KEY);
    return index === -1 ? this.crmFields().length : index;
  });

  canAddStage(): boolean {
    return this.funnelRows().length < this.maxOpenStages();
  }

  /**
   * Numer w jednej, ciągłej liście. Wiersz dodawania stoi po ostatnim kroku lejka
   * i zajmuje jeden numer, więc etapy za nim są przesunięte o jeden — inaczej
   * numeracja przeskakiwałaby w miejscu, gdzie użytkownik dodaje etap.
   */
  stageOrdinal(row: LeadStageRow): number {
    const rows = this.stageRows();
    const index = rows.indexOf(row);
    const funnelCount = this.funnelRows().length;
    return index < funnelCount ? index + 1 : index + 2;
  }

  isLastFunnelRow(row: LeadStageRow): boolean {
    const funnel = this.funnelRows();
    return funnel.length > 0 && funnel[funnel.length - 1] === row;
  }

  /**
   * Usunąć można każdy krok lejka (poza ostatnim) oraz Wygraną i Przegraną.
   * Nie da się usunąć stanów, które aplikacja zapisuje sama — patrz
   * deleteBlockedReason.
   */
  canDeleteStage(row: LeadStageRow): boolean {
    if (this.isCodeWrittenStage(row)) return false;
    if (row.stage.kind === 'open' && this.funnelRows().length === 1) return false;
    return true;
  }

  deleteBlockedReason(row: LeadStageRow): string {
    return this.isCodeWrittenStage(row)
      ? this.transloco.translate('admin.settings.leadStages.codeWrittenHint')
      : this.transloco.translate('admin.settings.leadStages.lastStageHint');
  }

  /** Wbudowana nazwa etapu — podpowiedź w polu, gdy tenant nie nadał własnej. */
  builtinStageLabel(key: string): string {
    const translated = this.transloco.translate('crm.labels.stages.' + key);
    return translated === 'crm.labels.stages.' + key ? key : translated;
  }

  /** Brudny = tekst w polu różni się od nazwy, która jest dziś widoczna w aplikacji. */
  isStageRowDirty(row: LeadStageRow): boolean {
    return row.label.trim() !== this.effectiveStageLabel(row.stage);
  }

  saveStageRow(row: LeadStageRow): void {
    if (!row.stage.id) return;
    const typed = row.label.trim();
    // Tekst równy wbudowanemu tłumaczeniu (albo pusty) zapisujemy jako null —
    // wtedy etap wraca do tłumaczeń we wszystkich 10 językach, zamiast zostać
    // zabetonowany polską nazwą wpisaną w to pole.
    const label = (!typed || typed === this.builtinStageLabel(row.stage.key)) ? null : typed;

    this.stagesSaving.set(true);
    this.leadStages.update(row.stage.id, { label }).subscribe({
      next: () => { this.stagesSaving.set(false); this.loadLeadStages(); },
      error: err => this.onStageError(err),
    });
  }

  addStage(): void {
    if (!this.canAddStage()) {
      this.toast.info(this.transloco.translate('admin.settings.leadStages.limitReached', { max: this.maxOpenStages() }));
      return;
    }
    const label = this.newStageLabel.trim();
    this.isStageSubmitted = !label;
    if (!label) return;
    this.stagesSaving.set(true);
    this.leadStages.create({ label }).subscribe({
      next: () => {
        this.newStageLabel = '';
        this.stagesSaving.set(false);
        this.loadLeadStages();
      },
      error: err => this.onStageError(err),
    });
  }

  /** Archiwum i stany konwersji — ustawia je aplikacja, więc nie są do usunięcia. */
  isCodeWrittenStage(row: LeadStageRow): boolean {
    return row.stage.kind === 'archived' || row.stage.kind === 'converted';
  }

  stageName(row: LeadStageRow): string {
    return row.label.trim() || this.builtinStageLabel(row.stage.key);
  }

  /**
   * Usunięcie etapu to jedno potwierdzenie — admin nigdy nie wpisuje, gdzie
   * przenieść leady. Jeśli na etapie ktoś siedzi, pytanie mówi wprost, na który
   * etap przejdą; cel liczy serwer (delete_target_key), więc to, co widzi admin,
   * jest tym, co faktycznie się stanie.
   */
  deleteStageRow(row: LeadStageRow): void {
    if (!row.stage.id) return;
    const name = this.stageName(row);
    const count = row.stage.lead_count ?? 0;

    const question = count
      ? this.transloco.translate('admin.settings.leadStages.confirmDeleteWithLeads', {
          name, count, target: this.stageNameByKey(row.stage.delete_target_key),
        })
      : this.transloco.translate('admin.settings.leadStages.confirmDelete', { name });
    if (!confirm(question)) return;

    this.stagesSaving.set(true);
    this.leadStages.remove(row.stage.id).subscribe({
      next: res => {
        this.stagesSaving.set(false);
        if (res.movedLeads) {
          this.toast.success(this.transloco.translate('admin.settings.leadStages.movedLeads', {
            count: res.movedLeads, stage: this.stageNameByKey(res.movedTo),
          }));
        }
        this.loadLeadStages();
      },
      error: err => this.onStageError(err),
    });
  }

  private stageNameByKey(key: string | null | undefined): string {
    if (!key) return '';
    const row = this.stageRows().find(r => r.stage.key === key);
    return row ? this.stageName(row) : key;
  }

  /**
   * Komunikat z backendu idzie wprost do usera — to on wie, ILE leadów blokuje
   * usunięcie etapu i dlaczego etap systemowy jest nieusuwalny.
   */
  private onStageError(err: any): void {
    this.stagesSaving.set(false);
    this.toast.error(localizedApiErrorMessage(err?.error?.error, this.transloco) || this.transloco.translate('admin.settings.leadStages.saveFailed'));
  }

  // ── Enrichment / ICP tab (tenant admin — dynamic ICP signals of THIS tenant) ─
  // Two mutation paths, both one PUT/POST on an explicit click (no autosave):
  //  - quick inline edit on the list row (points/active only) → saveIcpRowQuickFields,
  //  - full edit (name + "jak rozpoznać ten sygnał") → the modal, saveIcpModalDraft.
  // Uses a dedicated `icpSaving` signal (not the top-bar `saving`) so the global
  // "Zapisz zmiany" button never shows a save state that isn't actually its own.
  icpConfig  = signal<IcpConfig | null>(null);
  icpLoading = signal(false);
  icpSaving  = signal(false);
  // Osobny stan błędu — bez niego 403/404/5xx wyglądały w UI dokładnie tak samo
  // jak poprawnie wczytana, pusta konfiguracja (audyt multi-tenant ICP, 23.09).
  icpError   = signal<string | null>(null);
  icpRows    = signal<IcpRow[]>([]);
  // null = closed; 'new' = creating a signal; an IcpSignal = editing that one.
  icpModalTarget = signal<IcpSignal | 'new' | null>(null);
  icpModalDraft: IcpModalDraft = { label: '', ai_definition: '', short_description: '', points: 0, active: true };

  // Tenant, którego konfigurację pokazuje ekran. Admin tenanta ma tu na stałe
  // swój własny; superadmin przestawia to dropdownem (switchIcpTenant).
  icpTenantId = signal<string | null>(this.auth.user()?.tenant_id ?? null);
  superAdminTenants  = signal<Tenant[]>([]);

  icpTenantName = computed(() => this.tenantName(this.icpTenantId()));

  // Tenant, którego konfigurację AI pokazuje karta „Dostawcy AI". Admin tenanta
  // ma tu na stałe swój własny; super admin przestawia to dropdownem, żeby wpisać
  // klucze tenantowi, który nie ma jeszcze własnego admina.
  aiTenantId = signal<string | null>(this.auth.user()?.tenant_id ?? null);

  /** The other tenant a super admin is configuring; null = own tenant, from the session. */
  aiForeignTenantId = computed(() => {
    const id = this.aiTenantId();
    return this.auth.isSuperAdmin() && id !== this.auth.user()?.tenant_id ? id : null;
  });

  aiTenantName = computed(() => this.tenantName(this.aiTenantId()));

  private tenantName(id: string | null): string {
    return this.superAdminTenants().find(t => t.id === id)?.name
      ?? (id === this.auth.user()?.tenant_id ? this.transloco.translate('admin.settings.icp.ownTenant') : '—');
  }

  // Jedyne miejsce, które decyduje, w którą rodzinę endpointów idą żądania ICP.
  // Oba zestawy mają IDENTYCZNY kształt żądania i odpowiedzi, różnią się tylko
  // ścieżką, dzięki czemu reszta ekranu nie wie o tym podziale:
  //   superadmin    → /admin/tenants/:id/icp-*   (requireSuperAdmin, dowolny tenant)
  //   admin tenanta → /admin/prospects/icp-*     (tenant brany z sesji)
  private icpApiBase(): string {
    const id = this.icpTenantId();
    return this.auth.isSuperAdmin() && id
      ? `${environment.apiUrl}/admin/tenants/${id}`
      : `${environment.apiUrl}/admin/prospects`;
  }

  private icpSignalsUrl(signalId?: string): string {
    return `${this.icpApiBase()}/icp-signals${signalId ? `/${signalId}` : ''}`;
  }

  // Lista tenantów tylko dla superadmina — admin tenanta nie ma dostępu do
  // /admin/tenants (requireSuperAdmin) i nie ma czego wybierać.
  loadSuperAdminTenants(): void {
    if (!this.auth.isSuperAdmin() || this.superAdminTenants().length) return;
    this.http.get<Tenant[]>(`${environment.apiUrl}/admin/tenants`).subscribe({
      next: ts => this.superAdminTenants.set(ts.filter(t => !t.deleted_at)),
      error: () => { /* dropdown zostaje pusty — własny tenant i tak się wczyta */ },
    });
  }

  switchIcpTenant(tenantId: string): void {
    if (!tenantId || tenantId === this.icpTenantId()) return;
    this.icpTenantId.set(tenantId);
    this.loadIcpConfig();
  }

  loadIcpConfig(): void {
    const tenantId = this.icpTenantId();
    if (!tenantId) {
      this.icpError.set(this.transloco.translate('admin.settings.icp.errors.noTenant'));
      this.toast.error(this.transloco.translate('admin.settings.icp.errors.noTenantToast'));
      return;
    }
    this.icpLoading.set(true);
    this.icpError.set(null);
    this.icpModalTarget.set(null);
    this.http.get<IcpConfig>(`${this.icpApiBase()}/icp-config`).subscribe({
      next: cfg => {
        this.icpConfig.set(cfg);
        this.icpRows.set([...cfg.signals]
          .sort((a, b) => a.sort_order - b.sort_order)
          .map(s => ({ signal: s, points: s.points, active: s.active })));
        this.icpError.set(null);
        this.icpLoading.set(false);
      },
      error: err => {
        // Pusta lista sygnałów i nieudany request to dwie różne rzeczy —
        // czyścimy config, żeby nie pokazać nieaktualnych danych, ale
        // renderujemy jawny komunikat, nie pustkę.
        this.icpConfig.set(null);
        this.icpRows.set([]);
        this.icpError.set(this.icpLoadErrorMessage(err));
        this.icpLoading.set(false);
        this.toast.error(this.transloco.translate('admin.settings.icp.errors.loadFailed'));
      },
    });
  }

  private icpLoadErrorMessage(err: { status?: number; error?: { error?: string } }): string {
    const detail = err?.error?.error;
    switch (err?.status) {
      case 0:   return this.transloco.translate('admin.settings.icp.errors.noConnection');
      case 401: return this.transloco.translate('admin.settings.icp.errors.sessionExpired');
      case 403: return detail || this.transloco.translate('admin.settings.icp.errors.forbidden');
      case 404: return this.transloco.translate('admin.settings.icp.errors.notFound');
      default:  return detail || this.transloco.translate('admin.settings.icp.errors.fetchFailed', {
        status: err?.status ?? this.transloco.translate('admin.settings.icp.errors.unknownStatus'),
      });
    }
  }

  isIcpRowDirty(row: IcpRow): boolean {
    return row.points !== row.signal.points || row.active !== row.signal.active;
  }

  // Toggle sam w sobie JEST akcją zapisu (bez osobnego "✓") — inaczej admin
  // przełącza wizualnie, ale bez świadomego dodatkowego kliknięcia zmiana
  // nigdy nie trafia do backendu i po odświeżeniu wraca do stanu sprzed toggle.
  toggleIcpSignalActive(row: IcpRow): void {
    row.active = !row.active;
    this.saveIcpRowQuickFields(row);
  }

  saveIcpRowQuickFields(row: IcpRow): void {
    const tenantId = this.icpTenantId();
    const cfg = this.icpConfig();
    if (!tenantId || !cfg) return;
    this.icpSaving.set(true);
    this.http.put(this.icpSignalsUrl(row.signal.id), {
      points: row.points,
      active: row.active,
      expected_revision: cfg.config_revision,
    }).subscribe({
      next: () => { this.icpSaving.set(false); this.loadIcpConfig(); },
      error: err => this.handleIcpError(err),
    });
  }

  isGroupSubmitted = false;
  isStageSubmitted = false;
  isIcpSubmitted = false;

  openIcpEditModal(signal: IcpSignal | null): void {
    this.isIcpSubmitted = false;
    this.icpModalTarget.set(signal ?? 'new');
    this.icpModalDraft = signal
      ? { label: signal.label, ai_definition: signal.ai_definition, short_description: signal.short_description ?? '', points: signal.points, active: signal.active }
      : { label: '', ai_definition: '', short_description: '', points: 0, active: true };
  }

  // Modal zamyka się tylko wtedy, gdy CAŁE kliknięcie — mousedown i mouseup —
  // odbyło się na backdropie. Samo (click) na backdropie nie wystarczało:
  // przy zaznaczaniu tekstu w input/textarea mouseup ląduje często poza
  // modalem, a przeglądarka wysyła wtedy `click` na najbliższego wspólnego
  // przodka obu zdarzeń, czyli właśnie backdrop — (click)="$event.stopPropagation()"
  // na .modal nigdy się w tym scenariuszu nie odpala, więc modal zamykał się
  // w trakcie zaznaczania tekstu.
  private icpBackdropMouseDown = false;

  onIcpBackdropMouseDown(event: MouseEvent): void {
    this.icpBackdropMouseDown = event.target === event.currentTarget;
  }

  onIcpBackdropMouseUp(event: MouseEvent): void {
    const startedOnBackdrop = this.icpBackdropMouseDown;
    this.icpBackdropMouseDown = false;
    if (startedOnBackdrop && event.target === event.currentTarget) {
      this.closeIcpEditModal();
    }
  }

  closeIcpEditModal(): void {
    this.icpModalTarget.set(null);
  }

  saveIcpModalDraft(): void {
    const tenantId = this.icpTenantId();
    const cfg = this.icpConfig();
    const target = this.icpModalTarget();
    if (!tenantId || !cfg || target === null) return;
    this.isIcpSubmitted = !this.icpModalDraft.label.trim() || !this.icpModalDraft.ai_definition.trim();
    if (this.isIcpSubmitted) return;

    this.icpSaving.set(true);
    const body = {
      label: this.icpModalDraft.label,
      ai_definition: this.icpModalDraft.ai_definition,
      short_description: this.icpModalDraft.short_description.trim() || null,
      points: this.icpModalDraft.points,
      active: this.icpModalDraft.active,
      expected_revision: cfg.config_revision,
    };
    const req$ = target === 'new'
      ? this.http.post(this.icpSignalsUrl(), body)
      : this.http.put(this.icpSignalsUrl(target.id), body);

    req$.subscribe({
      next: () => {
        this.icpSaving.set(false);
        this.toast.success(this.transloco.translate(target === 'new' ? 'admin.settings.icp.signalAdded' : 'admin.settings.icp.signalUpdated'));
        this.icpModalTarget.set(null);
        this.loadIcpConfig();
      },
      error: err => this.handleIcpError(err),
    });
  }

  deleteIcpRow(row: IcpRow): void {
    const tenantId = this.icpTenantId();
    if (!tenantId || !confirm(this.transloco.translate('admin.settings.icp.deleteConfirm', { name: row.signal.label }))) return;
    const cfg = this.icpConfig();
    this.icpSaving.set(true);
    this.http.delete(this.icpSignalsUrl(row.signal.id), {
      body: { expected_revision: cfg?.config_revision },
    }).subscribe({
      next: () => {
        this.icpSaving.set(false);
        this.toast.success(this.transloco.translate('admin.settings.icp.signalDeleted'));
        this.loadIcpConfig();
      },
      error: err => this.handleIcpError(err),
    });
  }

  // Shared by every ICP mutation above. 409 means someone else changed the LIVE
  // draft since this tab loaded (optimistic concurrency on config_revision —
  // independent of the published version number, patrz IcpConfig) — reload
  // rather than silently overwrite their change.
  private handleIcpError(err: { status?: number; error?: { error?: string } }): void {
    this.icpSaving.set(false);
    if (err?.status === 409) {
      this.toast.error(this.transloco.translate('admin.settings.icp.errors.conflict'));
      this.loadIcpConfig();
      return;
    }
    this.toast.error(localizedApiErrorMessage(err?.error?.error, this.transloco) ?? this.transloco.translate('admin.settings.errors.saveFailed'));
  }
}

