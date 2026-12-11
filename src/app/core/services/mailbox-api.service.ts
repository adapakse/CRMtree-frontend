import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpClient, HttpContext } from '@angular/common/http';
import { Observable, tap } from 'rxjs';
import { environment } from '../../../environments/environment';
import { SHOWS_OWN_ERROR } from './http-error-message';
import { Lead } from './crm-api.service';
import { PagedResult } from '../../shared/list/list-query';

const BASE = `${environment.apiUrl}/crm/inbox`;
const SETTINGS_URL = `${environment.apiUrl}/admin/inbox/settings`;
const OWN_ERROR = { context: new HttpContext().set(SHOWS_OWN_ERROR, true) };

export type MailboxView = 'all' | 'unknown' | 'linked';
export type MailboxClassification = 'matched' | 'unknown' | 'internal' | 'ignored' | 'dismissed';
export type MailboxRecordType = 'lead' | 'partner';

/** Error codes of the Inbox API the screens react to. */
export const MAILBOX_ERROR = {
  senderAlreadyInCrm: 'MAILBOX_SENDER_ALREADY_IN_CRM',
  recordForbidden: 'MAILBOX_RECORD_FORBIDDEN',
  invalidPattern: 'MAILBOX_INVALID_BLOCK_PATTERN',
  invalidSettings: 'MAILBOX_INVALID_SETTINGS',
} as const;

/** One message of the signed-in person's own mailbox — metadata only. */
export interface MailboxMessage {
  id: string;
  from_email: string;
  from_name: string | null;
  subject: string | null;
  snippet: string | null;
  received_at: string;
  is_read: boolean;
  has_attachments: boolean;
  classification: MailboxClassification;
  lead_id: number | null;
  lead_company: string | null;
  partner_id: string | null;
  partner_company: string | null;
  /** Linked to a record the reader may not open: the API withholds its id and name. */
  is_linked_record_hidden: boolean;
}

/** A message with its content, read live from the mail provider. */
export interface MailboxMessageContent extends MailboxMessage {
  body: string;
  quoted_body: string;
  attachments: { filename: string; mime_type: string }[];
}

export interface MailboxCounts {
  unread_unknown: number;
  unknown: number;
}

/** The lead or partner that already uses the sender's company domain. */
export interface MailboxExistingRecord {
  record_type: MailboxRecordType;
  /** Null when the reader may not work on the record. */
  record_id: string | null;
  company: string;
  owner_name: string | null;
  can_link: boolean;
}

export interface MailboxLeadDraft {
  company: string;
  contact_name: string;
  email: string;
  website: string | null;
  source: string;
  notes: string;
  assigned_to: string;
}

export interface MailboxLeadDraftResponse {
  draft: MailboxLeadDraft;
  existing_record: MailboxExistingRecord | null;
}

export interface MailboxLinkResult {
  record_type: MailboxRecordType;
  record_id: number | string;
  company: string;
  moved_messages: number;
}

export interface MailboxBlocklistEntry {
  id: string;
  pattern: string;
}

export interface MailboxSettings {
  retention_days: number;
  backfill_days: number;
  max_retention_days: number;
}

/**
 * The Inbox module: the signed-in person's own mailbox inside CRM. Also keeps
 * the one copy of the "new messages from unknown senders" number that the menu
 * badge and the Inbox screen both show.
 */
@Injectable({ providedIn: 'root' })
export class MailboxApiService {
  private readonly http = inject(HttpClient);
  private readonly counts = signal<MailboxCounts>({ unread_unknown: 0, unknown: 0 });

  readonly unreadUnknown = computed(() => this.counts().unread_unknown);
  readonly unknownTotal = computed(() => this.counts().unknown);

  refreshCounts(): void {
    this.http.get<MailboxCounts>(`${BASE}/counts`, OWN_ERROR).subscribe({
      next: counts => this.counts.set(counts),
      // A failed background refresh keeps the last known numbers.
      error: () => undefined,
    });
  }

  clearCounts(): void {
    this.counts.set({ unread_unknown: 0, unknown: 0 });
  }

  listMessages(params: { view: MailboxView; q: string; page: number; page_size: number }): Observable<PagedResult<MailboxMessage>> {
    const query: Record<string, string> = { view: params.view, page: String(params.page), page_size: String(params.page_size) };
    if (params.q) query['q'] = params.q;
    return this.http.get<PagedResult<MailboxMessage>>(BASE, { params: query });
  }

  getMessage(id: string): Observable<MailboxMessageContent> {
    return this.http.get<MailboxMessageContent>(`${BASE}/${id}`, OWN_ERROR).pipe(tap(() => this.refreshCounts()));
  }

  getLeadDraft(id: string): Observable<MailboxLeadDraftResponse> {
    return this.http.get<MailboxLeadDraftResponse>(`${BASE}/${id}/lead-draft`);
  }

  createLead(id: string, fields: Partial<MailboxLeadDraft> & { phone?: string }): Observable<{ lead: Lead; moved_messages: number }> {
    return this.http.post<{ lead: Lead; moved_messages: number }>(`${BASE}/${id}/create-lead`, fields, OWN_ERROR)
      .pipe(tap(() => this.refreshCounts()));
  }

  linkToRecord(id: string, target: { lead_id?: number; partner_id?: string; add_as_contact: boolean }): Observable<MailboxLinkResult> {
    return this.http.post<MailboxLinkResult>(`${BASE}/${id}/link`, target, OWN_ERROR).pipe(tap(() => this.refreshCounts()));
  }

  dismiss(id: string): Observable<void> {
    return this.http.post<void>(`${BASE}/${id}/dismiss`, {}).pipe(tap(() => this.refreshCounts()));
  }

  listBlocklist(): Observable<{ items: MailboxBlocklistEntry[] }> {
    return this.http.get<{ items: MailboxBlocklistEntry[] }>(`${BASE}/blocklist`);
  }

  addToBlocklist(pattern: string): Observable<MailboxBlocklistEntry & { reclassified: number }> {
    return this.http.post<MailboxBlocklistEntry & { reclassified: number }>(`${BASE}/blocklist`, { pattern }, OWN_ERROR)
      .pipe(tap(() => this.refreshCounts()));
  }

  removeFromBlocklist(entryId: string): Observable<void> {
    return this.http.delete<void>(`${BASE}/blocklist/${entryId}`);
  }

  getSettings(): Observable<MailboxSettings> {
    return this.http.get<MailboxSettings>(SETTINGS_URL);
  }

  saveSettings(settings: { retention_days: number; backfill_days: number }): Observable<MailboxSettings> {
    return this.http.put<MailboxSettings>(SETTINGS_URL, settings, OWN_ERROR);
  }
}
