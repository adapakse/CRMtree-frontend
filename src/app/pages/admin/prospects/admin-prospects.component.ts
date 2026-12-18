import { Component, inject, signal, computed, OnInit, OnDestroy, AfterViewInit, HostListener, ChangeDetectionStrategy, ElementRef, viewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, ActivatedRoute } from '@angular/router';
import { TranslocoDirective, TranslocoPipe, TranslocoService, provideTranslocoScope } from '@jsverse/transloco';
import { FormErrorSummaryComponent } from '../../../shared/forms/form-error-summary.component';
import { PageNavComponent } from '../../../shared/list/page-nav.component';
import { HttpClient } from '@angular/common/http';
import { forkJoin, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { environment } from '../../../../environments/environment';
import { AppSettingsService } from '../../../core/services/app-settings.service';
import { NavBackService } from '../../../core/services/nav-back.service';
import { ToastService } from '../../../core/services/toast.service';
import { AuthService } from '../../../core/auth/auth.service';
import { localizedApiErrorMessage } from '../../../core/services/api-error.util';
import { PhonePipe } from '../../../shared/utils/phone-format.util';
import { ConfirmService } from '../../../core/services/confirm.service';
import { describeHttpError } from '../../../core/services/http-error-message';

const API = `${environment.apiUrl}/admin/prospects`;

// Sygnały ICP — dynamiczne, per tenant, pobierane z /admin/prospects/scoring-rules
// (signals.definitions, zbudowane backendem z PUBLISHED configu tenanta —
// tenantIcpConfigService.getPublishedConfig().activeSignals, patrz getIcpScoringRules()
// w prospectEnrichmentService.js). Decyzja 2026-09-22: żadnych hardcoded signal keys
// po stronie frontendu — kolumny/etykiety/kolejność mają zawsze odzwierciedlać
// aktualny, opublikowany config tenanta, nie starą, wkompilowaną listę 8 sygnałów.
interface SignalDef {
  key: string;
  label: string;
  desc: string;
}

// Bramki ICP (b2b/company_size) usunięte z UI (decyzja 2026-09-22, po
// uproszczeniu scoringu) — nie wpływają już na icp_score/kwalifikację, więc
// pokazywanie ich jako elementu scoringu tylko myliło. Surowe dane (icp_gates)
// nadal przychodzą z backendu jako informacyjne — patrz interfejs Prospect.

// Poprawka 18.09: dialog Re-process z góry wypełnia pole URL bieżącym adresem
// (openReprocessDialog), więc samo otwarcie i zatwierdzenie dialogu BEZ
// realnej edycji zawsze wysyłało website_url — backend traktuje to jako
// świadomą ręczną korektę i ustawia website_source='manual_correction', co
// (przed poprawką w prospectEnrichmentService.js) omijało checkDomainIdentity()
// bezterminowo. Wydzielona jako czysta funkcja, żeby dało się ją przetestować
// niezależnie od reszty komponentu (brak w tym projekcie infrastruktury do
// testów Angular — patrz README/karma.conf.js, celowo tego tu nie dokładam).
export function resolveManualUrlOverride(originalUrl: string, editedUrl: string): string | undefined {
  const trimmed = (editedUrl || '').trim();
  const original = (originalUrl || '').trim();
  return trimmed && trimmed !== original ? trimmed : undefined;
}

interface KeyContact {
  name: string | null;
  title: string | null;
  email: string | null;
  phone: string | null;
  role?: 'decision_maker' | null;
  // 'manual' / 'import' = dopisany ręcznie albo z pliku — zostaje po Re-process;
  // bez source = znaleziony przez AI (AI podmienia go przy kolejnym przetworzeniu).
  source?: 'manual' | 'import' | null;
}

type DecisionMakerField = 'name' | 'phone' | 'email';

const DECISION_MAKER_COLUMNS: Record<DecisionMakerField, 'decision_maker_name' | 'decision_maker_phone' | 'decision_maker_email'> = {
  name: 'decision_maker_name',
  phone: 'decision_maker_phone',
  email: 'decision_maker_email',
};

// Same limits as PATCH /admin/prospects/:id/key-contacts (decision_maker_* column sizes).
const CONTACT_TEXT_MAX_LENGTH = 200;
const CONTACT_PHONE_MAX_LENGTH = 50;
const MAX_KEY_CONTACTS = 200;

interface EnrichmentLog {
  timestamp: string;
  gus?: {
    found: boolean;
    regon: string | null;
    official_name: string | null;
    entity_type: string | null;
    pkd_main: string | null;
    pkd_codes: string[];
    error?: string;
  };
  krs?: {
    found: boolean;
    krs_number: string | null;
    legal_form: string | null;
    branches_count: number | null;
    branches_scope: string | null;
    had_website: boolean;
  };
  website?: {
    url: string | null;
    method: string;
    chars_extracted?: number;
    pages_count?: number;
    identity_check_failed?: boolean;
    identity_check?: {
      verified: boolean;
      reason: string;
      decided_by?: string;
      fallback?: { attempted: boolean; used: boolean; pages_checked?: { url: string; status: string }[] };
    };
  };
  claude?: {
    provider: string;
    model: string;
    icp_raw: number | null;
    icp_bonus: number | null;
    icp_total: number | null;
    gate_status: string | null;
    signal_reasoning: Record<string, string> | null;
  };
}

interface IcpSignalHit {
  id: string;
  label: string;
  tier: 'wysoka' | 'srednia';
  points: number;
  hit: boolean;
  suppressed: boolean;
}

interface IcpBonusHit {
  id: string;
  label: string;
  points: number;
  hit: boolean;
}

interface IcpGates {
  b2b: 'pass' | 'fail' | 'unknown';
  company_size: 'pass' | 'fail' | 'unknown';
}

interface IcpDowngradeFlag {
  id: string;
  label: string;
  points?: number;
  matched?: string[];
}

interface Prospect {
  id: number;
  nip: string;
  regon: string | null;
  company_name: string | null;
  imported_at: string;
  krs_number: string | null;
  legal_form: string | null;
  branches_count: number | null;
  branches_scope: string | null;
  website_url: string | null;
  website_status: 'ok' | 'failed' | 'not_found' | 'blocked' | 'unconfirmed' | null;
  employment_range: string | null;
  // Dane z pliku importu
  employment_count: number | null;
  annual_revenue: number | null;
  founding_year: number | null;
  company_size: string | null;
  industry: string | null;
  company_profile: string | null;
  decision_maker_name: string | null;
  decision_maker_title: string | null;
  decision_maker_dept: string | null;
  decision_maker_phone: string | null;
  decision_maker_email: string | null;
  city: string | null;
  voivodeship: string | null;
  pkd_id: string | null;
  pkd_description: string | null;
  source_database: string | null;
  facebook_url: string | null;
  linkedin_url: string | null;
  linkedin_status: 'ok' | 'blocked' | 'not_found' | null;
  pracuj_url: string | null;
  pracuj_status: 'ok' | 'not_found' | null;
  decision_maker_linkedin: string | null;
  decision_maker_facebook: string | null;
  // Wyniki enrichmentu
  fb_about: string | null;
  fb_category: string | null;
  fb_fan_count: number | null;
  icp_score: number | null;
  icp_signals: IcpSignalHit[] | null;
  icp_gates: IcpGates | null;
  icp_gate_status: 'qualified' | 'disqualified' | 'needs_review' | null;
  icp_bonus_signals: IcpBonusHit[] | null;
  icp_gate_points: IcpBonusHit[] | null;
  icp_downgrade_flags: IcpDowngradeFlag[] | null;
  ai_summary: string | null;
  key_contacts: KeyContact[] | null;
  enrichment_log: EnrichmentLog | null;
  enriched_at: string | null;
  enrichment_status: string;
  enrichment_error: string | null;
  crm_lead_id: number | null;
  has_lead: boolean;
  lead_id: number | null;
  has_partner: boolean;
  partner_nav_id: string | null;
  note: string | null;
  note_author: string | null;
  note_updated_at: string | null;
}

interface BatchProgress {
  running: boolean;
  total: number;
  done: number;
  errors: number;
  needs_review?: number;
  no_website?: number;
  processing_ids?: number[];
}

// Firma zaproponowana przez "Znajdź konkurencję". Flagi in_* mówią wyłącznie
// o zasobach TEGO tenanta — backend filtruje je po tenant_id.
interface DiscoveredCompany {
  company_name: string;
  nip: string | null;
  website_url: string | null;
  pkd_main: string | null;
  pkd_codes: string[];
  regon: string | null;
  nip_verified: boolean;
  in_prospects: boolean;
  in_leads: boolean;
  in_partners: boolean;
  industry?: string | null;
  // Pola edycji po stronie UI
  nip_edit: string;
  website_edit: string;
  selected: boolean;
  resolvingNip?: boolean;
}

@Component({
  selector: 'wt-admin-prospects',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PhonePipe, CommonModule, FormsModule, TranslocoDirective, TranslocoPipe, FormErrorSummaryComponent, PageNavComponent],
  providers: [provideTranslocoScope('prospects')],
  template: `
    <ng-container *transloco="let t; prefix: 'prospects'">
    <div id="topbar">
      <span class="page-title">{{ t('admin.title') }}</span>
      <span class="tsp"></span>
      <button class="btn btn-g" (click)="openDiscovery()" [title]="t('admin.discoveryTooltip')"><i class="ei ei-search"></i> {{ t('admin.discovery') }}</button>
      <button class="btn btn-g" (click)="exportCsv()"><i class="ei ei-download"></i> {{ t('admin.exportCsv') }}</button>
      <button class="btn btn-p"
        [disabled]="batch().running || enriching()"
        (click)="startBatch()">
        @if (batch().running) {
          <i class="ei ei-hourglass"></i> {{ t('admin.enrichmentProgress', { done: batch().done, total: batch().total }) }}
        } @else {
          ▶ {{ t('admin.runEnrichment') }}
        }
      </button>
      @if (batch().running) {
        <button class="btn btn-d" [disabled]="isStoppingBatch()" (click)="stopBatch()" [title]="t('admin.stopEnrichmentTooltip')">
          {{ isStoppingBatch() ? t('admin.stoppingEnrichment') : t('admin.stopEnrichment') }}
        </button>
      }
    </div>

    @if (navBack.ctx(); as ctx) {
      <div style="padding:8px 24px;background:var(--gray-50);border-bottom:1px solid var(--gray-200)">
        <button class="btn btn-g btn-sm" (click)="navigateBack()">
          ← {{ctx.label}}
        </button>
      </div>
    }

    <div id="content">

      <!-- Import CSV -->
      <div class="card" style="margin-bottom:16px;padding:16px">
        <div style="font-weight:600;margin-bottom:10px">{{ t('admin.import.heading') }}</div>
        <div style="font-size:12px;color:var(--gray-500);margin-bottom:10px">
          {{ t('admin.import.requiredLabel') }} <code>nip</code>, <code>BAZA</code> — {{ t('admin.import.baseColumnHint') }}
          {{ t('admin.import.optionalLabel') }} <code>{{ t('admin.import.optionalColumns') }}</code>.
          {{ t('admin.import.wwwHint') }}
          {{ t('admin.import.duplicatesHint') }}
        </div>
        <div style="display:flex;gap:10px;align-items:center">
          <label class="btn btn-g" style="cursor:pointer;margin:0">
            <span aria-hidden="true">📄</span> {{ t('admin.import.chooseFile') }}
            <input type="file" accept=".csv" style="display:none"
              (change)="onFileSelected($event)">
          </label>
          @if (importFile()) {
            <span style="font-size:14px;color:var(--gray-700)">{{ importFile()!.name }}</span>
            <button class="btn btn-p" [disabled]="importing()" (click)="doImport()">
              @if (importing()) { {{ t('admin.import.importing') }} } @else { {{ t('admin.import.submit') }} }
            </button>
          }
        </div>
        @if (importResult()) {
          @if (importResult()!.fatal_error) {
            <div style="margin-top:12px;font-size:14px;padding:8px 12px;border-radius:12px;
                        border:1px solid #fca5a5;background:color-mix(in srgb, #fee2e2 var(--tint-mix), var(--surface));color:oklch(from #991b1b max(l, var(--text-min-l)) c h)">
              ✗ {{ t('admin.import.fatalError') }} <b>{{ importResult()!.fatal_error }}</b>
            </div>
          } @else {
            <div style="margin-top:12px;font-size:14px;padding:8px 12px;border-radius:12px;border:1px solid"
              [style.background]="importResult()!.errors! > 0 ? 'color-mix(in srgb, #fef3c7 var(--tint-mix), var(--surface))' : 'var(--gray-50)'"
              [style.borderColor]="importResult()!.errors! > 0 ? '#fcd34d' : '#86efac'"
              [style.color]="importResult()!.errors! > 0 ? 'oklch(from #92400e max(l, var(--text-min-l)) c h)' : 'oklch(from #166534 max(l, var(--text-min-l)) c h)'">
              ✓ {{ t('admin.import.added') }} <b>{{ importResult()!.added }}</b> &nbsp;|&nbsp;
              {{ t('admin.import.skipped') }} <b>{{ importResult()!.skipped }}</b> &nbsp;|&nbsp;
              @if (importResult()!.skipped_in_crm) { {{ t('admin.import.skippedInCrm') }} <b>{{ importResult()!.skipped_in_crm }}</b> &nbsp;|&nbsp; }
              {{ t('admin.import.errors') }} <b>{{ importResult()!.errors }}</b> &nbsp;|&nbsp;
              {{ t('admin.import.totalRows') }} <b>{{ importResult()!.total }}</b>
              @if (importResult()!.detected_encoding) {
                <div style="margin-top:6px;font-size:12px;opacity:0.8">
                  {{ t('admin.import.encoding') }} <b>{{ importResult()!.detected_encoding }}</b>
                  @if (importResult()!.detected_columns?.length) {
                    &nbsp;|&nbsp; {{ t('admin.import.columns') }} {{ importResult()!.detected_columns!.join(', ') }}
                  }
                </div>
              } @else if (importResult()!.detected_columns?.length) {
                <div style="margin-top:6px;font-size:12px;opacity:0.8">
                  {{ t('admin.import.detectedColumns') }} {{ importResult()!.detected_columns!.join(', ') }}
                </div>
              }
              @if (importResult()!.error_details?.length) {
                <div style="margin-top:8px;border-top:1px solid #fcd34d;padding-top:8px">
                  <div style="font-weight:600;margin-bottom:4px">{{ t('admin.import.errorDetails') }}</div>
                  @for (e of importResult()!.error_details!; track e) {
                    <div style="font-size:12px;margin-bottom:2px">• {{ e }}</div>
                  }
                </div>
              }
              @if (importResult()!.in_crm?.length) {
                <div style="margin-top:8px;border-top:1px solid var(--gray-200);padding-top:8px">
                  <div style="font-weight:600;margin-bottom:4px">{{ t('admin.import.inCrmTitle') }}</div>
                  @for (d of importResult()!.in_crm!; track d.row) {
                    <div style="font-size:12px;margin-bottom:2px">• NIP {{ d.nip }} —
                      @if (d.existsAs === 'partner') {
                        <a style="cursor:pointer;text-decoration:underline" (click)="goToPartner(d.existingId, d.nip)">{{ t('admin.import.inCrmPartner') }}: {{ d.existingName }}</a>
                      } @else {
                        <a style="cursor:pointer;text-decoration:underline" (click)="goToLead(+d.existingId, d.nip)">{{ t('admin.import.inCrmLead') }}: {{ d.existingName }}</a>
                      }
                    </div>
                  }
                </div>
              }
            </div>
          }
        }
      </div>

      <!-- Filtry -->
      <div class="card filter-card">
        <div class="filter-fields" style="display:flex;flex-wrap:wrap;gap:8px 12px;align-items:flex-end">

          <div class="fld">
            <label>{{ t('admin.filters.search') }}</label>
            <input class="inp" [(ngModel)]="filters.search" [placeholder]="t('admin.filters.searchPlaceholder')"
              (ngModelChange)="onFilterChange()" style="width:180px">
          </div>

          <div class="fld">
            <label>{{ t('admin.filters.status') }}</label>
            <select class="inp" [(ngModel)]="filters.status" (ngModelChange)="onFilterChange()">
              <option value="">{{ t('admin.filters.all') }}</option>
              <option value="pending">{{ t('admin.status.pending') }}</option>
              <option value="done">{{ t('admin.status.done') }}</option>
              <option value="needs_review">{{ t('admin.status.needs_review') }}</option>
              <option value="error">{{ t('admin.status.error') }}</option>
              <option value="no_krs">{{ t('admin.status.no_krs') }}</option>
              <option value="no_website">{{ t('admin.status.no_website') }}</option>
              <option value="hold">{{ t('admin.status.hold') }}</option>
              <option value="archived">{{ t('admin.status.archived') }}</option>
              <option value="lead">{{ t('admin.status.lead') }}</option>
            </select>
          </div>

          <div class="fld">
            <label>{{ t('admin.filters.scoreMin') }}</label>
            <input class="inp" type="number" min="0" max="100" [(ngModel)]="filters.score_min"
              (ngModelChange)="onFilterChange()" style="width:80px">
          </div>

          <div class="fld">
            <label>{{ t('admin.filters.scoreMax') }}</label>
            <input class="inp" type="number" min="0" max="100" [(ngModel)]="filters.score_max"
              (ngModelChange)="onFilterChange()" style="width:80px">
          </div>

          <div class="fld">
            <label>{{ t('admin.filters.importedFrom') }}</label>
            <input class="inp" type="date" [(ngModel)]="filters.imported_from"
              (ngModelChange)="onFilterChange()">
          </div>

          <div class="fld">
            <label>{{ t('admin.filters.importedTo') }}</label>
            <input class="inp" type="date" [(ngModel)]="filters.imported_to"
              (ngModelChange)="onFilterChange()">
          </div>

          <div class="fld">
            <label>{{ t('admin.filters.enrichedFrom') }}</label>
            <input class="inp" type="date" [(ngModel)]="filters.enriched_from"
              (ngModelChange)="onFilterChange()">
          </div>

          <div class="fld">
            <label>{{ t('admin.filters.enrichedTo') }}</label>
            <input class="inp" type="date" [(ngModel)]="filters.enriched_to"
              (ngModelChange)="onFilterChange()">
          </div>

          <button type="button" class="btn-reset" (click)="resetFilters()"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>{{ 'list.clearFilters' | transloco }}</button>

          <label style="display:flex;align-items:center;gap:8px;height:36px;font-size:14px;color:var(--gray-700);cursor:pointer;user-select:none">
            <input type="checkbox"
              [checked]="showArchived()"
              (change)="showArchived.set(!showArchived()); page.set(1); load()">
            {{ t('admin.filters.showArchived') }}
          </label>

        </div>
      </div>

      <!-- Pasek akcji masowych -->
      @if (someSelected()) {
        <div class="bulk-bar">
          <span class="bulk-count">{{ t('admin.bulk.selected', { count: selectedIds().size }) }}</span>
          <button class="btn btn-g" [disabled]="bulkActioning()" (click)="bulkSetStatus('hold')">
            ⏸️ {{ t('admin.status.hold') }}
          </button>
          <button class="btn btn-g" [disabled]="bulkActioning()" (click)="bulkSetStatus('archived')">
            <i class="ei ei-package"></i> {{ t('admin.bulk.archive') }}
          </button>
          <button class="btn btn-g" [disabled]="bulkActioning()" (click)="bulkSetStatus('pending')">
            ▶ {{ t('admin.bulk.restore') }}
          </button>
          <button class="btn btn-g" [disabled]="bulkActioning()" (click)="bulkReProcess()">
            <i class="ei ei-refresh"></i> Re-process
          </button>
          <span style="flex:1"></span>
          <button class="btn btn-d" [disabled]="bulkActioning()" (click)="bulkDelete()">
            <i class="ei ei-trash"></i> {{ t('admin.bulk.deleteSelected') }}
          </button>
          <button class="btn btn-g" (click)="clearSelection()">✕ {{ t('admin.bulk.cancel') }}</button>
        </div>
      }

      <!-- Podsumowanie -->
      <div style="font-size:14px;color:var(--gray-500);margin-bottom:10px">
        {{ t('admin.summary.shown') }} <b style="color:var(--gray-700)">{{ total() }}</b> / <b style="color:var(--gray-700)">{{ grandTotal() }}</b>
        @if (batch().running) {
          &nbsp;|&nbsp; <span style="color: var(--orange-text)">
            <i class="ei ei-hourglass"></i> {{ t('admin.summary.inProgress', { done: batch().done, total: batch().total }) }}
            {{ t('admin.summary.outcomeCounts', { needsReview: batch().needs_review ?? 0, noWebsite: batch().no_website ?? 0, errors: batch().errors }) }}
          </span>
        }
      </div>

      <!-- Tabela -->
      @if (loading()) {
        <div class="loading-overlay"><div class="spinner"></div></div>
      }

      <div class="tbl-card" #tblCard [class.tbl-card-scroll]="tableTooWide()">
      <table class="tbl">
        <thead>
          <tr>
            <th class="cb-th" (click)="$event.stopPropagation()">
              <input type="checkbox"
                [checked]="allSelected()"
                [indeterminate]="indeterminate()"
                (change)="toggleSelectAll()">
            </th>
            <th style="cursor:pointer" (click)="setSort('company_name')">
              {{ t('admin.table.company') }} {{ sortIcon('company_name') }}
            </th>
            <th>{{ t('admin.table.taxId') }}</th>
            <th style="cursor:pointer" (click)="setSort('icp_score')">
              {{ t('admin.table.score') }} {{ sortIcon('icp_score') }}
            </th>
            <th>{{ t('admin.table.branches') }}</th>
            @for (s of signalDefs(); track s.key) {
              <th class="sig-th">
                <span>{{ s.label }}</span>
                <div class="sig-info-wrap">
                  <button class="sig-info" (click)="$event.stopPropagation()">?</button>
                  <div class="sig-info-tip">
                    <div class="sig-info-tip-title">{{ s.label }}</div>
                    {{ s.desc }}
                  </div>
                </div>
              </th>
            }
            <th style="cursor:pointer" (click)="setSort('imported_at')">
              {{ t('admin.table.imported') }} {{ sortIcon('imported_at') }}
            </th>
            <th style="cursor:pointer" (click)="setSort('enriched_at')">
              {{ t('admin.table.enrichment') }} {{ sortIcon('enriched_at') }}
            </th>
            <th>{{ t('admin.table.status') }}</th>
            <th>{{ t('admin.table.actions') }}</th>
            <th style="width:36px"></th>
          </tr>
        </thead>
        <tbody>
          @for (p of rows(); track p.id) {
            <tr [class.expanded]="expanded() === p.id"
                [class.row-selected]="selectedIds().has(p.id)"
                style="cursor:pointer"
                (click)="toggleExpand(p.id)">
              <td class="cb-td" (click)="$event.stopPropagation()">
                <input type="checkbox"
                  [checked]="selectedIds().has(p.id)"
                  (change)="toggleSelect(p.id)">
              </td>
              <td>
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                  <span style="font-weight:500">{{ p.company_name || p.nip }}</span>
                  @if (p.source_database) {
                    <span class="badge badge-db">{{ p.source_database }}</span>
                  }
                  @if (p.has_partner) {
                    <button (click)="$event.stopPropagation(); goToPartner(p.partner_nav_id!, p.nip)"
                      [title]="t('admin.table.partnerBadgeTooltip')"
                      style="display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;background:color-mix(in srgb, #d1fae5 var(--tint-mix), var(--surface));border:1px solid #6ee7b7;color:oklch(from #065f46 max(l, var(--text-min-l)) c h);cursor:pointer;font-size:10px;font-weight:700;line-height:1">
                      <i class="ei ei-handshake"></i> Partner
                    </button>
                  } @else if (p.crm_lead_id) {
                    <button (click)="$event.stopPropagation(); goToLead(p.crm_lead_id!, p.nip)"
                      [title]="t('admin.table.convertedLeadTooltip')"
                      style="display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;background:color-mix(in srgb, #dbeafe var(--tint-mix), var(--surface));border:1px solid #93c5fd;color:oklch(from #1d4ed8 max(l, var(--text-min-l)) c h);cursor:pointer;font-size:10px;font-weight:700;line-height:1">
                      <i class="ei ei-tag"></i> Lead
                    </button>
                  } @else if (p.has_lead) {
                    <button (click)="$event.stopPropagation(); goToLead(p.lead_id!, p.nip)"
                      [title]="t('admin.table.leadBadgeTooltip')"
                      style="display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;background:color-mix(in srgb, #dbeafe var(--tint-mix), var(--surface));border:1px solid #93c5fd;color:oklch(from #1d4ed8 max(l, var(--text-min-l)) c h);cursor:pointer;font-size:10px;font-weight:700;line-height:1">
                      <i class="ei ei-tag"></i> Lead
                    </button>
                  }
                </div>
                @if (p.legal_form) {
                  <div style="font-size:12px;color:var(--gray-400)">{{ p.legal_form }}</div>
                }
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:2px">
                  @if (p.website_url) {
                    <span style="display:inline-flex;align-items:center;gap:2px">
                      <a [href]="p.website_url" target="_blank"
                        style="font-size:12px;color: var(--orange-text);text-decoration:none" (click)="$event.stopPropagation()">
                        <i class="ei ei-globe"></i> {{ shortUrl(p.website_url) }}
                      </a>
                      @if (p.website_status === 'ok') {
                        <span style="font-size:10px;color:oklch(from #16a34a max(l, var(--text-min-l)) c h);font-weight:700;line-height:1" [title]="t('admin.website.okShort')">✓</span>
                      } @else if (p.website_status === 'blocked') {
                        <span style="font-size:10px;color:oklch(from #d97706 max(l, var(--text-min-l)) c h);font-weight:700;line-height:1" [title]="t('admin.website.blockedShort')">!</span>
                      } @else if (p.website_status === 'failed') {
                        <span style="font-size:10px;color:oklch(from #d97706 max(l, var(--text-min-l)) c h);font-weight:700;line-height:1" [title]="t('admin.website.failedShort')">!</span>
                      } @else if (p.website_status === 'not_found') {
                        <span style="font-size:10px;color:var(--gray-400);font-weight:700;line-height:1" [title]="t('admin.website.notFoundShort')">–</span>
                      } @else if (p.website_status === 'unconfirmed') {
                        <span style="font-size:10px;color:oklch(from #d97706 max(l, var(--text-min-l)) c h);font-weight:700;line-height:1" [title]="t('admin.website.unconfirmedShort')">?</span>
                      }
                    </span>
                  }
                  @if (p.facebook_url) {
                    <a [href]="p.facebook_url" target="_blank" title="Facebook"
                      style="display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;border-radius:4px;background:#1877f2;color:#fff;font-size:12px;font-weight:700;text-decoration:none"
                      (click)="$event.stopPropagation()">f</a>
                  }
                  @if (p.linkedin_url) {
                    <a [href]="p.linkedin_url" target="_blank"
                      [title]="linkedinTooltip(p.linkedin_status)"
                      [style.outline]="p.linkedin_status === 'ok' ? '2px solid #16a34a' : p.linkedin_status === 'blocked' ? '2px solid #d97706' : p.linkedin_status === 'not_found' ? '2px solid #9ca3af' : 'none'"
                      style="display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;border-radius:4px;background:#0a66c2;color:#fff;font-size:10px;font-weight:700;text-decoration:none"
                      (click)="$event.stopPropagation()">in</a>
                  }
                </div>
              </td>
              <td style="font-family:monospace;font-size:12px">{{ p.nip }}</td>
              <td>
                @if (editingScoreId() === p.id) {
                  <div style="display:flex;align-items:center;gap:4px" (click)="$event.stopPropagation()">
                    <input class="inp inp-sm" type="number" min="0" max="100" step="1" style="width:60px"
                      [(ngModel)]="scoreDraft" (keydown.enter)="saveScore(p)" (keydown.escape)="cancelEditScore()">
                    <button class="icon-btn" [title]="t('admin.edit.save')" (click)="saveScore(p, $event)" [attr.aria-label]="t('admin.edit.save')"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg></button>
                    <button class="icon-btn" [title]="t('admin.edit.cancel')" (click)="cancelEditScore($event)" [attr.aria-label]="t('admin.edit.cancel')"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button>
                  </div>
                } @else {
                  <div style="display:flex;align-items:center;gap:6px">
                    @if (p.icp_score != null) {
                      <div style="width:44px;height:6px;border-radius:3px;background:color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface));overflow:hidden">
                        <div [style.width.%]="p.icp_score"
                          [style.background]="scoreColor(p.icp_score)"
                          style="height:100%"></div>
                      </div>
                      <b [style.color]="scoreColor(p.icp_score)">
                        {{ p.icp_score }}
                      </b>
                    } @else {
                      <span style="color:#d1d5db">—</span>
                    }
                    <button class="icon-btn" [title]="t('admin.edit.editScore')" (click)="startEditScore(p, $event)" [attr.aria-label]="t('admin.edit.editScore')"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg></button>
                  </div>
                }
              </td>
              <td style="font-size:12px">
                @if (p.branches_count != null) {
                  {{ p.branches_count }}
                  <span style="color:var(--gray-400)">({{ p.branches_scope }})</span>
                } @else { <span style="color:#d1d5db">—</span> }
              </td>
              @for (s of signalDefs(); track s.key) {
                <td class="sig-cell" [title]="signalTooltip(p, s.key, s.desc)">
                  <span class="sig-dot"
                    [class.sig-yes]="getSignal(p, s.key) === true"
                    [class.sig-no]="getSignal(p, s.key) === false">
                  </span>
                </td>
              }
              <td style="font-size:12px;white-space:nowrap">
                {{ p.imported_at | date:'d MMM y' }}
              </td>
              <td style="font-size:12px;white-space:nowrap">
                @if (p.enriched_at) {
                  {{ p.enriched_at | date:'d MMM y' }}
                } @else { <span style="color:#d1d5db">—</span> }
              </td>
              <td>
                @if (processingIds().has(p.id)) {
                  <span class="row-spin" [title]="t('admin.table.processing')"></span>
                } @else {
                  <span class="badge" [class]="statusClass(p.enrichment_status)">
                    {{ statusLabel(p.enrichment_status) }}
                  </span>
                }
              </td>
              <td (click)="$event.stopPropagation()">
                @if (p.has_partner) {
                  <button class="btn btn-g btn-sm" style="background:color-mix(in srgb, #d1fae5 var(--tint-mix), var(--surface));color:oklch(from #065f46 max(l, var(--text-min-l)) c h);border-color:#6ee7b7"
                    (click)="goToPartner(p.partner_nav_id!, p.nip)"
                    [title]="t('admin.table.goToPartnerTooltip')">
                    ↗ {{ t('admin.table.partner') }}
                  </button>
                } @else if (p.crm_lead_id) {
                  <button class="btn btn-g btn-sm"
                    (click)="goToLead(p.crm_lead_id!, p.nip)"
                    [title]="t('admin.table.goToCrmTooltip')">
                    ↗ CRM
                  </button>
                } @else if (p.has_lead) {
                  <button class="btn btn-g btn-sm" style="background:color-mix(in srgb, #dbeafe var(--tint-mix), var(--surface));color:oklch(from #1d4ed8 max(l, var(--text-min-l)) c h);border-color:#93c5fd"
                    (click)="goToLead(p.lead_id!, p.nip)"
                    [title]="t('admin.table.goToLeadTooltip')">
                    ↗ {{ t('admin.table.lead') }}
                  </button>
                } @else {
                  <button class="btn btn-p btn-sm"
                    [disabled]="toLeadLoading() === p.id"
                    (click)="qualifiesForLead(p) ? toLead(p) : explainLeadBlocked(p)"
                    [title]="leadButtonTooltip(p)">
                    @if (toLeadLoading() === p.id) { … } @else { → {{ t('admin.table.lead') }} }
                  </button>
                }
              </td>
              <!-- Menu ⋮ -->
              <td style="text-align:center;padding:4px 6px" (click)="$event.stopPropagation()">
                <button class="btn-menu"
                  [class.btn-menu-active]="openMenu() === p.id"
                  [disabled]="statusActioning() === p.id"
                  (click)="openMenuFor($event, p.id)"
                  [title]="t('admin.table.actions')">
                  @if (statusActioning() === p.id) { <i class="ei ei-hourglass"></i> } @else { ⋮ }
                </button>
              </td>
            </tr>

            <!-- Rozwinięty wiersz ze szczegółami -->
            @if (expanded() === p.id) {
              <tr class="detail-row">
                <td colspan="17" style="background:var(--gray-50);padding:14px 20px">

                  <!-- NOTATKA WALIDACYJNA -->
                  <div style="margin-bottom:16px;padding:12px 16px;background:var(--surface);border-radius:14px;box-shadow:var(--shadow-sm)"
                       (click)="$event.stopPropagation()">
                    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px">
                      <span style="font-size:12px;font-weight:700;color:var(--gray-500);text-transform:uppercase;letter-spacing:.04em">{{ t('admin.note.heading') }}</span>
                      @if (p.note_author) {
                        <span style="font-size:12px;color:var(--gray-400)">
                          {{ p.note_author }} · {{ p.note_updated_at | date:'d MMM y, HH:mm' }}
                        </span>
                      }
                    </div>
                    <textarea
                      [value]="noteEdits.get(p.id) ?? (p.note ?? '')"
                      (input)="onNoteInput(p.id, $any($event.target).value)"
                      (blur)="saveNote(p)"
                      maxlength="500"
                      rows="3"
                      [placeholder]="t('admin.note.placeholder')"
                      style="width:100%;box-sizing:border-box;padding:8px 12px;border:1px solid var(--gray-200);border-radius:12px;font-size:14px;line-height:1.5;resize:vertical;color:var(--gray-700);font-family:inherit;outline:none"
                      onfocus="this.style.borderColor='#3BAA5D'"
                      onblur="this.style.borderColor='var(--gray-200)'"
                    ></textarea>
                    <div style="text-align:right;font-size:12px;color:var(--gray-400);margin-top:2px">
                      {{ (noteEdits.get(p.id) ?? (p.note ?? '')).length }} / 500
                    </div>
                  </div>

                  <div style="display:grid;grid-template-columns:1fr 1fr;gap:20px">

                    <!-- Lewa kolumna: AI summary + sygnały + meta -->
                    <div>
                      @if (p.ai_summary) {
                        <div style="margin-bottom:12px">
                          <div class="detail-label">{{ t('admin.detail.aiSummary') }}</div>
                          <div style="font-size:14px;line-height:1.5">{{ p.ai_summary }}</div>
                        </div>
                      }
                      @if (p.icp_signals?.length) {
                        <div style="margin-bottom:12px">
                          <div class="detail-label">{{ t('admin.detail.icpSignals') }}</div>
                          <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:4px">
                            @for (s of signalDefs(); track s.key) {
                              <span [title]="s.desc" style="display:inline-flex;align-items:center;gap:4px;font-size:12px;padding:2px 8px;border-radius:12px;border:1px solid"
                                [style.background]="getSignal(p, s.key) === true ? 'color-mix(in srgb, #bbf7d0 var(--tint-mix), var(--surface))' : getSignal(p, s.key) === false ? 'color-mix(in srgb, #fee2e2 var(--tint-mix), var(--surface))' : 'var(--gray-100)'"
                                [style.borderColor]="getSignal(p, s.key) === true ? '#4ade80' : getSignal(p, s.key) === false ? '#fca5a5' : '#d1d5db'"
                                [style.color]="getSignal(p, s.key) === true ? 'oklch(from #166534 max(l, var(--text-min-l)) c h)' : getSignal(p, s.key) === false ? 'oklch(from #991b1b max(l, var(--text-min-l)) c h)' : 'var(--gray-500)'">
                                {{ getSignal(p, s.key) === true ? '✓' : getSignal(p, s.key) === false ? '✗' : '—' }}
                                {{ s.label }}
                              </span>
                            }
                          </div>
                        </div>
                      }
                      <div style="font-size:12px;display:flex;flex-direction:column;gap:4px">
                        @if (p.industry) {
                          <div><b>{{ t('admin.detail.industry') }}</b> {{ p.industry }}</div>
                        }
                        @if (p.city || p.voivodeship) {
                          <div><b>{{ t('admin.detail.location') }}</b> {{ p.city }}{{ p.city && p.voivodeship ? ', ' : '' }}{{ p.voivodeship }}</div>
                        }
                        @if (p.employment_count) {
                          <div><b>{{ t('admin.detail.employment') }}</b> {{ t('admin.detail.employeesCount', { count: p.employment_count }) }}</div>
                        } @else if (p.employment_range) {
                          <div><b>{{ t('admin.detail.employment') }}</b> {{ p.employment_range }}</div>
                        }
                        @if (p.company_size) {
                          <div><b>{{ t('admin.detail.companySize') }}</b> {{ p.company_size }}</div>
                        }
                        @if (p.krs_number) {
                          <div><b>KRS:</b> {{ p.krs_number }}</div>
                        }
                        @if (p.pkd_id) {
                          <div><b>{{ t('admin.detail.pkdImport') }}</b> {{ p.pkd_id }}{{ p.pkd_description ? ' — ' + p.pkd_description : '' }}</div>
                        }
                        @if (p.enrichment_log?.gus?.found && p.enrichment_log?.gus?.pkd_codes?.length) {
                          <div>
                            <b>{{ t('admin.detail.pkdGus') }}</b>
                            @for (code of (p.enrichment_log?.gus?.pkd_codes ?? []); track code) {
                              <span style="display:inline-block;margin:1px 4px 1px 0;padding:0 4px;background:var(--gray-100);border:1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface));border-radius:3px;font-size:12px;font-family:monospace">{{ code }}</span>
                            }
                          </div>
                        }
                        @if (p.icp_downgrade_flags?.length) {
                          <div><b>{{ t('admin.detail.downgraded') }}</b>
                            {{ p.icp_downgrade_flags!.map(f => f.label).join(', ') }}
                          </div>
                        }
                        @if (p.icp_bonus_signals?.length) {
                          <div><b>{{ t('admin.detail.bonus') }}</b>
                            {{ p.icp_bonus_signals!.filter(b => b.hit).map(b => b.label).join(', ') || t('admin.detail.none') }}
                          </div>
                        }
                        @if (p.website_url) {
                          <div style="display:flex;align-items:center;gap:8px">
                            <a [href]="p.website_url" target="_blank" (click)="$event.stopPropagation()"
                              style="color: var(--orange-text);text-decoration:none;font-size:12px">
                              <i class="ei ei-globe"></i> {{ p.website_url }}
                            </a>
                            @if (p.website_status === 'ok') {
                              <span style="font-size:10px;font-weight:600;color:oklch(from #16a34a max(l, var(--text-min-l)) c h);white-space:nowrap"
                                [title]="t('admin.website.ok')">✓ {{ t('admin.website.fetched') }}</span>
                            } @else if (p.website_status === 'blocked') {
                              <span style="font-size:10px;font-weight:600;color:oklch(from #d97706 max(l, var(--text-min-l)) c h);white-space:nowrap"
                                [title]="t('admin.website.blocked')"><i class="ei ei-warn"></i> Cloudflare</span>
                            } @else if (p.website_status === 'failed') {
                              <span style="font-size:10px;font-weight:600;color:oklch(from #d97706 max(l, var(--text-min-l)) c h);white-space:nowrap"
                                [title]="t('admin.website.failed')"><i class="ei ei-warn"></i> {{ t('admin.website.noContent') }}</span>
                            } @else if (p.website_status === 'not_found') {
                              <span style="font-size:10px;font-weight:600;color:var(--gray-400);white-space:nowrap"
                                [title]="t('admin.website.notFound')">✗ {{ t('admin.website.notFoundShortLabel') }}</span>
                            } @else if (p.website_status === 'unconfirmed') {
                              <span style="font-size:10px;font-weight:600;color:oklch(from #d97706 max(l, var(--text-min-l)) c h);white-space:nowrap"
                                [title]="t('admin.website.unconfirmed')"><i class="ei ei-warn"></i> {{ t('admin.website.unconfirmedLabel') }}</span>
                            }
                          </div>
                        }
                        @if (p.facebook_url) {
                          <div>
                            <a [href]="p.facebook_url" target="_blank" (click)="$event.stopPropagation()"
                              style="color:oklch(from #1877f2 max(l, var(--text-min-l)) c h);text-decoration:none;font-size:12px">
                              <b>f</b> {{ p.facebook_url }}
                            </a>
                          </div>
                        }
                        @if (p.linkedin_url) {
                          <div style="display:flex;align-items:center;gap:8px">
                            <a [href]="p.linkedin_url" target="_blank" (click)="$event.stopPropagation()"
                              style="color:oklch(from #0a66c2 max(l, var(--text-min-l)) c h);text-decoration:none;font-size:12px">
                              <b>in</b> {{ p.linkedin_url }}
                            </a>
                            @if (p.linkedin_status === 'ok') {
                              <span style="font-size:10px;font-weight:600;color:oklch(from #16a34a max(l, var(--text-min-l)) c h);white-space:nowrap"
                                [title]="t('admin.linkedin.ok')">✓ {{ t('admin.website.fetched') }}</span>
                            } @else if (p.linkedin_status === 'blocked') {
                              <span style="font-size:10px;font-weight:600;color:oklch(from #d97706 max(l, var(--text-min-l)) c h);white-space:nowrap"
                                [title]="t('admin.linkedin.blocked')"><i class="ei ei-warn"></i> {{ t('admin.linkedin.blockedLabel') }}</span>
                            } @else if (p.linkedin_status === 'not_found') {
                              <span style="font-size:10px;font-weight:600;color:var(--gray-400);white-space:nowrap"
                                [title]="t('admin.linkedin.notFound')">✗ {{ t('admin.website.notFoundShortLabel') }}</span>
                            }
                          </div>
                        }
                        @if (p.enrichment_status === 'no_website') {
                          <div style="color:oklch(from #92400e max(l, var(--text-min-l)) c h);background:color-mix(in srgb, #fef3c7 var(--tint-mix), var(--surface));padding:4px 8px;border-radius:8px;margin-top:4px;font-size:12px">
                            <i class="ei ei-warn"></i> {{ t('admin.detail.noWebsiteHalted') }}
                          </div>
                        }
                        @if (p.enrichment_error) {
                          <div style="color:oklch(from #dc2626 max(l, var(--text-min-l)) c h);margin-top:4px">
                            <b>{{ t('admin.detail.enrichmentError') }}</b> {{ p.enrichment_error }}
                          </div>
                        }
                      </div>
                    </div>

                    <!-- Prawa kolumna: osoba decyzyjna + kluczowe kontakty -->
                    <div>
                      <div style="margin-bottom:10px">
                        <div class="detail-label">{{ t('admin.detail.decisionMaker') }}</div>
                        <div style="border:1px solid color-mix(in srgb, #fbd0b6 var(--tint-mix), var(--surface));border-radius:6px;padding:8px 10px;background:color-mix(in srgb, #fff7ed var(--tint-mix), var(--surface));font-size:12px">
                          @if (isEditingContactField(p, 'name')) {
                            <div style="display:flex;gap:4px;align-items:center" (click)="$event.stopPropagation()">
                              <input class="inp inp-sm" style="flex:1" [maxlength]="contactTextMaxLength"
                                [placeholder]="t('admin.edit.contactName')"
                                [(ngModel)]="contactFieldDraft" (keydown.enter)="saveContactField(p)" (keydown.escape)="cancelEditContactField()">
                              <button class="icon-btn" [title]="t('admin.edit.save')" (click)="saveContactField(p, $event)" [attr.aria-label]="t('admin.edit.save')"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg></button>
                              <button class="icon-btn" [title]="t('admin.edit.cancel')" (click)="cancelEditContactField($event)" [attr.aria-label]="t('admin.edit.cancel')"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button>
                            </div>
                          } @else {
                            <div style="font-weight:600;display:flex;align-items:center;gap:6px">
                              {{ p.decision_maker_name || '—' }}
                              <button class="icon-btn" [title]="t('admin.edit.editName')" (click)="startEditContactField(p, 'name', $event)" [attr.aria-label]="t('admin.edit.editName')"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg></button>
                            </div>
                          }
                          @if (p.decision_maker_title) {
                            <div style="color:var(--gray-500)">{{ p.decision_maker_title }}{{ p.decision_maker_dept ? ' · ' + p.decision_maker_dept : '' }}</div>
                          }
                          <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:4px;align-items:center">
                            @if (isEditingContactField(p, 'email')) {
                              <div style="display:flex;gap:4px;align-items:center" (click)="$event.stopPropagation()">
                                <input class="inp inp-sm" type="email" style="width:180px" [maxlength]="contactTextMaxLength"
                                  [placeholder]="t('admin.edit.contactEmail')"
                                  [(ngModel)]="contactFieldDraft" (keydown.enter)="saveContactField(p)" (keydown.escape)="cancelEditContactField()">
                                <button class="icon-btn" [title]="t('admin.edit.save')" (click)="saveContactField(p, $event)" [attr.aria-label]="t('admin.edit.save')"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg></button>
                                <button class="icon-btn" [title]="t('admin.edit.cancel')" (click)="cancelEditContactField($event)" [attr.aria-label]="t('admin.edit.cancel')"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button>
                              </div>
                            } @else {
                              <span style="display:inline-flex;align-items:center;gap:4px">
                                @if (p.decision_maker_email) {
                                  <a [href]="'mailto:' + p.decision_maker_email"
                                    style="color: var(--orange-text);text-decoration:none"
                                    (click)="$event.stopPropagation()">
                                    <i class="ei ei-mail"></i> {{ p.decision_maker_email }}
                                  </a>
                                } @else {
                                  <span style="color:var(--gray-400)"><i class="ei ei-mail"></i> —</span>
                                }
                                <button class="icon-btn" [title]="t('admin.edit.editEmail')" (click)="startEditContactField(p, 'email', $event)" [attr.aria-label]="t('admin.edit.editEmail')"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg></button>
                              </span>
                            }
                            @if (isEditingContactField(p, 'phone')) {
                              <div style="display:flex;gap:4px;align-items:center" (click)="$event.stopPropagation()">
                                <input class="inp inp-sm" type="tel" style="width:140px" [maxlength]="contactPhoneMaxLength"
                                  [placeholder]="t('admin.edit.contactPhone')"
                                  [(ngModel)]="contactFieldDraft" (keydown.enter)="saveContactField(p)" (keydown.escape)="cancelEditContactField()">
                                <button class="icon-btn" [title]="t('admin.edit.save')" (click)="saveContactField(p, $event)" [attr.aria-label]="t('admin.edit.save')"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg></button>
                                <button class="icon-btn" [title]="t('admin.edit.cancel')" (click)="cancelEditContactField($event)" [attr.aria-label]="t('admin.edit.cancel')"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button>
                              </div>
                            } @else {
                              <span style="display:inline-flex;align-items:center;gap:4px">
                                <span style="color:var(--gray-700);font-size:12px"><i class="ei ei-phone"></i> {{ (p.decision_maker_phone | phone) || '—' }}</span>
                                <button class="icon-btn" [title]="t('admin.edit.editPhone')" (click)="startEditContactField(p, 'phone', $event)" [attr.aria-label]="t('admin.edit.editPhone')"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg></button>
                              </span>
                            }
                            @if (p.decision_maker_linkedin) {
                              <a [href]="p.decision_maker_linkedin" target="_blank"
                                style="color:oklch(from #0a66c2 max(l, var(--text-min-l)) c h);text-decoration:none;font-weight:600"
                                (click)="$event.stopPropagation()">
                                in LI
                              </a>
                            }
                            @if (p.decision_maker_facebook) {
                              <a [href]="p.decision_maker_facebook" target="_blank"
                                style="color:oklch(from #1877f2 max(l, var(--text-min-l)) c h);text-decoration:none;font-weight:600"
                                (click)="$event.stopPropagation()">
                                f FB
                              </a>
                            }
                          </div>
                        </div>
                      </div>

                      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
                        <div class="detail-label" style="margin-bottom:0">{{ t('admin.detail.keyContacts', { count: p.key_contacts?.length ?? 0 }) }}</div>
                        @if (editingKeyContactsId() !== p.id) {
                          <div style="display:flex;align-items:center;gap:4px">
                            @if ((p.key_contacts?.length ?? 0) < maxKeyContacts) {
                              <button class="btn btn-g btn-sm" (click)="addKeyContact(p, $event)">{{ t('admin.edit.addContact') }}</button>
                            }
                            <button class="icon-btn" [title]="t('admin.edit.editKeyContacts')" (click)="startEditKeyContacts(p, $event)" [attr.aria-label]="t('admin.edit.editKeyContacts')"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg></button>
                          </div>
                        }
                      </div>
                      @if (p.key_contacts?.length && (editingKeyContactsId() !== p.id || keyContactsAddOnly())) {
                        <div style="display:flex;flex-direction:column;gap:8px;margin-top:4px">
                          @for (c of p.key_contacts!; track $index) {
                            <div style="border:1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface));border-radius:6px;
                                        padding:8px 10px;background:var(--surface);font-size:12px">
                              @if (c.name || c.role === 'decision_maker') {
                                <div style="display:flex;align-items:center;gap:6px;margin-bottom:2px">
                                  @if (c.name) {
                                    <div style="font-weight:600">{{ c.name }}</div>
                                  }
                                  @if (c.role === 'decision_maker') {
                                    <span class="dm-badge">{{ t('admin.edit.decisionMaker') }}</span>
                                  }
                                </div>
                              }
                              @if (c.title) {
                                <div style="color:var(--gray-500);margin-bottom:4px">{{ c.title }}</div>
                              }
                              <div style="display:flex;flex-wrap:wrap;gap:8px">
                                @if (c.email) {
                                  <a [href]="'mailto:' + c.email"
                                    style="color: var(--orange-text);text-decoration:none"
                                    (click)="$event.stopPropagation()">
                                    <i class="ei ei-mail"></i> {{ c.email }}
                                  </a>
                                }
                                @if (c.phone) {
                                  <a [href]="'tel:' + c.phone"
                                    style="color:var(--gray-700);text-decoration:none"
                                    (click)="$event.stopPropagation()">
                                    <i class="ei ei-phone"></i> {{ c.phone | phone }}
                                  </a>
                                }
                              </div>
                            </div>
                          }
                        </div>
                      } @else if (p.enrichment_status === 'done' && editingKeyContactsId() !== p.id) {
                        <div style="font-size:12px;color:var(--gray-400);padding-top:4px">
                          {{ t('admin.detail.noKeyContacts') }}
                        </div>
                      }
                      @if (editingKeyContactsId() === p.id) {
                        <div style="display:flex;flex-direction:column;gap:8px;margin-top:4px" (click)="$event.stopPropagation()">
                          @for (c of keyContactsDraft(); track $index) {
                            @if (!keyContactsAddOnly() || $index === keyContactsDraft().length - 1) {
                            <div style="border:1px solid var(--gray-300);border-radius:6px;padding:8px 10px;background:var(--gray-50);font-size:12px;display:flex;flex-direction:column;gap:5px">
                              <div style="display:flex;gap:6px">
                                <input class="inp inp-sm" style="flex:1" [maxlength]="contactTextMaxLength"
                                  [attr.data-key-contact-name]="$index"
                                  [placeholder]="t('admin.edit.contactName')" [(ngModel)]="c.name" (ngModelChange)="markKeyContactManual(c)">
                                <button class="icon-btn icon-btn-danger" [title]="t('admin.edit.removeContact')" (click)="removeKeyContactDraft($index, $event)" [attr.aria-label]="t('admin.edit.removeContact')"><i class="ei ei-trash"></i></button>
                              </div>
                              <input class="inp inp-sm" [maxlength]="contactTextMaxLength"
                                [placeholder]="t('admin.edit.contactTitle')" [(ngModel)]="c.title" (ngModelChange)="markKeyContactManual(c)">
                              <div style="display:flex;gap:6px">
                                <input class="inp inp-sm" type="email" style="flex:1" [maxlength]="contactTextMaxLength"
                                  [placeholder]="t('admin.edit.contactEmail')" [(ngModel)]="c.email" (ngModelChange)="markKeyContactManual(c)">
                                <input class="inp inp-sm" type="tel" style="flex:1" [maxlength]="contactPhoneMaxLength"
                                  [placeholder]="t('admin.edit.keyContactPhone')" [(ngModel)]="c.phone" (ngModelChange)="markKeyContactManual(c)">
                              </div>
                              <label style="display:flex;align-items:center;gap:6px;font-size:11px;color:var(--gray-700);cursor:pointer">
                                <input type="checkbox" [checked]="c.role === 'decision_maker'" (change)="setKeyContactDecisionMaker($index, $event)">
                                {{ t('admin.edit.decisionMaker') }}
                              </label>
                            </div>
                            }
                          }
                          @if (keyContactsAddOnly()) {
                          } @else if (keyContactsDraft().length < maxKeyContacts) {
                            <button class="btn btn-g btn-sm" style="align-self:flex-start" (click)="addKeyContactDraft($event)">{{ t('admin.edit.addContact') }}</button>
                          } @else {
                            <div style="font-size:11px;color:var(--gray-500)">{{ t('admin.edit.maxContacts', { max: maxKeyContacts }) }}</div>
                          }
                          <div style="display:flex;gap:6px;margin-top:2px">
                            <button class="btn btn-p btn-sm" [disabled]="isSavingKeyContacts()" (click)="saveKeyContacts(p, $event)">{{ t('admin.edit.save') }}</button>
                            <button class="btn btn-g btn-sm" (click)="cancelEditKeyContacts($event)">{{ t('admin.edit.cancel') }}</button>
                          </div>
                        </div>
                      }
                    </div>

                  </div>

                  <!-- Log enrichmentu — pełna szerokość -->
                  @if (p.enrichment_log) {
                    <div class="enrich-log">
                      <div class="detail-label" style="margin-bottom:10px">
                        {{ t('admin.log.heading') }}
                        <span style="font-weight:400;color:var(--gray-400);margin-left:8px;text-transform:none;letter-spacing:0">
                          {{ p.enrichment_log.timestamp | date:'d MMM y, HH:mm' }}
                        </span>
                      </div>

                      <div class="log-steps">

                        <!-- GUS -->
                        @if (p.enrichment_log?.gus !== undefined) {
                          <div class="log-step">
                            <div class="log-badge" [class.log-badge-ok]="p.enrichment_log?.gus?.found"
                                 [class.log-badge-err]="!p.enrichment_log?.gus?.found">GUS</div>
                            <div class="log-step-body">
                              @if (p.enrichment_log?.gus?.found) {
                                <span class="log-ok">✓ REGON {{ p.enrichment_log?.gus?.regon }}</span>
                                @if (p.enrichment_log?.gus?.pkd_main) {
                                  <span class="log-detail"> · PKD {{ p.enrichment_log?.gus?.pkd_main }}</span>
                                }
                                @if ((p.enrichment_log?.gus?.pkd_codes?.length ?? 0) > 1) {
                                  @if (expandedGusIds().has(p.id)) {
                                    <span style="display:inline-flex;flex-wrap:wrap;gap:2px;margin-left:4px;vertical-align:middle">
                                      @for (code of (p.enrichment_log?.gus?.pkd_codes ?? []); track code) {
                                        <span style="padding:0 4px;background:var(--gray-100);border:1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface));border-radius:3px;font-size:10px;font-family:monospace">{{ code }}</span>
                                      }
                                    </span>
                                    <button class="log-expand-btn" (click)="toggleGusExpand(p.id, $event)">{{ t('admin.log.collapse') }}</button>
                                  } @else {
                                    <button class="log-expand-btn" (click)="toggleGusExpand(p.id, $event)">{{ t('admin.log.more', { count: (p.enrichment_log?.gus?.pkd_codes?.length ?? 1) - 1 }) }}</button>
                                  }
                                }
                              } @else {
                                <span class="log-err">✗ {{ t('admin.log.gusNotFound') }}</span>
                                @if (p.enrichment_log?.gus?.error) {
                                  <span class="log-muted"> — {{ p.enrichment_log?.gus?.error }}</span>
                                }
                              }
                            </div>
                          </div>
                        }

                        <!-- KRS -->
                        <div class="log-step">
                          <div class="log-badge" [class.log-badge-ok]="p.enrichment_log.krs?.found"
                               [class.log-badge-err]="!p.enrichment_log.krs?.found">KRS</div>
                          <div class="log-step-body">
                            @if (p.enrichment_log.krs?.found) {
                              <span class="log-ok">✓ {{ t('admin.log.found') }}</span>
                              @if (p.enrichment_log.krs!.legal_form) {
                                <span class="log-detail"> — {{ p.enrichment_log.krs!.legal_form }}</span>
                              }
                              @if (p.enrichment_log.krs!.branches_count) {
                                <span class="log-detail"> · {{ t('admin.log.branchesCount', { count: p.enrichment_log.krs!.branches_count }) }} ({{ p.enrichment_log.krs!.branches_scope }})</span>
                              }
                              @if (!p.enrichment_log.krs!.had_website) {
                                <span class="log-muted"> · {{ t('admin.log.noUrlInRegistry') }}</span>
                              }
                            } @else {
                              <span class="log-err">✗ {{ t('admin.log.krsNotFound') }}</span>
                            }
                          </div>
                        </div>

                        <!-- Website -->
                        <div class="log-step">
                          <div class="log-badge" [class.log-badge-ok]="p.enrichment_log.website?.url"
                               [class.log-badge-err]="!p.enrichment_log.website?.url">WWW</div>
                          <div class="log-step-body">
                            @if (p.enrichment_log.website?.url) {
                              <a [href]="p.enrichment_log.website!.url!" target="_blank"
                                 class="log-ok" style="text-decoration:none"
                                 (click)="$event.stopPropagation()">
                                ✓ {{ p.enrichment_log.website!.url }}
                              </a>
                              <span class="log-detail"> · {{ t('admin.log.method') }} {{ websiteMethodLabel(p.enrichment_log.website!.method) }}</span>
                              @if (p.enrichment_log.website!.pages_count) {
                                <span class="log-detail"> · {{ t('admin.log.pagesCount', { count: p.enrichment_log.website!.pages_count }) }}</span>
                              }
                              @if (p.enrichment_log.website!.chars_extracted) {
                                <span class="log-detail"> · {{ t('admin.log.charsCount', { count: p.enrichment_log.website!.chars_extracted }) }}</span>
                              }
                            } @else {
                              <span class="log-err">✗ {{ t('admin.log.websiteNotFound') }}</span>
                              <span class="log-muted"> ({{ t('admin.log.method') }} {{ websiteMethodLabel(p.enrichment_log.website?.method || 'none') }})</span>
                            }
                          </div>
                        </div>

                        <!-- Claude -->
                        @if (p.enrichment_log.claude) {
                          <div class="log-step log-step-claude">
                            <div class="log-badge log-badge-ok">AI</div>
                            <div class="log-step-body" style="flex:1">
                              <span class="log-ok">✓ Claude</span>
                              <span class="log-detail"> {{ p.enrichment_log.claude.model }}</span>
                              @if (p.enrichment_log.claude.signal_reasoning) {
                                <div class="log-signals">
                                  @for (s of signalDefs(); track s.key) {
                                    @if (getSignalReasoning(p, s.key)) {
                                      <div class="log-signal-row">
                                        <span class="sig-dot log-sig-dot"
                                          [class.sig-yes]="getSignal(p, s.key) === true"
                                          [class.sig-no]="getSignal(p, s.key) === false">
                                        </span>
                                        <span class="log-signal-key">{{ s.label }}</span>
                                        <span class="log-signal-reason">
                                          {{ getSignalReasoning(p, s.key) }}
                                        </span>
                                      </div>
                                    }
                                  }
                                </div>
                              }
                            </div>
                          </div>
                        }

                      </div>
                    </div>
                  }

                </td>
              </tr>
            }
          } @empty {
            <tr>
              <td colspan="16" style="text-align:center;color:var(--gray-400);padding:40px">
                {{ t('admin.table.empty') }}
              </td>
            </tr>
          }
        </tbody>
      </table>
      </div>

      <!-- Paginacja -->
      <wt-page-nav style="margin-top:16px" [page]="page()" [total]="total()" (pageChange)="setPage($event)" />

    </div>

    <!-- Dropdown menu — position:fixed, nie jest przycinany przez overflow tabeli -->
    @if (activeMenuProspect() != null) {
      <div class="row-menu"
        [style.top.px]="menuPos()!.top"
        [style.right.px]="menuPos()!.right"
        (click)="$event.stopPropagation()">

        @if (activeMenuProspect()!.enrichment_status !== 'hold') {
          <button class="mi" (click)="setStatus(activeMenuProspect()!, 'hold'); closeMenu()">
            ⏸️ {{ t('admin.status.hold') }}
          </button>
        } @else {
          <button class="mi" (click)="setStatus(activeMenuProspect()!, 'pending'); closeMenu()">
            ▶ {{ t('admin.menu.restoreToQueue') }}
          </button>
        }

        @if (activeMenuProspect()!.enrichment_status !== 'archived') {
          <button class="mi" (click)="setStatus(activeMenuProspect()!, 'archived'); closeMenu()">
            <i class="ei ei-package"></i> {{ t('admin.bulk.archive') }}
          </button>
        } @else {
          <button class="mi" (click)="setStatus(activeMenuProspect()!, 'pending'); closeMenu()">
            ▶ {{ t('admin.menu.restoreFromArchive') }}
          </button>
        }

        <button class="mi" (click)="openReprocessDialog(activeMenuProspect()!)">
          <i class="ei ei-refresh"></i> Re-process
        </button>

        @if (activeMenuProspect()!.enrichment_log) {
          <button class="mi" (click)="openInspect(activeMenuProspect()!)">
            <i class="ei ei-search"></i> {{ t('admin.menu.inspect') }}
          </button>
        }

        <div class="mi-sep"></div>

        <button class="mi mi-danger" (click)="deleteProspect(activeMenuProspect()!)">
          <i class="ei ei-trash"></i> {{ t('admin.menu.delete') }}
        </button>
      </div>
    }

    <!-- Modal: potwierdzenie NIP i wybór handlowca przed utworzeniem leada -->
    @if (toLeadDialog() != null) {
      <div class="inspect-overlay" (click)="toLeadDialog.set(null)"></div>
      <div class="inspect-modal" style="max-width:420px;padding:24px" (click)="$event.stopPropagation()">
        <div style="font-weight:600;font-size:16px;margin-bottom:4px">{{ t('admin.toLead.heading') }}</div>
        <div style="font-size:14px;color:var(--gray-500);margin-bottom:16px">
          {{ toLeadDialog()!.company_name || toLeadDialog()!.nip }}
        </div>

        <label style="display:block;font-size:12px;font-weight:600;color:var(--gray-700);margin-bottom:4px">
          {{ t('admin.toLead.taxIdLabel') }}
        </label>
        <div style="position:relative;margin-bottom:4px">
          <input class="inp" style="width:100%;box-sizing:border-box"
            [(ngModel)]="toLeadNipValue"
            maxlength="13"
            placeholder="0000000000"
            [class.fi-err]="isToLeadSubmitted && toLeadNipDigits.length !== 10">
          @if (toLeadNipDigits !== toLeadDialog()!.nip) {
            <span style="position:absolute;right:10px;top:50%;transform:translateY(-50%);font-size:12px;color:oklch(from #d97706 max(l, var(--text-min-l)) c h);font-weight:600">
              {{ t('admin.toLead.changed') }}
            </span>
          }
        </div>
        @if (isToLeadSubmitted && toLeadNipDigits.length !== 10) { <span class="ferr">{{ t('admin.errors.nip') }}</span> }
        <div style="font-size:12px;color:var(--gray-500);margin-bottom:16px">
          {{ t('admin.toLead.taxIdHint') }}
          @if (toLeadNipDigits !== toLeadDialog()!.nip && toLeadNipDigits.length === 10) {
            <span style="color:oklch(from #d97706 max(l, var(--text-min-l)) c h)"> {{ t('admin.toLead.prospectWillUpdate') }}</span>
          }
        </div>

        <label style="display:block;font-size:12px;font-weight:600;color:var(--gray-700);margin-bottom:6px">
          {{ t('admin.toLead.assignTo') }}
        </label>
        <select style="width:100%;height:36px;margin-bottom:20px"
          [ngModel]="toLeadAssignedTo()"
          (ngModelChange)="toLeadAssignedTo.set($event)">
          <option value="">{{ t('admin.toLead.assignToSelf') }}</option>
          @for (u of salesUsers(); track u.id) {
            <option [value]="u.id">{{ u.display_name }}</option>
          }
        </select>

        <label style="display:block;font-size:12px;font-weight:600;color:var(--gray-700);margin-bottom:4px">
          {{ t('admin.toLead.tagLabel') }}
        </label>
        <input class="inp" style="width:100%;box-sizing:border-box;margin-bottom:20px"
          [(ngModel)]="toLeadTagValue"
          maxlength="50"
          [placeholder]="t('admin.toLead.tagPlaceholder')">

        @if (toLeadDuplicateError()) {
          <div style="background:var(--gray-50);border:1px solid color-mix(in srgb, #fecdd3 var(--tint-mix), var(--surface));border-radius:12px;padding:12px 16px;margin-bottom:16px;font-size:12px;color:oklch(from #991b1b max(l, var(--text-min-l)) c h)">
            {{ t('admin.toLead.duplicateWarning') }}
            <strong>{{ toLeadDuplicateError()!.src === 'lead' ? t('admin.table.lead') : t('admin.table.partner') }}</strong>:
            „{{ toLeadDuplicateError()!.company }}"
          </div>
        }

        <div style="display:flex;gap:8px;justify-content:flex-end">
          @if (isToLeadSubmitted) { <wt-form-error-summary [count]="toLeadNipDigits.length === 10 ? 0 : 1" /> }
          <button class="btn btn-g"
            (click)="toLeadDialog.set(null)">{{ t('admin.bulk.cancel') }}</button>
          <button class="btn btn-p"
            [disabled]="!!toLeadLoading()"
            (click)="confirmToLead()">
            {{ toLeadLoading() ? t('admin.toLead.creating') : toLeadDuplicateError() ? t('admin.toLead.createAnyway') : t('admin.toLead.create') }}
          </button>
        </div>
      </div>
    }

    <!-- Inspect modal — wizualizacja logiki enrichmentu -->
    @if (inspectTarget() != null) {
      <div class="inspect-overlay" (click)="inspectTarget.set(null)"></div>
      <div class="inspect-modal" (click)="$event.stopPropagation()">

        <div class="inspect-header">
          <div class="inspect-title">
            <span style="font-size:12px;color:var(--gray-500);font-weight:500"><i class="ei ei-search"></i> {{ t('admin.inspect.heading') }}</span>
            <span class="inspect-company">{{ inspectTarget()!.company_name || inspectTarget()!.nip }}</span>
          </div>
          <div style="display:flex;align-items:center;gap:8px">
            <div class="inspect-tabs">
              <button class="inspect-tab" [class.inspect-tab-active]="inspectView() === 'analysis'"
                (click)="inspectView.set('analysis')">{{ t('admin.inspect.tabAnalysis') }}</button>
              <button class="inspect-tab" [class.inspect-tab-active]="inspectView() === 'prompt'"
                (click)="switchToPrompt()">{{ t('admin.inspect.tabPrompt') }}</button>
              <button class="inspect-tab" [class.inspect-tab-active]="inspectView() === 'scoring'"
                (click)="switchToScoringRules()">{{ t('admin.inspect.tabScoring') }}</button>
            </div>
            <button class="inspect-close" (click)="inspectTarget.set(null)" [attr.aria-label]="'actions.close' | transloco">✕</button>
          </div>
        </div>

        <!-- Widok: Prompt -->
        @if (inspectView() === 'prompt') {
          <div class="inspect-prompt-view">
            @if (inspectPromptLoading()) {
              <div style="display:flex;align-items:center;justify-content:center;height:100%;gap:10px;color:var(--gray-400);font-size:14px">
                <span class="row-spin"></span> {{ t('admin.inspect.loadingPrompt') }}
              </div>
            } @else if (inspectPrompt()) {
              <pre class="inspect-prompt-pre">{{ inspectPrompt() }}</pre>
            }
          </div>
        }

        <!-- Widok: Zasady naliczania punktów — algorytm jako dane (JSON),
             wprost z ICP_SIGNALS/ICP_GATE_DEFS/ICP_BONUS_SIGNALS/blacklisty w
             backendzie (GET /scoring-rules) — nie ręcznie przepisywana kopia. -->
        @if (inspectView() === 'scoring') {
          <div class="inspect-prompt-view">
            @if (inspectScoringRulesLoading()) {
              <div style="display:flex;align-items:center;justify-content:center;height:100%;gap:10px;color:var(--gray-400);font-size:14px">
                <span class="row-spin"></span> {{ t('admin.inspect.loadingScoring') }}
              </div>
            } @else if (inspectScoringRules()) {
              <pre class="inspect-prompt-pre">{{ inspectScoringRules() | json }}</pre>
            }
          </div>
        }

        <!-- Widok: Analiza -->
        @if (inspectView() === 'analysis') {
        <div class="inspect-body">

          <!-- Kolumna lewa: dane wejściowe -->
          <div class="inspect-col-left">
            <div class="inspect-section-title">{{ t('admin.inspect.inputData') }}</div>

            <!-- GUS -->
            @if (inspectTarget()!.enrichment_log!.gus !== undefined) {
              <div class="inspect-card">
                <div class="inspect-card-header">
                  <span class="inspect-badge"
                    [class.inspect-badge-ok]="inspectTarget()!.enrichment_log!.gus?.found"
                    [class.inspect-badge-err]="!inspectTarget()!.enrichment_log!.gus?.found">GUS</span>
                  <span style="font-size:12px">
                    {{ inspectTarget()!.enrichment_log!.gus?.found ? t('admin.inspect.foundInRegon') : t('admin.inspect.notFound') }}
                  </span>
                </div>
                @if (inspectTarget()!.enrichment_log!.gus?.found) {
                  <div class="inspect-kv">
                    <div class="inspect-row">
                      <span class="ik">REGON</span>
                      <span class="iv" style="font-family:monospace">{{ inspectTarget()!.enrichment_log?.gus?.regon }}</span>
                    </div>
                    @if (inspectTarget()!.enrichment_log?.gus?.official_name) {
                      <div class="inspect-row">
                        <span class="ik">{{ t('admin.inspect.officialName') }}</span>
                        <span class="iv">{{ inspectTarget()!.enrichment_log?.gus?.official_name }}</span>
                      </div>
                    }
                    @if (inspectTarget()!.enrichment_log?.gus?.pkd_codes?.length) {
                      <div class="inspect-row" style="align-items:flex-start">
                        <span class="ik">{{ t('admin.inspect.pkdCodes') }}</span>
                        <span class="iv" style="display:flex;flex-wrap:wrap;gap:4px">
                          @for (code of (inspectTarget()!.enrichment_log?.gus?.pkd_codes ?? []); track code) {
                            <span style="padding:1px 6px;background:var(--gray-100);border:1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface));border-radius:3px;font-size:10px;font-family:monospace"
                              [class.inspect-highlight]="code === inspectTarget()!.enrichment_log?.gus?.pkd_main">{{ code }}</span>
                          }
                        </span>
                      </div>
                    }
                  </div>
                }
              </div>
            }

            <!-- KRS -->
            <div class="inspect-card">
              <div class="inspect-card-header">
                <span class="inspect-badge"
                  [class.inspect-badge-ok]="inspectTarget()!.enrichment_log!.krs?.found"
                  [class.inspect-badge-err]="!inspectTarget()!.enrichment_log!.krs?.found">KRS</span>
                <span style="font-size:12px">
                  {{ inspectTarget()!.enrichment_log!.krs?.found ? t('admin.inspect.found') : t('admin.inspect.notFound') }}
                </span>
              </div>
              @if (inspectTarget()!.enrichment_log!.krs?.found) {
                <div class="inspect-kv">
                  @if (inspectTarget()!.krs_number) {
                    <div class="inspect-row"><span class="ik">{{ t('admin.inspect.krsNumber') }}</span><span class="iv" style="font-family:monospace">{{ inspectTarget()!.krs_number }}</span></div>
                  }
                  @if (inspectTarget()!.legal_form) {
                    <div class="inspect-row"><span class="ik">{{ t('admin.inspect.legalForm') }}</span><span class="iv">{{ inspectTarget()!.legal_form }}</span></div>
                  }
                  @if (inspectTarget()!.enrichment_log!.krs!.branches_count != null) {
                    <div class="inspect-row">
                      <span class="ik">{{ t('admin.inspect.krsBranches') }}</span>
                      <span class="iv inspect-highlight">{{ inspectTarget()!.enrichment_log!.krs!.branches_count }} ({{ inspectTarget()!.enrichment_log!.krs!.branches_scope }})</span>
                    </div>
                  }
                  <div class="inspect-row">
                    <span class="ik">{{ t('admin.inspect.krsUrl') }}</span>
                    <span class="iv" [class.inspect-muted]="!inspectTarget()!.enrichment_log!.krs!.had_website">
                      {{ inspectTarget()!.enrichment_log!.krs!.had_website ? t('admin.inspect.present') : t('admin.detail.none') }}
                    </span>
                  </div>
                </div>
              }
            </div>

            <!-- Website -->
            <div class="inspect-card">
              <div class="inspect-card-header">
                <span class="inspect-badge"
                  [class.inspect-badge-ok]="inspectTarget()!.enrichment_log!.website?.url && !inspectTarget()!.enrichment_log!.website?.identity_check_failed"
                  [class.inspect-badge-err]="!inspectTarget()!.enrichment_log!.website?.url || inspectTarget()!.enrichment_log!.website?.identity_check_failed">WWW</span>
                <span style="font-size:12px">
                  @if (inspectTarget()!.enrichment_log!.website?.identity_check_failed) {
                    <i class="ei ei-warn"></i> {{ t('admin.website.unconfirmedLabel') }}
                  } @else {
                    {{ inspectTarget()!.enrichment_log!.website?.url ? t('admin.inspect.found') : t('admin.inspect.noWebsite') }}
                  }
                </span>
              </div>
              <div class="inspect-kv">
                @if (inspectTarget()!.enrichment_log!.website?.identity_check; as idc) {
                  <div class="inspect-row">
                    <span class="ik">{{ t('admin.inspect.identity') }}</span>
                    <span class="iv">
                      {{ idc.verified ? t('admin.inspect.identityVerified') : t('admin.inspect.identityUnverified') }} ({{ idc.reason }}{{ idc.decided_by ? ', ' + idc.decided_by : '' }})
                      @if (idc.fallback?.attempted) {
                        — {{ t('admin.inspect.subpagesChecked', { count: idc.fallback!.pages_checked?.length ?? 0 }) }}
                      }
                    </span>
                  </div>
                }
                @if (inspectTarget()!.enrichment_log!.website?.url) {
                  <div class="inspect-row">
                    <span class="ik">URL</span>
                    <a [href]="inspectTarget()!.enrichment_log!.website!.url!" target="_blank"
                       class="iv inspect-link" (click)="$event.stopPropagation()">
                      {{ inspectTarget()!.enrichment_log!.website!.url }}
                    </a>
                  </div>
                }
                <div class="inspect-row">
                  <span class="ik">{{ t('admin.inspect.method') }}</span>
                  <span class="iv">{{ websiteMethodLabel(inspectTarget()!.enrichment_log!.website?.method || 'none') }}</span>
                </div>
                @if (inspectTarget()!.enrichment_log!.website?.pages_count) {
                  <div class="inspect-row">
                    <span class="ik">{{ t('admin.inspect.pages') }}</span>
                    <span class="iv inspect-highlight">{{ inspectTarget()!.enrichment_log!.website!.pages_count }}</span>
                  </div>
                }
                @if (inspectTarget()!.enrichment_log!.website?.chars_extracted) {
                  <div class="inspect-row">
                    <span class="ik">{{ t('admin.inspect.chars') }}</span>
                    <span class="iv">{{ inspectTarget()!.enrichment_log!.website!.chars_extracted! | number }}</span>
                  </div>
                }
              </div>
            </div>

            <!-- Model AI -->
            @if (inspectTarget()!.enrichment_log!.claude) {
              <div class="inspect-card" style="background:var(--gray-50);border-color:color-mix(in srgb, #bae6fd var(--tint-mix), var(--surface))">
                <div class="inspect-card-header">
                  <span class="inspect-badge" style="background:color-mix(in srgb, #e0e7ff var(--tint-mix), var(--surface));color:oklch(from #3730a3 max(l, var(--text-min-l)) c h)">AI</span>
                  <span style="font-size:12px">Claude</span>
                </div>
                <div class="inspect-kv">
                  <div class="inspect-row">
                    <span class="ik">Model</span>
                    <span class="iv" style="font-family:monospace;font-size:10px">{{ inspectTarget()!.enrichment_log!.claude!.model }}</span>
                  </div>
                </div>
              </div>
            }
          </div>

          <!-- Kolumna prawa: sygnały + scoring -->
          <div class="inspect-col-right">

            <div class="inspect-section-title">{{ t('admin.inspect.signalsHeading') }}</div>
            <div class="inspect-signals">
              @for (s of signalDefs(); track s.key) {
                <div class="inspect-signal-row"
                  [class.inspect-signal-true]="getSignal(inspectTarget()!, s.key) === true"
                  [class.inspect-signal-false]="getSignal(inspectTarget()!, s.key) === false">
                  <span class="inspect-sig-dot sig-dot"
                    [class.sig-yes]="getSignal(inspectTarget()!, s.key) === true"
                    [class.sig-no]="getSignal(inspectTarget()!, s.key) === false">
                  </span>
                  <div class="inspect-signal-body">
                    <div class="inspect-signal-name">{{ s.label }}</div>
                    @if (getSignalReasoning(inspectTarget()!, s.key)) {
                      <div class="inspect-signal-reason">{{ getSignalReasoning(inspectTarget()!, s.key) }}</div>
                    } @else {
                      <div class="inspect-signal-reason inspect-muted">{{ t('admin.inspect.noReasoning') }}</div>
                    }
                  </div>
                  <code class="inspect-signal-val">{{ getSignal(inspectTarget()!, s.key) === true ? 'true' : getSignal(inspectTarget()!, s.key) === false ? 'false' : 'null' }}</code>
                </div>
              }
            </div>

            <!-- Kalkulacja score -->
            <div class="inspect-section-title" style="margin-top:18px">{{ t('admin.inspect.scoreCalculation') }}</div>
            @if (inspectScoreBreakdown(); as sb) {
              <div class="inspect-score-breakdown">
                <div class="sb-row">
                  <span class="sb-label">{{ t('admin.inspect.activeSignals') }}</span>
                  <span class="sb-value">{{ sb.trueCount }} / {{ signalDefs().length }}</span>
                </div>
                <div class="sb-row">
                  <span class="sb-label">{{ t('admin.inspect.signalsSum', { trueCount: sb.trueCount, total: signalDefs().length }) }}</span>
                  <span class="sb-value sb-plus">{{ sb.raw }}</span>
                </div>
                @for (b of sb.bonusBreakdown; track b.id) {
                  @if (b.hit) {
                    <div class="sb-row">
                      <span class="sb-label">{{ t('admin.detail.bonus') }} {{ b.label }}</span>
                      <span class="sb-value sb-plus">+{{ b.points }}</span>
                    </div>
                  }
                }
                @for (f of sb.downgradeFlags; track f.id) {
                  @if (f.points) {
                    <div class="sb-row">
                      <span class="sb-label">{{ f.label }}</span>
                      <span class="sb-value sb-minus">{{ f.points }}</span>
                    </div>
                  }
                }
                <div class="sb-row sb-total">
                  <span class="sb-label">{{ t('admin.inspect.computedScore') }}</span>
                  <span class="sb-value">= {{ sb.total }}</span>
                </div>
                @if (sb.actualScore != null && sb.actualScore !== sb.total) {
                  <div class="sb-row" style="font-size:11px;color:var(--gray-400);background:var(--gray-50)">
                    <span class="sb-label">{{ t('admin.inspect.savedScore') }}</span>
                    <span class="sb-value">{{ sb.actualScore }}</span>
                  </div>
                }
              </div>
            }

          </div>
        </div>

        <!-- Footer: AI summary + kontakty + lokalizacje -->
        <div class="inspect-footer">
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px">

            @if (inspectTarget()!.ai_summary) {
              <div>
                <div class="inspect-section-title" style="margin-bottom:4px">{{ t('admin.detail.aiSummary') }}</div>
                <div style="font-size:12px;line-height:1.6;color:var(--gray-700)">{{ inspectTarget()!.ai_summary }}</div>
              </div>
            }

          </div>

          @if (inspectTarget()!.key_contacts?.length) {
            <div style="margin-top:12px">
              <div class="inspect-section-title" style="margin-bottom:6px">
                {{ t('admin.inspect.keyContacts', { count: inspectTarget()!.key_contacts!.length }) }}
              </div>
              <div style="display:flex;flex-wrap:wrap;gap:8px">
                @for (c of inspectTarget()!.key_contacts!; track $index) {
                  <div class="inspect-contact-card">
                    @if (c.name) { <div style="font-weight:600;font-size:12px;color:var(--gray-800);margin-bottom:1px">{{ c.name }}</div> }
                    @if (c.title) { <div style="font-size:12px;color:var(--gray-500);margin-bottom:4px">{{ c.title }}</div> }
                    <div style="display:flex;flex-direction:column;gap:2px">
                      @if (c.email) {
                        <a [href]="'mailto:' + c.email" style="color: var(--orange-text);text-decoration:none;font-size:12px" (click)="$event.stopPropagation()"><i class="ei ei-mail"></i> {{ c.email }}</a>
                      }
                      @if (c.phone) {
                        <span style="color:var(--gray-700);font-size:12px"><i class="ei ei-phone"></i> {{ c.phone | phone }}</span>
                      }
                    </div>
                  </div>
                }
              </div>
            </div>
          }
        </div>

        } <!-- /inspectView === 'analysis' -->

      </div>
    }

    <!-- Re-process dialog — edycja pól przed przetworzeniem -->
    @if (reprocessTarget() != null) {
      <div class="reprocess-overlay" (click)="reprocessTarget.set(null)"></div>
      <div class="reprocess-dialog" (click)="$event.stopPropagation()">
        <div class="reprocess-dialog-title">
          Re-process: {{ reprocessTarget()!.company_name || reprocessTarget()!.nip }}
        </div>
        <div style="font-size:12px;color:var(--gray-500);margin-bottom:14px">
          {{ t('admin.reprocess.hint') }}
        </div>

        <label style="font-size:12px;font-weight:500;color:var(--gray-700);display:block;margin-bottom:4px">
          {{ t('admin.table.taxId') }} <span style="font-weight:400;color:var(--gray-500)">{{ t('admin.reprocess.taxIdHint') }}</span>
        </label>
        <input class="inp" style="width:100%;box-sizing:border-box;margin-bottom:12px"
          [(ngModel)]="reprocessNipValue"
          placeholder="{{ reprocessTarget()!.nip }}"
          maxlength="12">

        <label style="font-size:12px;font-weight:500;color:var(--gray-700);display:flex;align-items:center;gap:8px;margin-bottom:4px">
          {{ t('admin.reprocess.website') }}
          @if (reprocessTarget()?.website_status === 'ok') {
            <span style="font-size:10px;font-weight:600;color:oklch(from #16a34a max(l, var(--text-min-l)) c h)">✓ {{ t('admin.website.fetched') }}</span>
          } @else if (reprocessTarget()?.website_status === 'blocked') {
            <span style="font-size:10px;font-weight:600;color:oklch(from #d97706 max(l, var(--text-min-l)) c h)" [title]="t('admin.website.blockedShort')"><i class="ei ei-warn"></i> Cloudflare</span>
          } @else if (reprocessTarget()?.website_status === 'failed') {
            <span style="font-size:10px;font-weight:600;color:oklch(from #d97706 max(l, var(--text-min-l)) c h)"><i class="ei ei-warn"></i> {{ t('admin.website.noContent') }}</span>
          } @else if (reprocessTarget()?.website_status === 'not_found') {
            <span style="font-size:10px;font-weight:600;color:var(--gray-400)">✗ {{ t('admin.website.notFoundShortLabel') }}</span>
          } @else if (reprocessTarget()?.website_status === 'unconfirmed') {
            <span style="font-size:10px;font-weight:600;color:oklch(from #d97706 max(l, var(--text-min-l)) c h)"><i class="ei ei-warn"></i> {{ t('admin.website.unconfirmedLabel') }}</span>
          }
        </label>
        <input class="inp" style="width:100%;box-sizing:border-box;margin-bottom:12px"
          [(ngModel)]="reprocessUrlValue"
          placeholder="https://www.firma.pl">

        <label style="font-size:12px;font-weight:500;color:var(--gray-700);display:flex;align-items:center;gap:8px;margin-bottom:4px">
          LinkedIn
          @if (reprocessTarget()?.linkedin_status === 'ok') {
            <span style="font-size:10px;font-weight:600;color:oklch(from #16a34a max(l, var(--text-min-l)) c h)">✓ {{ t('admin.website.fetched') }}</span>
          } @else if (reprocessTarget()?.linkedin_status === 'blocked') {
            <span style="font-size:10px;font-weight:600;color:oklch(from #d97706 max(l, var(--text-min-l)) c h)"><i class="ei ei-warn"></i> {{ t('admin.linkedin.blockedLabel') }}</span>
          } @else if (reprocessTarget()?.linkedin_status === 'not_found') {
            <span style="font-size:10px;font-weight:600;color:var(--gray-400)">✗ {{ t('admin.website.notFoundShortLabel') }}</span>
          }
        </label>
        <input class="inp" style="width:100%;box-sizing:border-box;margin-bottom:10px"
          [(ngModel)]="reprocessLinkedinValue"
          placeholder="https://www.linkedin.com/company/nazwa">

        <label style="display:flex;align-items:center;gap:8px;margin-bottom:16px;cursor:pointer">
          <input type="checkbox" [(ngModel)]="reprocessDoLinkedin"
            style="width:14px;height:14px;accent-color:var(--orange-strong);cursor:pointer">
          <span style="font-size:12px;color:var(--gray-700)">
            {{ t('admin.reprocess.analyzeLinkedin') }}
            <span style="color:var(--gray-500)">{{ t('admin.reprocess.analyzeLinkedinHint') }}</span>
          </span>
        </label>

        <div style="display:flex;gap:8px;justify-content:flex-end">
          <button class="btn btn-g" (click)="reprocessTarget.set(null)">{{ t('admin.bulk.cancel') }}</button>
          <button class="btn btn-p" (click)="confirmReprocess()"><i class="ei ei-refresh"></i> {{ t('admin.reprocess.submit') }}</button>
        </div>
      </div>
    }

    <!-- ── Discovery modal — znajdź konkurencję ──────────────────── -->
    @if (discoveryOpen()) {
      <div class="discovery-overlay"></div>
      <div class="discovery-dialog" (click)="$event.stopPropagation()">

        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:16px">
          <div>
            <div style="font-weight:700;font-size:16px;color:var(--gray-800)"><i class="ei ei-search"></i> {{ t('admin.discovery') }}</div>
            <div style="font-size:12px;color:var(--gray-500);margin-top:2px">
              {{ t('admin.discoveryModal.subtitle') }}
            </div>
          </div>
          <button class="inspect-close" (click)="cancelDiscovery()" [attr.aria-label]="'actions.close' | transloco">✕</button>
        </div>

        <div style="display:grid;grid-template-columns:1fr 160px;gap:8px;margin-bottom:10px">
          <div>
            <label style="font-size:12px;font-weight:600;color:var(--gray-700);display:block;margin-bottom:4px">{{ t('admin.discoveryModal.companyName') }}</label>
            <input class="inp" style="width:100%;box-sizing:border-box"
              [(ngModel)]="discoverySeedName"
              [placeholder]="t('admin.discoveryModal.companyNamePlaceholder')"
              [disabled]="discoveryLoading()"
              [class.fi-err]="isDiscoverySubmitted && !discoverySeedName.trim()"
              (keydown.enter)="startDiscovery()">
            @if (isDiscoverySubmitted && !discoverySeedName.trim()) { <span class="ferr">{{ t('admin.errors.seedName') }}</span> }
          </div>
          <div>
            <label style="font-size:12px;font-weight:600;color:var(--gray-700);display:block;margin-bottom:4px">{{ t('admin.discoveryModal.taxId') }}</label>
            <input class="inp" style="width:100%;box-sizing:border-box"
              [(ngModel)]="discoverySeedNip"
              placeholder="1234567890"
              [disabled]="discoveryLoading()"
              [class.fi-err]="isDiscoverySubmitted && isDiscoveryNipInvalid()"
              (keydown.enter)="startDiscovery()">
            @if (isDiscoverySubmitted && isDiscoveryNipInvalid()) { <span class="ferr">{{ t('admin.errors.nip') }}</span> }
          </div>
        </div>

        @if (discoveryLoading()) {
          <div style="margin-bottom:12px">
            <div style="height:4px;background:var(--gray-100);border-radius:2px;overflow:hidden">
              <div class="discovery-progress-bar"></div>
            </div>
            @if (discoveryResults().length > 0) {
              <div style="font-size:12px;color:var(--gray-500);margin-top:4px">
                <i class="ei ei-hourglass"></i> {{ t('admin.discoveryModal.searching') }}
                <b style="color: var(--orange-text)"> {{ t('admin.discoveryModal.foundCount', { count: discoveryResults().length }) }}</b>
              </div>
            } @else {
              <div style="font-size:12px;color:var(--gray-500);margin-top:4px"><i class="ei ei-hourglass"></i> {{ t('admin.discoveryModal.searching') }}</div>
            }
          </div>
        }


        <div style="display:flex;gap:8px;margin-bottom:16px">
          <button class="btn btn-p"
            [disabled]="discoveryLoading()"
            (click)="startDiscovery()">
            ▶ {{ t('admin.discoveryModal.search') }}
          </button>
          <button class="btn btn-g" (click)="cancelDiscovery()">{{ t('admin.bulk.cancel') }}</button>
          @if (isDiscoverySubmitted) { <wt-form-error-summary [count]="(discoverySeedName.trim() ? 0 : 1) + (isDiscoveryNipInvalid() ? 1 : 0)" /> }
          @if (discoveryResults().length > 0 && !discoveryLoading()) {
            <span style="align-self:center;font-size:12px;color:var(--gray-500)">
              {{ t('admin.detail.industry') }} <b style="color:var(--gray-700)">{{ discoveryIndustry() || '—' }}</b>
            </span>
          }
        </div>

        @if (discoveryResults().length > 0) {
          <div style="border:1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface));border-radius:12px;overflow:hidden;margin-bottom:12px">
            <div style="display:grid;grid-template-columns:32px 1fr 110px 140px 120px 110px;background:var(--gray-50);border-bottom:1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface));padding:6px 10px;font-size:10px;font-weight:700;color:var(--gray-500);text-transform:uppercase;letter-spacing:0.04em">
              <label style="display:flex;align-items:center;cursor:pointer">
                <input type="checkbox"
                  [checked]="discoveryAllSelected()"
                  (change)="toggleDiscoveryAll($any($event.target).checked)"
                  style="accent-color:var(--orange)">
              </label>
              <span>{{ t('admin.table.company') }}</span>
              <span>{{ t('admin.table.taxId') }}</span>
              <span>{{ t('admin.reprocess.website') }}</span>
              <span>PKD</span>
              <span>{{ t('admin.discoveryModal.presence') }}</span>
            </div>

            @for (c of discoveryResults(); track $index) {
              <div style="display:grid;grid-template-columns:32px 1fr 110px 140px 120px 110px;padding:8px 10px;border-bottom:1px solid var(--gray-100);font-size:12px;align-items:center"
                [style.background]="c.selected ? 'var(--orange-pale)' : 'var(--surface)'">

                <label style="display:flex;align-items:center;cursor:pointer">
                  <input type="checkbox"
                    [checked]="c.selected"
                    [disabled]="!c.nip && !c.nip_edit"
                    (change)="toggleDiscoveryItem($index, $any($event.target).checked)"
                    style="accent-color:var(--orange)">
                </label>

                <div>
                  <div style="font-weight:500;color:var(--gray-800);line-height:1.3">{{ c.company_name }}</div>
                  @if (c.regon) {
                    <div style="font-size:10px;color:var(--gray-400)">REGON {{ c.regon }}</div>
                  }
                </div>

                <div>
                  @if (c.nip_verified) {
                    <span style="font-family:monospace;font-size:12px;color:var(--gray-700)">{{ c.nip }}</span>
                    <span style="margin-left:4px;font-size:10px;color:oklch(from #16a34a max(l, var(--text-min-l)) c h)" [title]="t('admin.discoveryModal.verifiedInGus')">✓</span>
                  } @else {
                    <input class="inp" style="width:100px;font-size:12px;padding:2px 4px;height:24px"
                      [(ngModel)]="c.nip_edit"
                      [placeholder]="t('admin.table.taxId')"
                      [title]="t('admin.discoveryModal.enterTaxIdManually')">
                    @if (c.nip) {
                      <div style="font-size:10px;color:oklch(from #f59e0b max(l, var(--text-min-l)) c h);margin-top:1px"><i class="ei ei-warn"></i> {{ t('admin.discoveryModal.unverified') }}</div>
                    }
                    <!-- Wyszukiwanie NIP-u w internecie jest płatne, więc odpala
                         się tylko z tego przycisku — nigdy automatycznie dla
                         całej listy wyników. -->
                    <button class="btn btn-g"
                      style="font-size:10px;padding:1px 4px;height:20px;margin-top:2px"
                      [disabled]="c.resolvingNip"
                      (click)="resolveNip($index)"
                      [title]="t('admin.discoveryModal.resolveTaxIdTooltip')">
                      @if (c.resolvingNip) { <i class="ei ei-hourglass"></i> } @else { <i class="ei ei-search"></i> {{ t('admin.discoveryModal.resolveTaxId') }} }
                    </button>
                  }
                </div>

                <div>
                  @if (c.website_url && !c.website_edit) {
                    <a [href]="c.website_url" target="_blank" rel="noopener"
                      style="color: var(--orange-text);text-decoration:none;font-size:12px;word-break:break-all"
                      (click)="$event.stopPropagation()">
                      {{ c.website_url | slice:0:22 }}…
                    </a>
                  } @else {
                    <input class="inp" style="width:130px;font-size:12px;padding:2px 4px;height:24px"
                      [(ngModel)]="c.website_edit"
                      [placeholder]="c.website_url || 'https://…'"
                      [title]="t('admin.discoveryModal.editWebsite')">
                  }
                </div>

                <div style="font-size:12px;color:var(--gray-700)">
                  @if (c.pkd_main) {
                    <span style="background:color-mix(in srgb, #eff6ff var(--tint-mix), var(--surface));color:oklch(from #1d4ed8 max(l, var(--text-min-l)) c h);border-radius:3px;padding:1px 4px;font-size:10px">{{ c.pkd_main }}</span>
                  } @else {
                    <span style="color:var(--gray-400)">—</span>
                  }
                </div>

                <!-- Obecność WYŁĄCZNIE w zasobach tego tenanta — backend filtruje
                     po tenant_id, front nigdy nie widzi danych innego klienta. -->
                <div style="display:flex;flex-wrap:wrap;gap:4px">
                  @if (c.in_prospects) { <span class="badge-cp">P</span> }
                  @if (c.in_leads)     { <span class="badge-cl">L</span> }
                  @if (c.in_partners)  { <span class="badge-cpa">PA</span> }
                  @if (!c.in_prospects && !c.in_leads && !c.in_partners) {
                    <span style="font-size:10px;color:var(--gray-400)">{{ t('admin.discoveryModal.newCompany') }}</span>
                  }
                </div>
              </div>
            }
          </div>

          <div style="display:flex;align-items:center;gap:10px;padding-top:10px;border-top:1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface))">
            <span style="font-size:12px;color:var(--gray-500)">
              {{ t('admin.discoveryModal.selectedLabel') }} <b style="color:var(--gray-800)">{{ discoverySelectedCount() }}</b>
            </span>
            <span class="tsp"></span>
            @if (discoveryDone()) {
              <div style="font-size:12px;padding:8px 12px;background:color-mix(in srgb, #f0fdf4 var(--tint-mix), var(--surface));border:1px solid #86efac;border-radius:12px;color:oklch(from #166534 max(l, var(--text-min-l)) c h)">
                ✓ {{ t('admin.discoveryModal.addedPrefix') }} <b>{{ discoveryDone()!.added }}</b> {{ t('admin.discoveryModal.addedSuffix') }}
                <b>„{{ discoveryDone()!.source_database }}"</b>
                @if (discoveryDone()!.batchStarted) { {{ t('admin.discoveryModal.andEnrichmentStarted') }} }
              </div>
            } @else {
              @if (isDiscoveryAddSubmitted && discoverySelectedCount() === 0) { <span class="pf-err" role="alert">{{ t('admin.errors.selectCompanies') }}</span> }
              <button class="btn btn-p"
                [disabled]="discoveryAdding()"
                (click)="bulkAddAndEnrich()">
                @if (discoveryAdding()) { <i class="ei ei-hourglass"></i> {{ t('admin.discoveryModal.adding') }} } @else { ▶ {{ t('admin.discoveryModal.addAndEnrich') }} }
              </button>
            }
          </div>
        }

        @if (!discoveryLoading() && discoveryResults().length === 0 && discoverySeedName.trim()) {
          <div style="padding:20px;text-align:center;color:var(--gray-500);font-size:12px">
            {{ t('admin.discoveryModal.emptyHint') }}
          </div>
        }
      </div>
    }
    </ng-container>
  `,
  styles: [`
    :host { display:flex; flex-direction:column; height:100%; overflow:hidden; }
    .page-title { font-family:'Sora',sans-serif; font-size:18px; font-weight:700; color:var(--gray-900); }

    /* ── Discovery modal ── */
    .discovery-overlay {
      position:fixed; inset:0; z-index:2000; background:rgba(0,0,0,0.35); cursor:default;
    }
    @keyframes discovery-scan {
      0%   { left:-40%; width:40% }
      50%  { left:30%;  width:50% }
      100% { left:100%; width:40% }
    }
    .discovery-progress-bar {
      position:relative; height:100%;
      background:linear-gradient(90deg, var(--orange), #86c99a);
      border-radius:2px;
      animation: discovery-scan 1.6s ease-in-out infinite;
    }
    .discovery-dialog {
      position:fixed; z-index:2001;
      top:50%; left:50%; transform:translate(-50%,-50%);
      width:860px; max-width:95vw; max-height:90vh; overflow-y:auto;
      background:var(--surface); border-radius:14px; padding:24px;
      box-shadow:0 7px 29px rgba(0,0,0,0.198);
    }
    /* Obecność w zasobach TEGO tenanta: P = prospekt, L = lead, PA = partner */
    .badge-cp  { background:var(--orange-pale);color: var(--orange-text);border:1px solid #a7d8b6;border-radius:3px;padding:1px 4px;font-size:10px;font-weight:700 }
    .badge-cl  { background:color-mix(in srgb, #dbeafe var(--tint-mix), var(--surface));color:oklch(from #1d4ed8 max(l, var(--text-min-l)) c h);border:1px solid #93c5fd;border-radius:3px;padding:1px 4px;font-size:10px;font-weight:700 }
    .badge-cpa { background:color-mix(in srgb, #ede9fe var(--tint-mix), var(--surface));color:oklch(from #5b21b6 max(l, var(--text-min-l)) c h);border:1px solid color-mix(in srgb, #c4b5fd var(--tint-mix), var(--surface));border-radius:3px;padding:1px 4px;font-size:10px;font-weight:700 }

    .reprocess-overlay {
      position:fixed; inset:0; z-index:2000; background:rgba(0,0,0,0.35);
    }
    .reprocess-dialog {
      position:fixed; z-index:2001;
      top:50%; left:50%; transform:translate(-50%,-50%);
      background:var(--surface); border-radius:14px; padding:24px;
      width:400px; max-width:calc(100vw - 32px);
      box-shadow:0 7px 29px rgba(0,0,0,0.198);
    }
    .reprocess-dialog-title {
      font-weight:600; font-size:14px; color:var(--gray-800);
      margin-bottom:6px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;
    }

    #topbar {
      height:60px; background:var(--surface); border-bottom:1px solid var(--gray-200);
      display:flex; align-items:center; gap:12px; padding:0 24px; flex-shrink:0;
    }

    #content {
      flex:1; overflow-y:auto; overflow-x:auto;
      padding:20px 24px 32px; display:flex; flex-direction:column; gap:0;
    }

    .fld { display:flex; flex-direction:column; gap:4px; }
    .fld label { font-size:12px; font-weight:500; color:var(--gray-500); }
    .inp { box-sizing:border-box; height:36px; border:1px solid var(--gray-200); border-radius:10px;
           padding:0 14px; font-size:14px; background:var(--surface); box-shadow:0 1px 2px rgba(0,0,0,.05); }
    .inp:focus { outline:none; border-color:var(--orange); box-shadow:var(--ring-field); }
    .filter-card { margin-bottom:16px; padding:12px 18px; border-radius:14px; }
    .inp-sm { height:28px; font-size:12px; padding:0 8px; border-radius:8px; }

    .icon-btn {
      border:none; background:transparent; cursor:pointer; padding:0 2px;
      font-size:12px; line-height:1; color:var(--gray-500); opacity:.7;
    }
    .icon-btn:hover { opacity:1; }
    .icon-btn-danger { color:oklch(from #dc2626 max(l, var(--text-min-l)) c h); }
    .dm-badge {
      background:var(--orange-pale); color: var(--orange-text); font-size:10px; font-weight:700;
      padding:1px 6px; border-radius:4px;
    }

    /* Pasek akcji masowych */
    .bulk-bar {
      display: flex; align-items: center; gap: 8px;
      padding: 8px 16px; margin-bottom: 12px; flex-wrap: wrap;
      background: color-mix(in srgb, #eff6ff var(--tint-mix), var(--surface)); border: 1px solid color-mix(in srgb, #bfdbfe var(--tint-mix), var(--surface)); border-radius: 14px;
      font-size: 14px;
    }
    .bulk-count { font-weight: 600; color: oklch(from #1d4ed8 max(l, var(--text-min-l)) c h); margin-right: 4px; white-space: nowrap; }

    /* overflow: clip rounds the corners without creating a scroll box, so the
       sticky table header keeps sticking to the page scroll. */
    .tbl-card { background:var(--surface); border-radius:var(--radius); box-shadow:var(--shadow-sm); overflow:clip; }
    /* narrower than the table: it scrolls sideways in its card instead of being cut off */
    @media (max-width: 1279px) { .tbl-card { overflow-x:auto; } }
    /* wider screens too, whenever the columns do not fit (open sidebar): the last
       columns (actions, ⋮ menu) used to be cut off with no way to reach them */
    .tbl-card.tbl-card-scroll { overflow-x:auto; }
    .tbl { width:100%; border-collapse:collapse; font-size:12px; }
    /* top:-20px cancels the 20px top padding of #content (the scroll box): with top:0
       the header stuck below that padding and rows showed through the gap above it. */
    .tbl th {
      background:var(--gray-50); text-align:left; padding:8px 10px 14px;
      border-bottom:1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface)); font-size:12px;
      font-weight:600; color:var(--gray-500); white-space:nowrap; position:sticky; top:-20px; z-index:1;
      vertical-align:bottom;
    }
    .tbl td { padding:8px 10px; border-bottom:1px solid var(--gray-100); vertical-align:top; }
    .tbl tr:hover td { background:var(--gray-50); }
    .tbl tr.expanded td { background:color-mix(in srgb, #f0f9ff var(--tint-mix), var(--surface)); }
    .tbl tr.row-selected td { background:color-mix(in srgb, #eff6ff var(--tint-mix), var(--surface)) !important; }
    .tbl tr.row-selected:hover td { background:color-mix(in srgb, #dbeafe var(--tint-mix), var(--surface)) !important; }
    .tbl tr.detail-row td { background:var(--gray-50) !important; }
    .tbl tr.detail-row:hover td { background:var(--gray-50) !important; }

    /* Kolumna checkbox */
    .cb-th { width: 36px; min-width: 36px; max-width: 36px; text-align: center; padding: 8px 4px 14px !important; vertical-align: bottom; }
    .cb-td { width: 36px; padding: 8px 4px !important; text-align: center; vertical-align: middle; }
    .cb-th input, .cb-td input { cursor: pointer; accent-color: var(--orange); }

    /* Nagłówki sygnałów — tekst pionowy */
    .sig-th {
      width: 28px; min-width: 28px; max-width: 28px;
      height: 80px;
      padding: 4px 0 4px 0 !important;
      vertical-align: bottom;
      text-align: center;
      white-space: nowrap;
      overflow: visible;
      position: relative;
    }
    .sig-th > span {
      writing-mode: vertical-rl;
      transform: rotate(180deg);
      display: inline-block;
      font-size: 12px;
      font-weight: 600;
      color: var(--gray-500);
      cursor: default;
      letter-spacing: 0.3px;
    }

    /* Tooltip "?" dla sygnałów */
    .sig-info-wrap {
      position: relative;
      display: flex;
      justify-content: center;
      margin-top: 4px;
    }
    .sig-info {
      width: 15px; height: 15px;
      border-radius: 50%;
      border: 1px solid var(--gray-300);
      background: var(--gray-50);
      color: var(--gray-400);
      font-size: 10px; font-weight: 700;
      cursor: help;
      display: flex; align-items: center; justify-content: center;
      padding: 0; line-height: 1;
    }
    .sig-info:hover { background: color-mix(in srgb, #f0f9ff var(--tint-mix), var(--surface)); border-color: var(--orange); color: var(--orange-text); }
    .sig-info-tip {
      display: none;
      position: absolute;
      top: calc(100% + 6px);
      left: 50%;
      transform: translateX(-50%);
      background: #1f2937;
      color: #f9fafb;
      padding: 10px 12px;
      border-radius: 8px;
      font-size: 12px;
      min-width: 220px;
      max-width: 280px;
      z-index: 9999;
      line-height: 1.5;
      white-space: normal;
      writing-mode: horizontal-tb;
      text-align: left;
      font-weight: normal;
      box-shadow: 0 4px 16px rgba(0,0,0,0.25);
      pointer-events: none;
    }
    .sig-info-tip-title {
      font-weight: 700;
      margin-bottom: 4px;
      color: #fff;
      font-size: 14px;
    }
    .sig-info-wrap:hover .sig-info-tip { display: block; }

    /* Komórki matrycy */
    .sig-cell {
      text-align: center;
      padding: 6px 2px !important;
      width: 32px;
    }
    .sig-dot {
      display: inline-block;
      width: 16px;
      height: 16px;
      border-radius: 4px;
      background: color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface));
      border: 1px solid var(--gray-300);
    }
    .sig-yes {
      background: color-mix(in srgb, #bbf7d0 var(--tint-mix), var(--surface)) !important;
      border-color: #4ade80 !important;
    }
    .sig-no {
      background: color-mix(in srgb, #fee2e2 var(--tint-mix), var(--surface)) !important;
      border-color: #fca5a5 !important;
    }

    .detail-label {
      font-size:12px; font-weight:600; color:var(--gray-500);
      text-transform:uppercase; letter-spacing:.5px; margin-bottom:4px;
    }

    .tag { display:inline-block; padding:2px 6px; border-radius:4px;
           font-size:12px; background:color-mix(in srgb, #fff7ed var(--tint-mix), var(--surface)); color:oklch(from #c2410c max(l, var(--text-min-l)) c h); }
    .tag-sm { font-size:10px; }

    /* Zasięg geograficzny */
    .scope-badge {
      display: inline-flex; align-items: center; justify-content: center;
      width: 24px; height: 24px; border-radius: 4px;
      font-size: 14px; cursor: default;
      border: 1px solid transparent;
    }
    .scope-local    { background: var(--gray-100); border-color: color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface)); }
    .scope-national { background: color-mix(in srgb, #eff6ff var(--tint-mix), var(--surface)); border-color: color-mix(in srgb, #bfdbfe var(--tint-mix), var(--surface)); }
    .scope-eu       { background: color-mix(in srgb, #ede9fe var(--tint-mix), var(--surface)); border-color: color-mix(in srgb, #c4b5fd var(--tint-mix), var(--surface)); }
    .scope-global   { background: color-mix(in srgb, #f0fdf4 var(--tint-mix), var(--surface)); border-color: #86efac; }

    /* Spinner na poziomie wiersza — zastępuje badge statusu podczas przetwarzania */
    @keyframes row-spin { to { transform: rotate(360deg); } }
    .row-spin {
      display: inline-block;
      width: 16px; height: 16px;
      border: 2px solid color-mix(in srgb, #fbd0b6 var(--tint-mix), var(--surface));
      border-top-color: var(--orange);
      border-radius: 50%;
      animation: row-spin 0.75s linear infinite;
      vertical-align: middle;
    }

    .badge { display:inline-block; padding:2px 8px; border-radius:10px; font-size:12px; font-weight:500; }
    .badge-pending   { background:color-mix(in srgb, #fef3c7 var(--tint-mix), var(--surface)); color:oklch(from #92400e max(l, var(--text-min-l)) c h); border:var(--pill-border); }
    .badge-done      { background:color-mix(in srgb, #d1fae5 var(--tint-mix), var(--surface)); color:oklch(from #065f46 max(l, var(--text-min-l)) c h); border:var(--pill-border); }
    .badge-error     { background:color-mix(in srgb, #fee2e2 var(--tint-mix), var(--surface)); color:oklch(from #991b1b max(l, var(--text-min-l)) c h); border:var(--pill-border); }
    .badge-no_website { background:var(--gray-100); color:var(--gray-500); }
    .badge-no_krs    { background:var(--gray-100); color:var(--gray-500); }
    .badge-hold      { background:color-mix(in srgb, #e0e7ff var(--tint-mix), var(--surface)); color:oklch(from #3730a3 max(l, var(--text-min-l)) c h); border:var(--pill-border); }
    .badge-archived  { background:var(--gray-100); color:var(--gray-500); border:var(--pill-border); }
    .badge-lead      { background:color-mix(in srgb, #dbeafe var(--tint-mix), var(--surface)); color:oklch(from #1e40af max(l, var(--text-min-l)) c h); border:var(--pill-border); }
    .badge-db        { background:color-mix(in srgb, #fef0e9 var(--tint-mix), var(--surface)); color:oklch(from #c2410c max(l, var(--text-min-l)) c h); font-size:10px; padding:1px 6px; border-radius:8px; border:var(--pill-border); }

    .btn-menu {
      width:28px; height:28px; border:1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface)); border-radius:10px;
      background:none; cursor:pointer; font-size:16px; line-height:1;
      display:flex; align-items:center; justify-content:center;
      color:var(--gray-500); transition:background .12s, border-color .12s;
    }
    .btn-menu:hover:not(:disabled) { background:var(--gray-100); border-color:var(--gray-300); color:var(--ink-strong); }
    .btn-menu-active { background:var(--gray-100); border-color:var(--orange); color: var(--orange-text) !important; }
    .btn-menu:disabled { opacity:.4; cursor:default; }

    /* Dropdown — position:fixed, poza flow tabeli */
    .row-menu {
      position:fixed; z-index:9999;
      background:var(--surface); border:1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface)); border-radius:14px;
      box-shadow:0 4px 16px rgba(0,0,0,.12); padding:8px;
      min-width:180px;
    }
    .mi {
      display:block; width:100%; text-align:left; padding:8px 12px;
      border:none; background:none; cursor:pointer; font-size:14px; font-family:inherit;
      border-radius:10px; color:var(--gray-700); white-space:nowrap;
    }
    .mi:hover { background:var(--gray-100); }
    .mi-danger { color:oklch(from #991b1b max(l, var(--text-min-l)) c h); }
    .mi-danger:hover { background:color-mix(in srgb, #fee2e2 var(--tint-mix), var(--surface)); }
    .mi-sep { height:1px; background:var(--gray-100); margin:4px 0; }

    code { font-family:monospace; background:var(--gray-100); padding:1px 4px;
           border-radius:3px; font-size:12px; }

    /* Log enrichmentu */
    .enrich-log {
      margin-top: 16px;
      padding-top: 14px;
      border-top: 1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface));
    }
    .log-steps { display: flex; flex-direction: column; gap: 6px; }
    .log-step {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      font-size: 12px;
      line-height: 1.5;
    }
    .log-step-claude { align-items: flex-start; }
    .log-badge {
      flex-shrink: 0;
      width: 36px; height: 20px;
      border-radius: 4px;
      font-size: 10px; font-weight: 700;
      display: flex; align-items: center; justify-content: center;
      background: var(--gray-100); color: var(--gray-500);
    }
    .log-badge-ok  { background: color-mix(in srgb, #d1fae5 var(--tint-mix), var(--surface)); color: oklch(from #065f46 max(l, var(--text-min-l)) c h); border:var(--pill-border); }
    .log-badge-err { background: color-mix(in srgb, #fee2e2 var(--tint-mix), var(--surface)); color: oklch(from #991b1b max(l, var(--text-min-l)) c h); border:var(--pill-border); }
    .log-step-body { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 4px; flex: 1; }
    .log-ok   { color: oklch(from #065f46 max(l, var(--text-min-l)) c h); font-weight: 500; }
    .log-err  { color: oklch(from #991b1b max(l, var(--text-min-l)) c h); font-weight: 500; }
    .log-detail { color: var(--gray-700); }
    .log-muted  { color: var(--gray-400); font-style: italic; }
    .log-expand-btn {
      background: none; border: none; padding: 0 0 0 4px; margin: 0;
      color: var(--gray-500); font-size: 12px; font-style: italic; cursor: pointer;
      &:hover { color: var(--orange-text); text-decoration: underline; }
    }

    /* Sekcja sygnałów w logu Claude */
    .log-signals {
      width: 100%; margin-top: 8px;
      display: flex; flex-direction: column; gap: 4px;
    }
    .log-signal-row {
      display: flex; align-items: baseline; gap: 8px;
      padding: 4px 8px;
      background: var(--surface); border: 1px solid var(--gray-100); border-radius: 5px;
    }
    .log-sig-dot {
      width: 10px; height: 10px; flex-shrink: 0;
      border-radius: 3px;
      background: color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface)); border: 1px solid var(--gray-300);
      margin-top: 4px;
    }
    .log-signal-key {
      flex-shrink: 0;
      width: 68px;
      font-weight: 600; font-size: 12px; color: var(--gray-700);
    }
    .log-signal-reason { font-size: 12px; color: var(--gray-500); line-height: 1.4; }
    .log-branches {
      margin-top: 6px;
      font-size: 12px;
      display: flex; flex-wrap: wrap; gap: 4px;
      align-items: baseline;
      padding: 4px 8px;
      background: var(--gray-50); border: 1px solid color-mix(in srgb, #bae6fd var(--tint-mix), var(--surface)); border-radius: 5px;
    }

    /* ── Inspect modal ─────────────────────────────── */
    .inspect-overlay {
      position: fixed; inset: 0; z-index: 3000;
      background: rgba(0,0,0,0.5);
    }
    .inspect-modal {
      position: fixed; z-index: 3001;
      top: 4vh; left: 50%; transform: translateX(-50%);
      width: min(920px, calc(100vw - 32px));
      max-height: 92vh;
      background: var(--surface); border-radius: 14px;
      box-shadow: var(--shadow-lg);
      display: flex; flex-direction: column;
      overflow: hidden;
    }
    .inspect-header {
      display: flex; align-items: flex-start; justify-content: space-between;
      padding: 16px 20px 12px;
      border-bottom: 1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface));
      flex-shrink: 0;
    }
    .inspect-title {
      display: flex; flex-direction: column; gap: 2px;
    }
    .inspect-company {
      font-size: 16px; font-weight: 700; color: var(--orange-text);
    }
    .inspect-close {
      flex-shrink: 0; margin-top: 2px;
      width: 28px; height: 28px;
      border: 1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface)); border-radius: 10px;
      background: none; cursor: pointer; font-size: 14px;
      display: inline-flex; align-items: center; justify-content: center;
      color: var(--gray-500); line-height: 1;
    }
    .inspect-close:hover { background: var(--gray-100); color: var(--ink-strong); }
    .inspect-body {
      display: grid; grid-template-columns: 250px 1fr;
      overflow: hidden; flex: 1 1 auto; min-height: 0;
    }
    .inspect-col-left {
      padding: 14px;
      border-right: 1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface));
      overflow-y: auto;
      display: flex; flex-direction: column; gap: 10px;
    }
    .inspect-col-right {
      padding: 14px;
      overflow-y: auto;
    }
    .inspect-section-title {
      font-size: 10px; font-weight: 700; color: var(--gray-400);
      text-transform: uppercase; letter-spacing: 0.6px;
      margin-bottom: 8px;
    }
    .inspect-card {
      border: 1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface)); border-radius: 12px;
      padding: 8px 12px; background: var(--gray-50);
    }
    .inspect-card-header {
      display: flex; align-items: center; gap: 8px;
      margin-bottom: 8px;
    }
    .inspect-badge {
      padding: 1px 6px; border-radius: 3px; font-size: 10px; font-weight: 700;
      background: var(--gray-100); color: var(--gray-500); flex-shrink: 0;
    }
    .inspect-badge-ok  { background: color-mix(in srgb, #d1fae5 var(--tint-mix), var(--surface)); color: oklch(from #065f46 max(l, var(--text-min-l)) c h); border:var(--pill-border); }
    .inspect-badge-err { background: color-mix(in srgb, #fee2e2 var(--tint-mix), var(--surface)); color: oklch(from #991b1b max(l, var(--text-min-l)) c h); border:var(--pill-border); }
    .inspect-kv { display: flex; flex-direction: column; gap: 4px; }
    .inspect-row { display: flex; gap: 6px; font-size: 12px; line-height: 1.4; }
    .ik { color: var(--gray-500); flex-shrink: 0; min-width: 84px; }
    .iv { color: var(--gray-800); flex: 1; word-break: break-all; }
    .inspect-highlight { color: var(--orange-text); font-weight: 600; }
    .inspect-muted { color: var(--gray-400); font-style: italic; }
    .inspect-link { color: var(--orange-text); text-decoration: none; word-break: break-all; }
    .inspect-link:hover { text-decoration: underline; }

    .inspect-signals { display: flex; flex-direction: column; gap: 4px; }
    .inspect-signal-row {
      display: flex; align-items: flex-start; gap: 10px;
      padding: 8px 12px; border-radius: 10px;
      border: 1px solid var(--gray-100); background: var(--gray-50);
    }
    .inspect-signal-true  { background: var(--gray-50); border-color: color-mix(in srgb, #bbf7d0 var(--tint-mix), var(--surface)); }
    .inspect-signal-false { background: var(--gray-50); border-color: color-mix(in srgb, #fecaca var(--tint-mix), var(--surface)); }
    .inspect-sig-dot { margin-top: 4px; flex-shrink: 0; }
    .inspect-signal-body { flex: 1; min-width: 0; }
    .inspect-signal-name  { font-size: 12px; font-weight: 600; color: var(--gray-700); }
    .inspect-signal-reason { font-size: 12px; color: var(--gray-500); margin-top: 2px; line-height: 1.4; }
    .inspect-signal-val {
      flex-shrink: 0; font-size: 10px; font-family: monospace;
      padding: 1px 4px; border-radius: 4px;
      background: var(--gray-100); color: var(--gray-700); align-self: flex-start;
      border: none;
    }

    .inspect-score-breakdown {
      border: 1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface)); border-radius: 12px; overflow: hidden;
    }
    .sb-row {
      display: flex; justify-content: space-between; align-items: center;
      padding: 6px 12px; font-size: 12px; color: var(--gray-700);
      border-bottom: 1px solid var(--gray-100);
    }
    .sb-row:last-child { border-bottom: none; }
    .sb-total {
      background: color-mix(in srgb, #fef0e9 var(--tint-mix), var(--surface)); font-weight: 700; font-size: 14px;
      border-top: 2px solid color-mix(in srgb, #fbd0b6 var(--tint-mix), var(--surface)) !important;
    }
    .sb-value { font-weight: 600; }
    .sb-plus { color: oklch(from #16a34a max(l, var(--text-min-l)) c h); }
    .sb-minus { color: oklch(from #dc2626 max(l, var(--text-min-l)) c h); }

    .inspect-footer {
      border-top: 1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface));
      padding: 14px 20px;
      overflow-y: auto;
      flex-shrink: 0;
      max-height: 220px;
      background: var(--gray-50);
    }
    .inspect-contact-card {
      border: 1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface)); border-radius: 10px;
      padding: 8px 12px; background: var(--surface);
      min-width: 160px; max-width: 240px;
    }
    .inspect-tabs {
      display: flex; gap: 2px;
      background: var(--gray-100); padding: 4px; border-radius: 12px;
    }
    .inspect-tab {
      padding: 4px 14px; border-radius: 9px; border: none; font-family: inherit;
      background: none; cursor: pointer; font-size: 12px;
      font-weight: 500; color: var(--gray-500); transition: all .12s;
    }
    .inspect-tab:hover { background: color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface)); color: var(--gray-700); }
    .inspect-tab-active { background: var(--surface) !important; color: var(--gray-800) !important; box-shadow: 0 1px 3px rgba(0,0,0,.1); }
    .inspect-prompt-view {
      flex: 1 1 auto; min-height: 0; overflow: hidden;
      display: flex; flex-direction: column;
    }
    .inspect-prompt-pre {
      flex: 1 1 auto; overflow: auto;
      margin: 0; padding: 16px 20px;
      font-family: 'Consolas', 'Fira Mono', monospace; font-size: 12px;
      line-height: 1.6; color: var(--gray-800);
      white-space: pre-wrap; word-break: break-word;
      background: var(--gray-50);
      border-top: 1px solid color-mix(in srgb, #e5e7eb var(--tint-mix), var(--surface));
    }
  `],
})
export class AdminProspectsComponent implements OnInit, AfterViewInit, OnDestroy {
  // Tabela szersza niż jej karta (np. przy rozwiniętym menu): karta przewija się w bok,
  // zamiast ucinać ostatnie kolumny (Akcje, ⋮). Gdy tabela się mieści, zostaje overflow:clip,
  // dzięki któremu nagłówek tabeli przykleja się do przewijanej strony.
  private readonly tblCard = viewChild<ElementRef<HTMLElement>>('tblCard');
  readonly tableTooWide = signal(false);
  private tableResizeObserver?: ResizeObserver;

