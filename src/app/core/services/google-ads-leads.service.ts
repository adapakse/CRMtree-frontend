import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpContext, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { SHOWS_OWN_ERROR } from './http-error-message';
import { PagedResult } from '../../shared/list/list-query';

const BASE = `${environment.apiUrl}/crm/google-ads`;
const OWN_ERROR = { context: new HttpContext().set(SHOWS_OWN_ERROR, true) };

export interface GoogleAdsFieldMapping {
  column: string;
  field_id: string;
}

export interface GoogleAdsSettings {
  is_enabled: boolean;
  webhook_url: string;
  default_owner_id: string | null;
  lead_source: string | null;
  entry_stage: string | null;
  follow_up_hours: number;
  consent_column: string | null;
  consent_key: string | null;
  field_mappings: GoogleAdsFieldMapping[];
  owners: { id: string; name: string }[];
  stages: { key: string; label: string | null }[];
  lead_fields: { id: string; name: string; field_type: string }[];
  consent_types: { key: string; label: string }[];
}

export type GoogleAdsSettingsUpdate = Partial<Pick<GoogleAdsSettings,
  'is_enabled' | 'default_owner_id' | 'lead_source' | 'entry_stage' | 'follow_up_hours' | 'consent_column' | 'consent_key' | 'field_mappings'>>;

export type GoogleAdsEventResult = 'created' | 'merged' | 'test';

export interface GoogleAdsLeadEvent {
  id: number;
  result: GoogleAdsEventResult;
  lead_id: number | null;
  lead_company: string | null;
  campaign_id: string | null;
  form_id: string | null;
  contact_name: string | null;
  contact_email: string | null;
  created_at: string;
}

/** Leads from Google Ads lead forms — settings and the log of received submissions (tenant admin). */
@Injectable({ providedIn: 'root' })
export class GoogleAdsLeadsService {
  private readonly http = inject(HttpClient);

  getSettings(): Observable<GoogleAdsSettings> {
    return this.http.get<GoogleAdsSettings>(`${BASE}/settings`);
  }

  saveSettings(body: GoogleAdsSettingsUpdate): Observable<GoogleAdsSettings> {
    return this.http.put<GoogleAdsSettings>(`${BASE}/settings`, body, OWN_ERROR);
  }

  revealKey(): Observable<{ google_key: string }> {
    return this.http.get<{ google_key: string }>(`${BASE}/settings/key`);
  }

  regenerate(kind: 'token' | 'key'): Observable<GoogleAdsSettings> {
    return this.http.post<GoogleAdsSettings>(`${BASE}/settings/regenerate`, { kind });
  }

  listEvents(params: Record<string, string>): Observable<PagedResult<GoogleAdsLeadEvent>> {
    return this.http.get<PagedResult<GoogleAdsLeadEvent>>(`${BASE}/events`, { params: new HttpParams({ fromObject: params }) });
  }
}
