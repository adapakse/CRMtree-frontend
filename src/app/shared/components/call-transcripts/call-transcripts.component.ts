import {
  Component, Input, OnChanges, OnDestroy, OnInit,
  ChangeDetectionStrategy, ChangeDetectorRef, inject,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { Subscription } from 'rxjs';
import { TranslocoDirective, TranslocoService, provideTranslocoScope } from '@jsverse/transloco';
import { CrmApiService, PbxCallTranscript } from '../../../core/services/crm-api.service';
import { PbxService } from '../../../core/services/pbx.service';
import { PhonePipe } from '../../utils/phone-format.util';
import { CLIENT_SPEAKER, TranscriptLine, UNKNOWN_AGENT_SPEAKER, parseTranscript } from './transcript.util';

const REFRESH_WHILE_PENDING_MS = 20_000;

type CallRow = PbxCallTranscript & { lines: TranscriptLine[] };

/**
 * "Call transcripts" tab of a lead or a partner. The backend saves the
 * transcripts in the background, so the list refreshes itself while one is
 * still being prepared.
 */
@Component({
  selector: 'wt-call-transcripts',
  standalone: true,
  imports: [CommonModule, PhonePipe, TranslocoDirective],
  providers: [provideTranslocoScope('crm')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
<ng-container *transloco="let t; prefix: 'crm.callTranscripts'">
  <div *ngIf="loading" class="loading-state"><div class="spinner"></div>{{ t('loading') }}</div>

  <div *ngIf="failed" class="ct-info ct-error">
    {{ t('loadFailed') }}
    <button type="button" class="btn btn-g btn-sm" (click)="load()">{{ t('retry') }}</button>
  </div>

  <div *ngIf="!loading && !failed && !calls.length" class="empty-state">
    <div>{{ t('empty') }}</div>
    <div class="ct-info">{{ t('emptyHint') }}</div>
  </div>

  <div *ngIf="calls.length" class="ct-list">
    <div *ngFor="let call of calls; trackBy: trackById" class="ct-row">
      <button type="button" class="ct-toggle" (click)="toggle(call)" [attr.aria-expanded]="openCallId === call.id">
        <span class="ct-pill" [ngClass]="call.direction === 'inbound' ? 'ct-in' : 'ct-out'">{{ t('direction.' + call.direction) }}</span>
        <span class="ct-number">{{ (call.direction === 'outbound' ? call.callee_number : call.caller_number) | phone }}</span>
        <span class="ct-meta">{{ call.started_at | date:'dd.MM.yyyy, HH:mm' }} · {{ duration(call) }}<ng-container *ngIf="call.user_name"> · {{ call.user_name }}</ng-container></span>
        <span class="ct-pill" [ngClass]="'ct-' + call.transcript_status">{{ t('status.' + call.transcript_status) }}</span>
        <span class="ct-more">{{ t(openCallId === call.id ? 'hide' : 'show') }}</span>
      </button>

      <div *ngIf="openCallId === call.id" class="ct-body">
        <div *ngIf="call.note" class="ct-line ct-note"><span class="ct-speaker">{{ t('note') }}</span><span>{{ call.note }}</span></div>
        <div *ngFor="let line of call.lines" class="ct-line">
          <span class="ct-speaker" [class.ct-agent]="!line.isClient">{{ speakerLabel(line.speaker) }}</span><span>{{ line.text }}</span>
        </div>
        <div *ngIf="call.transcript_status !== 'ready'" class="ct-info">{{ t(explanationKey(call)) }}</div>
      </div>
    </div>
  </div>
</ng-container>
  `,
  styles: [`
    :host { display:block; }
    .ct-list { border:1px solid var(--gray-200); border-radius:10px; background:var(--surface); overflow:hidden; }
    .ct-row + .ct-row { border-top:1px solid var(--gray-200); }
    .ct-toggle { width:100%; display:flex; flex-wrap:wrap; align-items:center; gap:6px 10px; padding:12px;
      background:none; border:none; text-align:left; font:inherit; color:inherit; cursor:pointer; }
    .ct-toggle:focus-visible { outline:2px solid var(--orange); outline-offset:-2px; border-radius:10px; }
    .ct-number { font-size:14px; font-weight:600; color:var(--gray-800); }
    .ct-meta { font-size:12px; color:var(--gray-500); font-variant-numeric:tabular-nums; }
    .ct-more { margin-left:auto; font-size:12px; font-weight:600; color:var(--orange-text); }
    .ct-pill { font-size:12px; font-weight:600; border-radius:10px; padding:2px 8px; white-space:nowrap;
      background:var(--chip-bg); color:var(--chip-text); }
    .ct-in { background:color-mix(in srgb, #eff6ff var(--tint-mix), var(--surface)); color:oklch(from #1d4ed8 max(l, var(--text-min-l)) c h); }
    .ct-ready { background:color-mix(in srgb, #F0FDF4 var(--tint-mix), var(--surface)); color:oklch(from #15803d max(l, var(--text-min-l)) c h); }
    .ct-pending { background:color-mix(in srgb, #fffbeb var(--tint-mix), var(--surface)); color:oklch(from #92400e max(l, var(--text-min-l)) c h); }
    .ct-body { padding:0 12px 14px; display:flex; flex-direction:column; gap:8px; }
    .ct-line { display:grid; grid-template-columns:120px minmax(0, 1fr); gap:10px; font-size:14px; line-height:1.5; color:var(--gray-800); }
    .ct-note { padding:8px 10px; border-radius:8px; background:var(--gray-50); white-space:pre-wrap; }
    .ct-speaker { font-size:12px; font-weight:600; color:var(--gray-500); padding-top:2px; overflow-wrap:anywhere; }
    .ct-agent { color:var(--orange-text); }
    .ct-info { font-size:12px; color:var(--gray-500); padding:4px 0; }
    .ct-error { display:flex; flex-wrap:wrap; align-items:center; gap:8px; color:oklch(from #be123c max(l, var(--text-min-l)) c h); }
    @media (max-width: 560px) { .ct-line { grid-template-columns:1fr; gap:2px; } }
  `],
})
export class CallTranscriptsComponent implements OnInit, OnChanges, OnDestroy {
  private api = inject(CrmApiService);
  private pbx = inject(PbxService);
  private cdr = inject(ChangeDetectorRef);
  private transloco = inject(TranslocoService);

  @Input({ required: true }) entityType!: 'lead' | 'partner';
  @Input({ required: true }) entityId!: number | string;

  calls: CallRow[] = [];
  loading = true;
  failed  = false;
  openCallId: number | null = null;

  private hasLoaded = false;
  private request: Subscription | null = null;
  private callLogged: Subscription | null = null;
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;

  ngOnInit(): void {
    this.callLogged = this.pbx.callLogged$.subscribe(() => this.load(true));
  }

  ngOnChanges(): void { this.load(); }

  ngOnDestroy(): void {
    this.request?.unsubscribe();
    this.callLogged?.unsubscribe();
    this.cancelRefresh();
  }

  /** inBackground: keeps the current list on screen, also when the request fails. */
  load(inBackground = false): void {
    this.cancelRefresh();
    this.request?.unsubscribe();
    if (!inBackground) { this.calls = []; this.loading = true; this.failed = this.hasLoaded = false; }

    this.request = this.api.getCallTranscripts(this.entityType, this.entityId).subscribe({
      next: calls => {
        this.calls = calls.map(call => ({ ...call, lines: parseTranscript(call.transcript_text) }));
        this.loading = this.failed = false;
        this.hasLoaded = true;
        this.scheduleRefresh();
        this.cdr.markForCheck();
      },
      error: () => {
        this.loading = false;
        this.failed = !this.hasLoaded;
        this.scheduleRefresh();
        this.cdr.markForCheck();
      },
    });
  }

  toggle(call: CallRow): void { this.openCallId = this.openCallId === call.id ? null : call.id; }

  trackById(_: number, call: CallRow): number { return call.id; }

  duration(call: CallRow): string {
    return `${Math.floor(call.duration_sec / 60)}:${String(call.duration_sec % 60).padStart(2, '0')}`;
  }

  speakerLabel(speaker: string): string {
    if (speaker === CLIENT_SPEAKER)        return this.transloco.translate('crm.softphone.transcript.client');
    if (speaker === UNKNOWN_AGENT_SPEAKER) return this.transloco.translate('crm.softphone.transcript.agent');
    return speaker;
  }

  explanationKey(call: CallRow): string {
    if (call.transcript_status === 'unavailable' && call.transcript_error === 'not_recorded') return 'explanation.notRecorded';
    return 'explanation.' + call.transcript_status;
  }

  private scheduleRefresh(): void {
    if (this.calls.some(call => call.transcript_status === 'pending')) {
      this.refreshTimer = setTimeout(() => this.load(true), REFRESH_WHILE_PENDING_MS);
    }
  }

  private cancelRefresh(): void {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = null;
  }
}