  ngAfterViewInit() {
    const card = this.tblCard()?.nativeElement;
    const table = card?.querySelector('table');
    if (!card || !table) return;
    this.tableResizeObserver = new ResizeObserver(() =>
      this.tableTooWide.set(table.offsetWidth > card.clientWidth + 1));
    this.tableResizeObserver.observe(card);
    this.tableResizeObserver.observe(table);
  }

  private http        = inject(HttpClient);
  private readonly confirmDialog = inject(ConfirmService);
  private router      = inject(Router);
  private route       = inject(ActivatedRoute);
  private appSettings = inject(AppSettingsService);
  navBack             = inject(NavBackService);
  private toast       = inject(ToastService);
  private transloco   = inject(TranslocoService);
  // Strumień SSE idzie przez fetch(), a nie HttpClient, więc interceptor JWT go
  // nie obsłuży — token dokładamy ręcznie z AuthService (sessionStorage, SSR-safe).
  private auth        = inject(AuthService);

  // ── "Znajdź konkurencję" ───────────────────────────────────────
  discoveryOpen      = signal(false);
  discoverySeedName  = '';
  discoverySeedNip   = '';
  discoveryResults   = signal<DiscoveredCompany[]>([]);
  discoveryLoading   = signal(false);
  discoveryAdding    = signal(false);
  discoveryIndustry  = signal<string | null>(null);
  discoveryDone      = signal<{ source_database: string; added: number; skipped: number; batchStarted: boolean } | null>(null);
  private discoveryAbort: AbortController | null = null;

  discoverySelectedCount = computed(() =>
    this.discoveryResults().filter(c => c.selected).length
  );

  discoveryAllSelected = computed(() => {
    const r = this.discoveryResults().filter(c => c.nip || c.nip_edit);
    return r.length > 0 && r.every(c => c.selected);
  });

  minLeadScore = computed(() => Number(this.appSettings.settings()['prospect_lead_min_score'] ?? 45));

  // Dynamiczna lista sygnałów ICP tego tenanta (PUBLISHED), patrz loadSignalDefs().
  signalDefs = signal<SignalDef[]>([]);

  rows       = signal<Prospect[]>([]);
  total      = signal(0);
  grandTotal = signal(0);
  page     = signal(1);
  loading  = signal(false);
  expanded = signal<number | null>(null);

  importing    = signal(false);
  importFile   = signal<File | null>(null);
  importResult = signal<{
    added?: number; skipped?: number; errors?: number; total?: number;
    skipped_in_crm?: number;
    in_crm?: { row: number; nip: string; existsAs: 'lead' | 'partner'; existingId: string; existingName: string }[];
    detected_columns?: string[]; error_details?: string[];
    detected_encoding?: string;
    fatal_error?: string;
  } | null>(null);

  enriching      = signal(false);
  isStoppingBatch = signal(false);
  batch          = signal<BatchProgress>({ running: false, total: 0, done: 0, errors: 0 });
  processingIds  = signal<Set<number>>(new Set());
  expandedGusIds = signal<Set<number>>(new Set());

  toggleGusExpand(id: number, event: MouseEvent) {
    event.stopPropagation();
    this.expandedGusIds.update(s => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  }

  private pollTimer: any;

  toLeadLoading   = signal<number | null>(null);
  statusActioning = signal<number | null>(null);

  // Modal: potwierdzenie NIP + przypisanie handlowca przed utworzeniem leada
  toLeadDialog          = signal<Prospect | null>(null);
  toLeadDuplicateError  = signal<{ src: string; id: string; company: string } | null>(null);
  salesUsers            = signal<{ id: string; display_name: string }[]>([]);
  toLeadAssignedTo      = signal<string>('');
  toLeadNipValue   = '';
  toLeadTagValue   = '';
  get toLeadNipDigits(): string { return this.toLeadNipValue.replace(/\D/g, ''); }

  // Zaznaczanie i akcje masowe
  selectedIds  = signal<Set<number>>(new Set());
  bulkActioning = signal(false);

  // Re-process dialog — edycja pól przed przetworzeniem
  reprocessTarget       = signal<Prospect | null>(null);
  reprocessUrlValue     = '';
  // Wartość URL-a z chwili otwarcia dialogu — do wykrycia, czy admin
  // FAKTYCZNIE zmienił pole, zanim wyślemy website_url do backendu (poprawka
  // 18.09: pole jest z góry wypełnione bieżącym adresem, więc samo
  // otwarcie+zatwierdzenie dialogu bez edycji nie może już ustawiać
  // website_source='manual_correction' i trwale wyłączać identity-check).
  reprocessUrlOriginal  = '';
  reprocessNipValue     = '';
  reprocessLinkedinValue = '';
  reprocessDoLinkedin   = false;

  // Inspect modal — wizualizacja logiki enrichmentu
  inspectTarget = signal<Prospect | null>(null);
  inspectScoreBreakdown = computed(() => {
    const p = this.inspectTarget();
    return p ? this.calcScoreBreakdown(p) : null;
  });
  inspectView   = signal<'analysis' | 'prompt' | 'scoring'>('analysis');
  inspectPrompt = signal<string | null>(null);
  inspectPromptLoading = signal(false);
  // Zasady naliczania punktów — per-tenant, nie per-prospekt (wagi/bramki są
  // stałe w kodzie, jedyna część zależna od tenanta to blacklista ICP), więc
  // celowo NIE resetowane w openInspect() — pobrane raz, używane dla każdego
  // kolejnego prospektu w tej samej sesji.
  inspectScoringRules        = signal<Record<string, unknown> | null>(null);
  inspectScoringRulesLoading = signal(false);

  allSelected  = computed(() => {
    const ids = this.selectedIds();
    const visible = this.rows();
    return visible.length > 0 && visible.every(r => ids.has(r.id));
  });
  someSelected  = computed(() => this.selectedIds().size > 0);
  indeterminate = computed(() => this.someSelected() && !this.allSelected());

  // Dropdown menu
  openMenu = signal<number | null>(null);
  menuPos  = signal<{ top: number; right: number } | null>(null);

  activeMenuProspect = computed(() => {
    const id = this.openMenu();
    if (id == null) return null;
    return this.rows().find(r => r.id === id) ?? null;
  });

  @HostListener('document:click')
  closeMenu() {
    this.openMenu.set(null);
    this.menuPos.set(null);
  }

  openMenuFor(event: MouseEvent, id: number) {
    event.stopPropagation();
    if (this.openMenu() === id) { this.closeMenu(); return; }
    const rect  = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const right = window.innerWidth - rect.right;

    // Domyślnie otwórz menu pod przyciskiem — ale jeśli przy tej wysokości
    // wystawałoby poza dolną krawędź okna (np. ostatnie wiersze tabeli, mały
    // ekran, pasek zadań Windows zabierający kawałek viewportu), otwórz je
    // NAD przyciskiem zamiast pod nim. Menu jest position:fixed, więc nie da
    // się do niego doprzewijać, gdyby wystawało — bez tego było nieosiągalne.
    // 190px to bezpieczny górny szacunek wysokości (max 5 pozycji + separator,
    // patrz .row-menu/.mi w CSS) — nie mierzymy realnego DOM-u, żeby uniknąć
    // "mrugnięcia" menu przy zmianie pozycji.
    const MENU_HEIGHT_ESTIMATE = 190;
    const VIEWPORT_MARGIN      = 8;
    const opensBelowViewport   = rect.bottom + MENU_HEIGHT_ESTIMATE + VIEWPORT_MARGIN > window.innerHeight;
    const top = opensBelowViewport
      ? Math.max(VIEWPORT_MARGIN, rect.top - 4 - MENU_HEIGHT_ESTIMATE)
      : rect.bottom + 4;

    this.menuPos.set({ top, right });
    this.openMenu.set(id);
  }

  filters = {
    search: '', status: '', score_min: '', score_max: '',
    imported_from: '', imported_to: '', enriched_from: '', enriched_to: '',
  };
  showArchived = signal(false);

  sort = signal('imported_at');
  dir  = signal<'asc' | 'desc'>('desc');

  private filterTimer: any;

  // Klucz nazwany po tożsamości komponentu, nie po etykiecie UI — etykiety
  // ("Prospekty") potrafią się zmienić między wdrożeniami, klucz nie powinien.
  private static readonly FILTERS_KEY_PREFIX = 'admin-prospects.filters';

  // ...i zawężony do tenanta. app.crmtree.pl (oraz localhost w dev) to
  // uniwersalny login dla WSZYSTKICH tenantów, a localStorage jest wspólny dla
  // originu — bez tenanta w kluczu filtry wpisane u jednego klienta wracałyby
  // na liście drugiego. Mechanizm pochodzi z worktrips-doc, gdzie problem nie
  // istnieje, bo aplikacja jest jednotenantowa.
  private filtersKey(): string {
    return `${AdminProspectsComponent.FILTERS_KEY_PREFIX}.${this.auth.user()?.tenant_id ?? 'unknown'}`;
  }

  // Merge PER POLE: wartość z URL wygrywa tylko dla pól, które w URL faktycznie
  // są. Reguła "URL ma cokolwiek → pomiń localStorage" gubiłaby cały zapisany
  // stan przy wejściu z linku niosącego choćby jeden parametr (np. z dashboardu),
  // a potem nadpisywałaby zapis tym zredukowanym stanem.
  private restoreFilters(qp: { get(key: string): string | null }): void {
    let stored: Record<string, unknown> = {};
    try {
      stored = JSON.parse(localStorage.getItem(this.filtersKey()) ?? '{}') ?? {};
    } catch { stored = {}; }

    for (const key of Object.keys(this.filters) as (keyof typeof this.filters)[]) {
      const fromUrl = qp.get(key);
      const fromStore = stored[key];
      this.filters[key] = fromUrl ?? (typeof fromStore === 'string' ? fromStore : '');
    }

    const archivedFromUrl = qp.get('show_archived');
    this.showArchived.set(archivedFromUrl !== null
      ? archivedFromUrl === 'true'
      : stored['show_archived'] === true);
  }

  private persistFilters(): void {
    try {
      localStorage.setItem(
        this.filtersKey(),
        JSON.stringify({ ...this.filters, show_archived: this.showArchived() }),
      );
    } catch { /* tryb prywatny / brak quoty — filtry po prostu się nie zapamiętają */ }
  }

  ngOnInit() {
    const qp = this.route.snapshot.queryParamMap;
    this.restoreFilters(qp);
    const pg = parseInt(qp.get('page') ?? '', 10);
    if (!isNaN(pg) && pg > 0) this.page.set(pg);
    const validSorts = ['imported_at', 'enriched_at', 'icp_score', 'company_name'];
    const sortParam = qp.get('sort');
    if (sortParam && validSorts.includes(sortParam)) this.sort.set(sortParam);
    const dirParam = qp.get('dir');
    if (dirParam === 'asc' || dirParam === 'desc') this.dir.set(dirParam);
    this.load();
    this.loadSignalDefs();
    this.pollBatch();
  }

  // Pobiera aktualną, PUBLISHED listę aktywnych sygnałów ICP tego tenanta —
  // ten sam endpoint co zakładka "Zasady naliczania punktów" w Inspekcji
  // (GET /scoring-rules), ale wołany raz przy starcie ekranu, nie leniwie per
  // prospekt. Kolejność = kolejność zwrócona przez backend (sort_order configu).
  loadSignalDefs(): void {
    // Zakres `prospects` w polskim jest tu potrzebny obok języka aktywnego:
    // polskie wartości signals.*.label służą za odcisk palca nazwy domyślnej
    // (patrz localizeSignal). Dla polskiego interfejsu to ten sam, już wczytany
    // plik, więc nic nie dociąga.
    forkJoin({
      rules: this.http.get<{ signals: { definitions: { id: string; label: string; short_description?: string | null }[] } }>(
        `${API}/scoring-rules`,
      ),
      pl: this.transloco.load('prospects/pl').pipe(catchError(() => of(null))),
    }).subscribe({
      next: ({ rules }) => {
        // Tooltip = short_description (krótki, biznesowy opis "co oznacza TRUE"),
        // NIGDY ai_definition (pełna, wieloparagrafowa instrukcja dla AI — za
        // długa i nieczytelna jako tooltip). Brak short_description = brak opisu,
        // tooltip pokazuje wtedy samą nazwę sygnału.
        const defs = (rules.signals?.definitions ?? []).map(d => ({
          key: d.id,
          label: this.localizeSignal(d.id, 'label', d.label),
          desc: this.localizeSignal(d.id, 'desc', d.short_description ?? ''),
        }));
        this.signalDefs.set(defs);
      },
      error: () => { /* kolumny sygnałów zostają puste — reszta ekranu i tak działa */ },
    });
  }

  /**
   * Nazwy i opisy sygnałów ICP są wierszami w `tenant_icp_signals`, czyli danymi
   * tenanta — admin tenanta może je zmienić, a także dodać własny sygnał. Dlatego
   * tłumaczymy WYŁĄCZNIE wtedy, gdy wartość z backendu jest dokładnie taka, jak
   * polska wartość domyślna: to znaczy, że nikt jej nie ruszył. Nazwa zmieniona
   * przez tenanta zostaje nietknięta — inaczej tłumaczenie nadpisywałoby jego
   * świadomą decyzję.
   */
  private localizeSignal(key: string, field: 'label' | 'desc', value: string): string {
    if (!value) return value;
    const path = `prospects.signals.${key}.${field}`;
    const polishDefault = this.transloco.translate(path, {}, 'pl');
    if (polishDefault === path || polishDefault !== value) return value;
    const translated = this.transloco.translate(path);
    return translated === path ? value : translated;
  }
  ngOnDestroy() {
    clearTimeout(this.pollTimer);
    this.tableResizeObserver?.disconnect();
    // Strumień SSE żyje poza cyklem Angulara — bez tego zapytanie wisiałoby
    // po wyjściu z ekranu.
    this.discoveryAbort?.abort();
  }

  // ── "Znajdź konkurencję" ───────────────────────────────────────

  openDiscovery() {
    this.isDiscoverySubmitted = false;
    this.isDiscoveryAddSubmitted = false;
    this.discoverySeedName = '';
    this.discoverySeedNip  = '';
    this.discoveryResults.set([]);
    this.discoveryIndustry.set(null);
    this.discoveryDone.set(null);
    this.discoveryOpen.set(true);
  }

  cancelDiscovery() {
    this.discoveryAbort?.abort();
    this.discoveryAbort = null;
    this.discoveryLoading.set(false);
    this.discoveryOpen.set(false);
  }

  startDiscovery() {
    const name = this.discoverySeedName.trim();
    const nip  = this.discoverySeedNip.replace(/\D/g, '');
    this.isDiscoverySubmitted = !name || nip.length !== 10;
    if (this.isDiscoverySubmitted) return;

    this.discoveryAbort?.abort();
    this.discoveryAbort = new AbortController();
    const signal = this.discoveryAbort.signal;

    this.discoveryLoading.set(true);
    this.discoveryResults.set([]);
    this.discoveryDone.set(null);
    this.discoveryIndustry.set(null);

    const params = new URLSearchParams({ company_name: name, seed_nip: nip });
    const token  = this.auth.getAccessToken();

    fetch(`${API}/discover-competitors-stream?${params}`, {
      signal,
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
      .then(async response => {
        if (!response.ok || !response.body) {
          this.toast.error(this.tr('discoveryModal.searchFailed'));
          this.discoveryLoading.set(false);
          return;
        }
        const reader  = response.body.getReader();
        const decoder = new TextDecoder();
        let   buffer  = '';

        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop()!;

          for (const line of lines) {
            if (!line.startsWith('data: ')) continue;
            try {
              const data = JSON.parse(line.slice(6));
              if (data.type === 'industry') {
                this.discoveryIndustry.set(data.industry);
              } else if (data.type === 'company') {
                const { type, ...company } = data;
                this.discoveryResults.update(prev => [
                  ...prev,
                  { ...company, nip_edit: '', website_edit: '', selected: false } as DiscoveredCompany,
                ]);
              } else if (data.type === 'done') {
                this.discoveryLoading.set(false);
                this.discoveryAbort = null;
              } else if (data.type === 'error') {
                this.toast.error(data.billing
                  ? this.tr('errors.aiNoCredit')
                  : this.tr('errors.searchFailedWithReason', { reason: data.message || '' }));
                this.discoveryLoading.set(false);
              }
            } catch { /* ignoruj niepoprawne linie */ }
          }
        }
        this.discoveryLoading.set(false);
      })
      .catch((err: Error) => {
        if (err.name !== 'AbortError') this.toast.error(this.tr('discoveryModal.searchFailed'));
        this.discoveryLoading.set(false);
      });
  }

  resolveNip(index: number) {
    const company = this.discoveryResults()[index];
    if (!company || company.resolvingNip) return;

    this.discoveryResults.update(r => r.map((c, i) => i === index ? { ...c, resolvingNip: true } : c));

    const params = new URLSearchParams({ company_name: company.company_name });
    this.http.get<Partial<DiscoveredCompany>>(`${API}/discover-competitors/resolve-nip?${params}`).subscribe({
      next: found => {
        this.discoveryResults.update(r => r.map((c, i) => i === index ? {
          ...c,
          nip:          found.nip ?? c.nip,
          nip_verified: !!found.nip_verified,
          website_url:  found.website_url ?? c.website_url,
          pkd_main:     found.pkd_main ?? c.pkd_main,
          pkd_codes:    found.pkd_codes ?? c.pkd_codes,
          regon:        found.regon ?? c.regon,
          company_name: found.nip_verified ? (found.company_name ?? c.company_name) : c.company_name,
          resolvingNip: false,
        } : c));

        if (!found.nip)              this.toast.error(this.tr('discoveryModal.taxIdNotFound'));
        else if (!found.nip_verified) this.toast.error(this.tr('discoveryModal.taxIdMismatch'));
      },
      error: err => {
        this.discoveryResults.update(r => r.map((c, i) => i === index ? { ...c, resolvingNip: false } : c));
        this.toast.error(err?.error?.billing
          ? this.tr('errors.aiNoCredit')
          : this.tr('discoveryModal.taxIdSearchFailed'));
      },
    });
  }

  toggleDiscoveryItem(index: number, checked: boolean) {
    this.discoveryResults.update(r => r.map((c, i) => i === index ? { ...c, selected: checked } : c));
  }

  toggleDiscoveryAll(checked: boolean) {
    this.discoveryResults.update(r => r.map(c => ({ ...c, selected: checked && !!(c.nip || c.nip_edit) })));
  }

  isDiscoverySubmitted = false;
  isDiscoveryAddSubmitted = false;
  isToLeadSubmitted = false;

  isDiscoveryNipInvalid(): boolean { return this.discoverySeedNip.replace(/\D/g, '').length !== 10; }

  explainLeadBlocked(p: Prospect): void {
    this.toast.info(this.leadButtonTooltip(p));
  }

  bulkAddAndEnrich() {
    this.isDiscoveryAddSubmitted = this.discoverySelectedCount() === 0;
    if (this.isDiscoveryAddSubmitted) return;
    const toAdd = this.discoveryResults()
      .filter(c => c.selected)
      .map(c => ({
        nip:          (c.nip_edit.replace(/\D/g, '') || c.nip || ''),
        company_name: c.company_name,
        website_url:  c.website_edit || c.website_url || null,
      }))
      .filter(c => c.nip.length === 10);

    if (!toAdd.length) return;
    this.discoveryAdding.set(true);

    this.http.post<{ source_database: string; added: number; skipped: number; batchStarted: boolean }>(
      `${API}/discover-competitors/bulk-add`, { companies: toAdd },
    ).subscribe({
      next: r => {
        this.discoveryDone.set(r);
        this.discoveryAdding.set(false);
        this.load();
        this.pollBatch();
      },
      error: () => {
        this.toast.error(this.tr('discoveryModal.addFailed'));
        this.discoveryAdding.set(false);
      },
    });
  }

  load() {
    this.loading.set(true);
    const p = new URLSearchParams({
      page: String(this.page()),
      limit: '50',
      sort: this.sort(),
      dir: this.dir(),
      ...Object.fromEntries(
        (Object.entries(this.filters) as [string, string][]).filter(([, v]) => v !== '')
      ),
      ...(this.showArchived() ? { show_archived: 'true' } : {}),
    });
    this.http.get<any>(`${API}?${p}`).subscribe({
      next: r => {
        this.rows.set(r.rows);
        this.total.set(r.total);
        this.grandTotal.set(r.grand_total ?? this.grandTotal());
        this.loading.set(false);
        this.persistFilters();
      },
      error: err => { this.loading.set(false); this.toast.error(describeHttpError(err, this.transloco)); },
    });
  }

  // Odświeżenie danych bez overlay — używane podczas pollingu enrichmentu
  private loadSilent() {
    const p = new URLSearchParams({
      page: String(this.page()),
      limit: '50',
      sort: this.sort(),
      dir: this.dir(),
      ...Object.fromEntries(
        (Object.entries(this.filters) as [string, string][]).filter(([, v]) => v !== '')
      ),
      ...(this.showArchived() ? { show_archived: 'true' } : {}),
    });
    this.http.get<any>(`${API}?${p}`).subscribe({
      next: r => {
        this.rows.set(r.rows);
        this.total.set(r.total);
        this.grandTotal.set(r.grand_total ?? this.grandTotal());
      },
    });
  }

  onFilterChange() {
    clearTimeout(this.filterTimer);
    this.filterTimer = setTimeout(() => { this.page.set(1); this.load(); }, 400);
  }

  resetFilters() {
    (Object.keys(this.filters) as (keyof typeof this.filters)[]).forEach(k => this.filters[k] = '');
    this.showArchived.set(false);
    // Bez wyczyszczenia zapisu "Wyczyść filtry" działałoby tylko do następnego
    // wejścia na ekran.
    try { localStorage.removeItem(this.filtersKey()); } catch { /* jw. */ }
    this.page.set(1);
    this.load();
  }

  setPage(p: number) { this.page.set(p); this.load(); }

  setSort(col: string) {
    if (this.sort() === col) this.dir.set(this.dir() === 'asc' ? 'desc' : 'asc');
    else { this.sort.set(col); this.dir.set('desc'); }
    this.page.set(1);
    this.load();
  }

  sortIcon(col: string) {
    return this.sort() !== col ? '' : (this.dir() === 'asc' ? '↑' : '↓');
  }

  toggleExpand(id: number) {
    this.expanded.set(this.expanded() === id ? null : id);
  }

  // ── Import CSV ──────────────────────────────────────────────────

  onFileSelected(event: Event) {
    const f = (event.target as HTMLInputElement).files?.[0];
    if (f) { this.importFile.set(f); this.importResult.set(null); }
  }

  doImport() {
    const f = this.importFile();
    if (!f) return;
    this.importing.set(true);
    this.importResult.set(null);
    const fd = new FormData();
    fd.append('file', f);
    this.http.post<any>(`${API}/import`, fd).subscribe({
      next: r => {
        this.importResult.set(r);
        this.importing.set(false);
        this.importFile.set(null);
        this.page.set(1);
        this.load();
      },
      error: err => {
        this.importResult.set({ fatal_error: err?.error?.error || err?.message || `HTTP ${err?.status}` });
        this.importing.set(false);
      },
    });
  }

  // ── Batch enrichment ────────────────────────────────────────────

  startBatch() {
    this.enriching.set(true);
    this.http.post<any>(`${API}/enrich-batch`, {}).subscribe({
      next: () => { this.enriching.set(false); this.pollBatch(); },
      error: () => this.enriching.set(false),
    });
  }

  stopBatch() {
    this.isStoppingBatch.set(true);
    this.http.post(`${API}/enrich-stop`, {}).subscribe({
      error: () => this.isStoppingBatch.set(false),
    });
  }

  pollBatch() {
    this.http.get<BatchProgress>(`${API}/enrich-status`).subscribe({
      next: s => {
        this.batch.set(s);

        // Synchronizuj processing_ids ze stanu backendu
        const ids = new Set<number>(s.processing_ids ?? []);
        this.processingIds.set(ids);

        if (s.running) {
          // loadSilent — odświeżenie bez overlay (brak skoku strony)
          this.pollTimer = setTimeout(() => { this.pollBatch(); this.loadSilent(); }, 3000);
        } else {
          this.isStoppingBatch.set(false);
          // Po zakończeniu wyczyść spinner i odśwież pełny stan
          this.processingIds.set(new Set());
          if (s.total > 0) this.load();
        }
      },
      error: () => {},
    });
  }

  // ── Export CSV ──────────────────────────────────────────────────

  exportCsv() {
    const p = new URLSearchParams(
      Object.fromEntries(
        (Object.entries(this.filters) as [string, string][]).filter(([, v]) => v !== '')
      )
    );
    window.open(`${API}/export?${p}`, '_blank');
  }

  // ── → Lead ──────────────────────────────────────────────────────

  toLead(p: Prospect) {
    this.isToLeadSubmitted = false;
    this.toLeadAssignedTo.set('');
    this.toLeadDuplicateError.set(null);
    this.toLeadNipValue = p.nip || '';
    this.toLeadTagValue = '';
    this.toLeadDialog.set(p);
    if (!this.salesUsers().length) {
      this.http.get<{ id: string; display_name: string }[]>(
        `${environment.apiUrl}/crm/leads/users`
      ).subscribe({ next: users => this.salesUsers.set(users), error: () => {} });
    }
  }

  confirmToLead() {
    const p = this.toLeadDialog();
    if (!p) return;
    const nip = this.toLeadNipValue.replace(/\D/g, '');
    this.isToLeadSubmitted = nip.length !== 10;
    if (this.isToLeadSubmitted) return;
    this.toLeadLoading.set(p.id);
    this.toLeadDuplicateError.set(null);
    const body: Record<string, string> = {};
    if (this.toLeadAssignedTo()) body['assigned_to'] = this.toLeadAssignedTo();
    body['nip'] = nip;
    if (this.toLeadTagValue.trim()) body['tag'] = this.toLeadTagValue.trim();
    if (this.toLeadDuplicateError()) body['force'] = 'true';
    this.http.post<{ crm_lead_id: number }>(`${API}/${p.id}/to-lead`, body).subscribe({
      next: r => {
        this.toLeadLoading.set(null);
        this.toLeadDialog.set(null);
        this.rows.update(rows => rows.map(row =>
          row.id === p.id
            ? { ...row, crm_lead_id: r.crm_lead_id, enrichment_status: 'lead' }
            : row
        ));
        this.toast.success(this.tr('toLead.created', { name: p.company_name || p.nip }));
      },
      error: err => {
        this.toLeadLoading.set(null);
        if (err.status === 409 && (err.error?.code === 'PROSPECT_DUPLICATE_COMPANY' || err.error?.error === 'duplicate_company')) {
          this.toLeadDuplicateError.set(err.error.existing);
        } else if (err.status === 409 && err.error?.nip_conflict) {
          this.toast.error(localizedApiErrorMessage(err.error.error, this.transloco) || this.tr('errors.taxIdConflict'));
        } else if (err.status === 409) {
          this.toLeadDialog.set(null);
          this.load();
        }
      },
    });
  }

  goToLead(leadId: number, _nip?: string | null) {
    const qp: Record<string, string> = {};
    if (this.filters.search)        qp['search']        = this.filters.search;
    if (this.filters.status)        qp['status']        = this.filters.status;
    if (this.filters.score_min)     qp['score_min']     = this.filters.score_min;
    if (this.filters.score_max)     qp['score_max']     = this.filters.score_max;
    if (this.filters.imported_from) qp['imported_from'] = this.filters.imported_from;
    if (this.filters.imported_to)   qp['imported_to']   = this.filters.imported_to;
    if (this.filters.enriched_from) qp['enriched_from'] = this.filters.enriched_from;
    if (this.filters.enriched_to)   qp['enriched_to']   = this.filters.enriched_to;
    if (this.showArchived())        qp['show_archived'] = 'true';
    if (this.page() !== 1)          qp['page']          = String(this.page());
    if (this.sort() !== 'imported_at') qp['sort']       = this.sort();
    if (this.dir() !== 'desc')      qp['dir']           = this.dir();
    this.navBack.set({ label: 'Prospekty', route: ['/admin/prospects'], queryParams: qp, targetUrlPrefix: '/crm/leads' });
    this.router.navigate(['/crm/leads', leadId]);
  }

  goToPartner(navId: string, nip?: string | null) {
    if (nip) this.navBack.set({ label: 'Prospekty', route: ['/admin/prospects'], queryParams: { search: nip }, targetUrlPrefix: '/crm/partners' });
    this.router.navigate(['/crm/partners', navId]);
  }

  noteEdits = new Map<number, string>();

  onNoteInput(id: number, value: string) {
    this.noteEdits.set(id, value.slice(0, 500));
  }

  saveNote(p: Prospect) {
    const note = this.noteEdits.get(p.id) ?? p.note ?? '';
    if (note === (p.note ?? '')) { this.noteEdits.delete(p.id); return; }
    this.http.patch<Pick<Prospect, 'note' | 'note_author' | 'note_updated_at'>>(`${API}/${p.id}/note`, { note }).subscribe({
      next: r => {
        this.noteEdits.delete(p.id);
        this.patchRow(p.id, { note: r.note, note_author: r.note_author, note_updated_at: r.note_updated_at });
      },
      error: e => this.toast.error(localizedApiErrorMessage(e.error?.error, this.transloco) || this.tr('note.saveFailed')),
    });
  }

  // Rows live in a signal under OnPush: assigning to the row object would not re-render
  // the list, so every save replaces the row through rows.update().
  private patchRow(id: number, changes: Partial<Prospect>) {
    this.rows.update(rows => rows.map(row => row.id === id ? { ...row, ...changes } : row));
  }

  // ── Ręczna edycja score ──────────────────────────────────────────

  editingScoreId = signal<number | null>(null);
  scoreDraft: number | null = null;

  startEditScore(p: Prospect, event: MouseEvent) {
    event.stopPropagation();
    this.scoreDraft = p.icp_score;
    this.editingScoreId.set(p.id);
  }

  cancelEditScore(event?: MouseEvent) {
    event?.stopPropagation();
    this.editingScoreId.set(null);
  }

  saveScore(p: Prospect, event?: MouseEvent) {
    event?.stopPropagation();
    const value = this.scoreDraft;
    if (value == null || !Number.isInteger(value) || value < 0 || value > 100) {
      this.toast.error(this.tr('edit.scoreInvalid'));
      return;
    }
    this.editingScoreId.set(null);
    this.http.patch<{ icp_score: number }>(`${API}/${p.id}/score`, { icp_score: value }).subscribe({
      next: r => {
        this.patchRow(p.id, { icp_score: r.icp_score });
        this.toast.success(this.tr('edit.scoreSaved'));
      },
      error: () => this.toast.error(this.tr('edit.scoreSaveFailed')),
    });
  }

  // ── Edycja osoby decyzyjnej (pojedyncze pole) ────────────────────

  readonly contactTextMaxLength = CONTACT_TEXT_MAX_LENGTH;
  readonly contactPhoneMaxLength = CONTACT_PHONE_MAX_LENGTH;
  readonly maxKeyContacts = MAX_KEY_CONTACTS;

  editingContactField = signal<{ id: number; field: DecisionMakerField } | null>(null);
  contactFieldDraft = '';

  isEditingContactField(p: Prospect, field: DecisionMakerField): boolean {
    const editing = this.editingContactField();
    return editing?.id === p.id && editing.field === field;
  }

  startEditContactField(p: Prospect, field: DecisionMakerField, event: MouseEvent) {
    event.stopPropagation();
    this.contactFieldDraft = p[DECISION_MAKER_COLUMNS[field]] ?? '';
    this.editingContactField.set({ id: p.id, field });
  }

  cancelEditContactField(event?: MouseEvent) {
    event?.stopPropagation();
    this.editingContactField.set(null);
  }

  saveContactField(p: Prospect, event?: MouseEvent) {
    event?.stopPropagation();
    const editing = this.editingContactField();
    if (!editing || editing.id !== p.id) return;
    const column = DECISION_MAKER_COLUMNS[editing.field];
    const value = this.contactFieldDraft.trim() || null;
    this.editingContactField.set(null);
    if (value === (p[column] ?? null)) return;
    this.http.patch<Pick<Prospect, 'decision_maker_name' | 'decision_maker_phone' | 'decision_maker_email' | 'key_contacts'>>(
      `${API}/${p.id}/contact`, { [column]: value },
    ).subscribe({
      next: r => {
        this.patchRow(p.id, {
          decision_maker_name: r.decision_maker_name,
          decision_maker_phone: r.decision_maker_phone,
          decision_maker_email: r.decision_maker_email,
          key_contacts: r.key_contacts,
        });
        this.toast.success(this.savedContactsMessage('edit.contactSaved', r.key_contacts?.length ?? 0, p.key_contacts?.length ?? 0));
      },
      error: () => this.toast.error(this.tr('edit.contactSaveFailed')),
    });
  }

  // ── Edycja listy kluczowych kontaktów ────────────────────────────
  // Cała lista zapisywana jednym żądaniem; backend pilnuje jednej osoby
  // decyzyjnej i przepisuje ją do decision_maker_*.

  editingKeyContactsId = signal<number | null>(null);
  /** Header "+ Add contact": a single new-contact form, existing contacts stay read-only. */
  keyContactsAddOnly = signal(false);
  keyContactsDraft     = signal<KeyContact[]>([]);
  isSavingKeyContacts  = signal(false);

  startEditKeyContacts(p: Prospect, event: MouseEvent) {
    event.stopPropagation();
    const draft: KeyContact[] = (p.key_contacts ?? []).map(c => ({ ...c, role: c.role ?? null }));
    const hasDecisionMaker = draft.some(c => c.role === 'decision_maker');
    // Older records keep the decision maker only in decision_maker_* (import file) —
    // attach it to the matching contact or add it, so saving the list does not drop it.
    if (!hasDecisionMaker && (p.decision_maker_name || p.decision_maker_phone || p.decision_maker_email)) {
      const match = draft.find(c =>
        (!!p.decision_maker_email && c.email === p.decision_maker_email) ||
        (!!p.decision_maker_phone && c.phone === p.decision_maker_phone) ||
        (!!p.decision_maker_name  && c.name  === p.decision_maker_name)
      );
      if (match) {
        // Saving the list copies this contact into decision_maker_*, so the decision maker's
        // own data (import file or a manual fix) wins over the AI copy.
        const aiPhone = match.phone;
        match.role  = 'decision_maker';
        match.name  = p.decision_maker_name  || match.name;
        match.phone = p.decision_maker_phone || match.phone;
        match.email = p.decision_maker_email || match.email;
        match.title = p.decision_maker_title || match.title;
        // A different number from the AI copy (e.g. the switchboard) stays as a separate contact.
        const digits = (v: string | null | undefined) => (v || '').replace(/\D/g, '');
        if (digits(aiPhone) && digits(p.decision_maker_phone) && digits(aiPhone) !== digits(p.decision_maker_phone)) {
          draft.push({ name: null, title: null, email: null, phone: aiPhone, role: null });
        }
      } else draft.unshift({
        name: p.decision_maker_name, title: p.decision_maker_title,
        email: p.decision_maker_email, phone: p.decision_maker_phone,
        role: 'decision_maker',
      });
    }
    this.keyContactsDraft.set(draft);
    this.editingKeyContactsId.set(p.id);
    this.keyContactsAddOnly.set(false);
  }

  cancelEditKeyContacts(event?: MouseEvent) {
    event?.stopPropagation();
    this.editingKeyContactsId.set(null);
    this.keyContactsDraft.set([]);
    this.keyContactsAddOnly.set(false);
  }

  addKeyContactDraft(event?: MouseEvent) {
    event?.stopPropagation();
    if (this.keyContactsDraft().length >= MAX_KEY_CONTACTS) return;
    this.keyContactsDraft.update(contacts =>
      [...contacts, { name: null, title: null, email: null, phone: null, role: null, source: 'manual' }]);
    this.focusKeyContactName(this.keyContactsDraft().length - 1);
  }

  // "+ Dodaj kontakt" przy nagłówku listy: otwiera edycję listy od razu z nowym,
  // pustym kontaktem — bez szukania ołówka (prośba Adama z 17.12).
  addKeyContact(p: Prospect, event: MouseEvent) {
    event.stopPropagation();
    if (this.editingKeyContactsId() !== p.id) {
      this.startEditKeyContacts(p, event);
      this.keyContactsAddOnly.set(true);
    }
    this.addKeyContactDraft();
  }

  // Poprawiony kontakt od AI staje się ręczny, żeby Re-process nie cofnął poprawki.
  markKeyContactManual(contact: KeyContact) {
    if (!contact.source) contact.source = 'manual';
  }

  private focusKeyContactName(index: number) {
    // After the @for renders the new row.
    setTimeout(() => {
      const input = document.querySelector<HTMLInputElement>(`[data-key-contact-name="${index}"]`);
      input?.scrollIntoView({ block: 'center' });
      input?.focus({ preventScroll: true });
    });
  }

  removeKeyContactDraft(index: number, event?: MouseEvent) {
    event?.stopPropagation();
    // In single-add mode the trash on the new contact means "don't add it".
    if (this.keyContactsAddOnly()) { this.cancelEditKeyContacts(); return; }
    this.keyContactsDraft.update(contacts => contacts.filter((_, i) => i !== index));
  }

  setKeyContactDecisionMaker(index: number, event: Event) {
    event.stopPropagation();
    const isChecked = (event.target as HTMLInputElement).checked;
    this.keyContactsDraft.update(contacts => contacts.map((c, i) => ({
      ...c,
      role: i === index ? (isChecked ? 'decision_maker' : null) : (isChecked ? null : c.role),
    })));
  }

  saveKeyContacts(p: Prospect, event?: MouseEvent) {
    event?.stopPropagation();
    const contacts = this.keyContactsDraft()
      .map(c => ({
        name:  (c.name  || '').trim() || null,
        title: (c.title || '').trim() || null,
        email: (c.email || '').trim() || null,
        phone: (c.phone || '').trim() || null,
        role:  c.role ?? null,
        source: c.source ?? null,
      }))
      .filter(c => c.name || c.title || c.email || c.phone);
    this.isSavingKeyContacts.set(true);
    this.http.patch<Pick<Prospect,
      'key_contacts' | 'decision_maker_name' | 'decision_maker_title' | 'decision_maker_phone' | 'decision_maker_email'>>(
      `${API}/${p.id}/key-contacts`, { contacts },
    ).subscribe({
      next: r => {
        this.isSavingKeyContacts.set(false);
        this.patchRow(p.id, {
          key_contacts: r.key_contacts,
          decision_maker_name: r.decision_maker_name,
          decision_maker_title: r.decision_maker_title,
          decision_maker_phone: r.decision_maker_phone,
          decision_maker_email: r.decision_maker_email,
        });
        this.editingKeyContactsId.set(null);
        this.keyContactsDraft.set([]);
        this.keyContactsAddOnly.set(false);
        this.toast.success(this.savedContactsMessage('edit.keyContactsSaved', r.key_contacts?.length ?? 0, contacts.length));
      },
      error: () => {
        this.isSavingKeyContacts.set(false);
        this.toast.error(this.tr('edit.keyContactsSaveFailed'));
      },
    });
  }

  navigateBack() {
    const ctx = this.navBack.ctx();
    if (!ctx) return;
    this.navBack.clear();
    this.router.navigate(ctx.route, { queryParams: ctx.queryParams });
  }

  // ── Status management ────────────────────────────────────────────

  setStatus(p: Prospect, status: string) {
    this.statusActioning.set(p.id);
    this.http.patch<{ id: number; enrichment_status: string }>(`${API}/${p.id}/status`, { status }).subscribe({
      next: updated => {
        this.rows.update(rows => rows.map(r =>
          r.id === p.id ? { ...r, enrichment_status: updated.enrichment_status } : r
        ));
        this.statusActioning.set(null);
      },
      error: () => this.statusActioning.set(null),
    });
  }

  reProcess(p: Prospect) {
    this.statusActioning.set(p.id);
    this.processingIds.update(set => new Set([...set, p.id]));
    this.http.post<{ queued: boolean }>(`${API}/${p.id}/re-process`, {}).subscribe({
      next: () => {
        this.statusActioning.set(null);
        this.expanded.set(null);
        this.pollBatch();
      },
      error: () => {
        this.statusActioning.set(null);
        this.processingIds.update(set => { const n = new Set(set); n.delete(p.id); return n; });
      },
    });
  }

  /** Wyświetla domenę bez protokołu, max 28 znaków */
  shortUrl(url: string | null): string {
    if (!url) return '';
    const domain = url.replace(/^https?:\/\//i, '');
    return domain.length > 28 ? domain.slice(0, 28) + '…' : domain;
  }

  openReprocessDialog(p: Prospect) {
    this.reprocessTarget.set(p);
    this.reprocessUrlValue      = p.website_url || '';
    this.reprocessUrlOriginal   = p.website_url || '';
    this.reprocessNipValue      = '';
    this.reprocessLinkedinValue = p.linkedin_url || 'https://www.linkedin.com/company/';
    this.reprocessDoLinkedin    = false;
    this.closeMenu();
  }

  confirmReprocess() {
    const p = this.reprocessTarget();
    if (!p) return;
    this.reprocessTarget.set(null);
    this.statusActioning.set(p.id);
    this.processingIds.update(set => new Set([...set, p.id]));

    const body: {
      website_url?: string;
      nip?: string;
      linkedin_url?: string;
      process_linkedin?: boolean;
    } = {};

    // website_url idzie do backendu TYLKO gdy admin faktycznie zmienił pole
    // względem wartości sprzed otwarcia dialogu — inaczej samo "Zatwierdź" bez
    // edycji ustawiałoby website_source='manual_correction' i trwale
    // wyłączało identity-check (poprawka 18.09, patrz resolveManualUrlOverride).
    const url      = resolveManualUrlOverride(this.reprocessUrlOriginal, this.reprocessUrlValue);
    const nip      = this.reprocessNipValue.replace(/\D/g, '');
    const linkedin = this.reprocessLinkedinValue.trim();

    if (url)     body.website_url     = url;
    if (nip)     body.nip             = nip;
    if (linkedin) body.linkedin_url   = linkedin;
    if (this.reprocessDoLinkedin) body.process_linkedin = true;

    this.http.post<{ queued: boolean }>(`${API}/${p.id}/re-process`, body).subscribe({
      next: () => {
        this.statusActioning.set(null);
        this.expanded.set(null);
        this.pollBatch();
      },
      error: (err) => {
        this.statusActioning.set(null);
        this.processingIds.update(set => { const n = new Set(set); n.delete(p.id); return n; });
        if (err.status === 409) {
          this.toast.error(localizedApiErrorMessage(err.error?.error, this.transloco) || this.tr('errors.taxIdConflict'));
        }
      },
    });
  }

  deleteProspect(p: Prospect) {
    const label = p.company_name || p.nip;
    const warn  = p.crm_lead_id ? '\n\n' + this.tr('confirm.deleteKeepsLead') : '';
    this.confirmDialog.ask(this.tr('confirm.deleteProspect', { name: label }) + warn, { danger: true }).then(ok => {
      if (!ok) return;
      this.closeMenu();

      this.statusActioning.set(p.id);
      this.http.delete<{ deleted: boolean }>(`${API}/${p.id}`).subscribe({
        next: () => {
          this.statusActioning.set(null);
          this.expanded.set(null);
          this.rows.update(rows => rows.filter(r => r.id !== p.id));
          this.total.update(t => t - 1);
        },
        error: () => this.statusActioning.set(null),
      });
    });
  }

  // ── Zaznaczanie ──────────────────────────────────────────────────

  toggleSelect(id: number) {
    this.selectedIds.update(set => {
      const next = new Set(set);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  toggleSelectAll() {
    if (this.allSelected()) {
      // Odznacz wszystkie widoczne
      const visible = new Set(this.rows().map(r => r.id));
      this.selectedIds.update(set => {
        const next = new Set(set);
        visible.forEach(id => next.delete(id));
        return next;
      });
    } else {
      // Zaznacz wszystkie widoczne (dodaj do istniejącego zaznaczenia)
      this.selectedIds.update(set => {
        const next = new Set(set);
        this.rows().forEach(r => next.add(r.id));
        return next;
      });
    }
  }

  clearSelection() {
    this.selectedIds.set(new Set());
  }

  // ── Akcje masowe ─────────────────────────────────────────────────

  bulkSetStatus(status: string) {
    const ids = [...this.selectedIds()];
    if (!ids.length) return;
    this.bulkActioning.set(true);
    forkJoin(ids.map(id => this.http.patch<any>(`${API}/${id}/status`, { status }))).subscribe({
      next: () => {
        this.bulkActioning.set(false);
        this.clearSelection();
        this.load();
      },
      error: () => { this.bulkActioning.set(false); this.load(); },
    });
  }

  bulkReProcess() {
    const ids = [...this.selectedIds()];
    if (!ids.length) return;
    this.bulkActioning.set(true);
    // Optymistycznie pokaż spinnery na wszystkich zaznaczonych wierszach
    this.processingIds.update(set => new Set([...set, ...ids]));
    forkJoin(ids.map(id => this.http.post<any>(`${API}/${id}/re-process`, {}))).subscribe({
      next: () => {
        this.bulkActioning.set(false);
        this.clearSelection();
        this.expanded.set(null);
        this.pollBatch();
      },
      error: () => {
        this.bulkActioning.set(false);
        this.processingIds.update(set => {
          const n = new Set(set);
          ids.forEach(id => n.delete(id));
          return n;
        });
        this.load();
      },
    });
  }

  bulkDelete() {
    const ids = [...this.selectedIds()];
    if (!ids.length) return;
    this.confirmDialog.ask(this.tr('confirm.deleteSelected', { count: ids.length }), { danger: true }).then(ok => {
      if (!ok) return;
      this.bulkActioning.set(true);
      forkJoin(ids.map(id => this.http.delete<any>(`${API}/${id}`))).subscribe({
        next: () => {
          this.bulkActioning.set(false);
          this.clearSelection();
          this.expanded.set(null);
          this.load();
        },
        error: () => { this.bulkActioning.set(false); this.load(); },
      });
    });
  }

  // ── Helpers ─────────────────────────────────────────────────────

  getSignal(p: Prospect, key: string): boolean | null {
    let raw: unknown = p.icp_signals;
    if (typeof raw === 'string') {
      try { raw = JSON.parse(raw); } catch { return null; }
    }
    if (!Array.isArray(raw)) return null;
    const found = (raw as IcpSignalHit[]).find(s => s.id === key);
    return found ? found.hit : null;
  }

  /** Skrót na tłumaczenia tego ekranu — zakres jest zawsze ten sam. */
  /** The backend splits "no1, no2" into separate contacts — say so instead of doing it silently. */
  private savedContactsMessage(key: string, savedCount: number, sentCount: number): string {
    const added = savedCount - sentCount;
    return added > 0 ? `${this.tr(key)}. ${this.tr('edit.extraPhonesAdded', { count: added })}` : this.tr(key);
  }

  private tr(key: string, params?: Record<string, unknown>): string {
    return this.transloco.translate(`prospects.admin.${key}`, params);
  }

  linkedinTooltip(status: string | null | undefined): string {
    const suffix = status === 'ok' ? this.tr('linkedin.okSuffix')
      : status === 'blocked' ? this.tr('linkedin.blockedSuffix')
      : status === 'not_found' ? this.tr('linkedin.notFoundSuffix')
      : '';
    return 'LinkedIn' + suffix;
  }

  signalTooltip(p: Prospect, key: string, desc: string): string {
    const val = this.getSignal(p, key);
    if (val === true)  return `✓ ${desc}`;
    if (val === false) return `✗ ${desc}`;
    return desc;
  }

  qualifiesForLead(p: Prospect): boolean {
    return p.icp_score != null && p.icp_score >= this.minLeadScore();
  }

  leadButtonTooltip(p: Prospect): string {
    if (p.icp_score == null) return this.tr('leadButton.notEnriched');
    if (!this.qualifiesForLead(p)) {
      return this.tr('leadButton.scoreTooLow', { score: p.icp_score, required: this.minLeadScore() });
    }
    return this.tr('toLead.heading');
  }

  // Progi 57/31 pochodzą z formuły max=95 sprzed 2026-09-22 (65 za sygnały +
  // 10 bonus + 20 za bramki) — od 2026-09-22 icp_score liczy się wyłącznie z
  // sygnałów, max=100, ale progi nie zostały przeliczone (nie zmieniamy ich
  // teraz — to logika, nie komentarz, patrz audyt Enrichment V2, 23.09).
  scoreColor(score: number): string {
    if (score >= 57) return '#16a34a';
    if (score >= 31) return '#d97706';
    return '#dc2626';
  }

  statusLabel(s: string): string {
    const key = `prospects.admin.status.${s}`;
    const label = this.transloco.translate(key);
    return label === key ? s : label;
  }

  statusClass(s: string): string { return `badge badge-${s}`; }

  // Nazwy wyszukiwarek zostają bez tłumaczenia (nazwy własne); tłumaczymy
  // tylko metody opisowe.
  websiteMethodLabel(method: string): string {
    const verbatim: Record<string, string> = {
      google_cse: 'Google CSE',
      bing:       'Bing',
      duckduckgo: 'DuckDuckGo',
      serper:     'Google (Serper)',
    };
    if (verbatim[method]) return verbatim[method];
    const key = `prospects.admin.websiteMethod.${method}`;
    const label = this.transloco.translate(key);
    return label === key ? method : label;
  }

  // ── Inspect helpers ─────────────────────────────────────────────

  openInspect(p: Prospect) {
    this.inspectTarget.set(p);
    this.inspectView.set('analysis');
    this.inspectPrompt.set(null);
    this.closeMenu();
  }

  switchToPrompt() {
    this.inspectView.set('prompt');
    if (this.inspectPrompt() !== null || this.inspectPromptLoading()) return;
    const p = this.inspectTarget();
    if (!p) return;
    this.inspectPromptLoading.set(true);
    this.http.get<{ prompt: string }>(`${API}/${p.id}/prompt`).subscribe({
      next: r => { this.inspectPrompt.set(r.prompt); this.inspectPromptLoading.set(false); },
      error: ()  => { this.inspectPrompt.set(this.tr('inspect.promptLoadFailed')); this.inspectPromptLoading.set(false); },
    });
  }

  switchToScoringRules() {
    this.inspectView.set('scoring');
    if (this.inspectScoringRules() !== null || this.inspectScoringRulesLoading()) return;
    this.inspectScoringRulesLoading.set(true);
    this.http.get<Record<string, unknown>>(`${API}/scoring-rules`).subscribe({
      next: r  => { this.inspectScoringRules.set(r); this.inspectScoringRulesLoading.set(false); },
      error: () => { this.inspectScoringRules.set({ error: this.tr('inspect.scoringLoadFailed') }); this.inspectScoringRulesLoading.set(false); },
    });
  }

  // Decyzja 2026-09-22: sygnały są teraz dynamiczne (patrz signalDefs/loadSignalDefs),
  // więc nie ma już stałej listy z osobnym "reasoningKey" per sygnał — signal_reasoning
  // jest zapisywane kluczowane po `key` (patrz prospectEnrichmentService.js enrichOne()),
  // dokładnie ten sam klucz co id kolumny. Rekordy sprzed refaktoru na kontrakt oparty o
  // `key` (przed 24.08) mogły mieć reasoning zapisane pod starą nazwą pola promptu — dla
  // takich historycznych rekordów sama wartość hit/false zostaje poprawna, tylko tekst
  // uzasadnienia może się nie znaleźć.
  getSignalReasoning(p: Prospect, key: string): string | null {
    const r = p.enrichment_log?.claude?.signal_reasoning;
    if (!r) return null;
    return r[key] || null;
  }

  // Backend liczy już cały breakdown (icp_signals/icp_gates/icp_bonus_signals) —
  // tu tylko składamy to w kształt wygodny do renderowania w inspektorze,
  // bez powtarzania formuły scoringu po stronie frontendu.
  calcScoreBreakdown(p: Prospect): {
    trueCount: number; raw: number; bonus: number; downgradePenalty: number; total: number;
    actualScore: number | null;
    bonusBreakdown: IcpBonusHit[];
    downgradeFlags: IcpDowngradeFlag[];
  } {
    const signals = p.icp_signals ?? [];
    const trueCount = signals.filter(s => s.hit).length;
    const raw = signals.filter(s => s.hit).reduce((sum, s) => sum + s.points, 0);
    const bonusBreakdown = p.icp_bonus_signals ?? [];
    const bonus = bonusBreakdown.filter(b => b.hit).reduce((sum, b) => sum + b.points, 0);
    const downgradeFlags = p.icp_downgrade_flags ?? [];
    const downgradePenalty = downgradeFlags.reduce((sum, f) => sum + (f.points ?? 0), 0);
    return {
      trueCount, raw, bonus, downgradePenalty,
      // Decyzja 2026-09-22: icp_score = wyłącznie suma trafionych sygnałów (minus
      // kara blacklisty w downgradePenalty) — bramki usunięte z UI, bonus zostaje
      // tylko jako informacyjny breakdown, nie wchodzi do total. total musi liczyć
      // tak samo jak enrichOne(), inaczej inspektor pokazuje zawyżony wynik.
      total: Math.max(0, Math.min(100, raw + downgradePenalty)),
      // Jak w worktrips.doc: zapisany icp_score pokazany osobno, gdy różni się od
      // policzonego (np. po ręcznej zmianie score ołówkiem w tabeli).
      actualScore: p.icp_score ?? null,
      bonusBreakdown,
      downgradeFlags,
    };
  }
}