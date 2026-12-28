import { Component, OnDestroy, OnInit, inject, ChangeDetectionStrategy, ChangeDetectorRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { PbxService, ActiveCall } from '../../../core/services/pbx.service';
import { CrmApiService } from '../../../core/services/crm-api.service';
import { ToastService } from '../../../core/services/toast.service';
import { TranslocoDirective, TranslocoPipe, TranslocoService, provideTranslocoScope } from '@jsverse/transloco';
import { PhonePipe } from '../../utils/phone-format.util';

function fmtDuration(sec: number): string {
  const m = Math.floor(sec / 60).toString().padStart(2, '0');
  const s = (sec % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

@Component({
  selector: 'app-softphone-overlay',
  standalone: true,
  imports: [PhonePipe, CommonModule, FormsModule, TranslocoDirective, TranslocoPipe],
  providers: [provideTranslocoScope('crm')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
<ng-container *transloco="let t; prefix: 'crm'">
<!-- ── Błąd mikrofonu ────────────────────────────────────── -->
<div *ngIf="micErrorMsg"
     style="position:fixed;top:16px;left:50%;transform:translateX(-50%);z-index:10000;
            background:#dc2626;color:#fff;border-radius:10px;padding:12px 20px;
            font-size:14px;font-weight:600;max-width:360px;text-align:center;
            box-shadow:0 4px 16px rgba(0,0,0,.3)">
  <i class="ei ei-mic"></i> {{micErrorMsg}}
</div>

<!-- ── Dialog potwierdzenia ─────────────────────────────── -->
<div *ngIf="pending" class="sp-backdrop" (click)="cancelPending()">
  <div class="sp-card sp-confirm" (click)="$event.stopPropagation()">
    <div class="sp-title">{{ t('softphone.confirm.title') }}</div>
    <select *ngIf="pending.availableNumbers && pending.availableNumbers.length > 1"
            class="sp-number-input" style="margin-bottom:6px"
            [ngModel]="editNumber" (ngModelChange)="editNumber = $event">
      <option *ngFor="let n of pending.availableNumbers" [value]="n.number">{{ n.label }}</option>
    </select>
    <input class="sp-number-input" [(ngModel)]="editNumber" placeholder="+48 600 000 000" (keydown.enter)="confirm()">
    <div class="sp-row" style="gap:8px;margin-top:4px">
      <button class="sp-btn sp-btn-call" (click)="confirm()"><i class="ei ei-phone"></i> {{ t('calls.call') }}</button>
      <button class="sp-btn sp-btn-cancel" (click)="cancelPending()">{{ 'actions.cancel' | transloco }}</button>
    </div>
  </div>
</div>

<!-- ── Overlay aktywnej rozmowy / po zakończeniu ─────────── -->
<div *ngIf="call" class="sp-widget" [class.sp-widget-wide]="call.phase === 'post-call'">

  <!-- Połączenie przychodzące -->
  <ng-container *ngIf="call.phase === 'incoming'">
    <div class="sp-phase-label sp-label-incoming"><i class="ei ei-smartphone"></i> {{ t('softphone.incoming.title') }}</div>
    <div class="sp-caller">{{ call.displayName | phone }}</div>

    <!-- Spinner lookup -->
    <div *ngIf="call.contextLoading"
         style="display:flex;align-items:center;gap:4px;font-size:12px;color:var(--gray-400);margin-top:4px">
      <span class="sp-spinner"></span> {{ t('softphone.lookingUpContact') }}
    </div>

    <!-- Znaleziono Lead / Partner -->
    <button *ngIf="!call.contextLoading && call.context.entityType"
            (click)="goToEntity()"
            style="display:block;width:100%;text-align:left;background:#374151;
                   border:1px solid var(--orange-strong);border-radius:6px;padding:8px 10px;
                   margin-top:6px;cursor:pointer;color:oklch(from #4ade80 max(l, var(--text-min-l)) c h);font-size:12px;
                   font-weight:600;font-family:inherit">
      <i class="ei ei-link"></i> {{ t(call.context.entityType === 'lead' ? 'labels.sourceTypes.lead' : 'labels.sourceTypes.partner') }}: {{ call.context.companyName || call.displayName }}
    </button>

    <!-- Nie znaleziono -->
    <div *ngIf="!call.contextLoading && !call.context.entityType"
         style="font-size:12px;color:var(--gray-500);margin-top:4px">
      {{ t('softphone.incoming.unknownNumber') }}
    </div>

    <div class="sp-row" style="gap:8px;margin-top:8px">
      <button class="sp-btn sp-btn-call" [disabled]="answering" (click)="answer()">
        {{ answering ? t('softphone.incoming.answering') : t('softphone.incoming.answer') }}
      </button>
      <button class="sp-btn sp-btn-hangup" [disabled]="answering" (click)="hangup()">{{ t('softphone.incoming.reject') }}</button>
    </div>
  </ng-container>

  <!-- Dzwoni / Wybieranie / Odbieranie -->
  <ng-container *ngIf="call.phase === 'dialing' || call.phase === 'ringing'">
    <div class="sp-phase-label">
      @if (call.phase === 'ringing' && call.direction === 'inbound') { <i class="ei ei-dot" style="color:#16A34A"></i> {{ t('softphone.incoming.answering') }} } @else { @if (call.phase === 'ringing') { <i class="ei ei-bell"></i> {{ t('softphone.phases.ringing') }} } @else { <i class="ei ei-signal"></i> {{ t('softphone.phases.dialing') }} } }
    </div>
    <div class="sp-caller">{{ call.displayName | phone }}</div>
    <button class="sp-btn sp-btn-hangup" style="margin-top:8px" (click)="hangup()">{{ t('softphone.hangUp') }}</button>
  </ng-container>

  <!-- Aktywna rozmowa -->
  <ng-container *ngIf="call.phase === 'active'">
    <div class="sp-phase-label sp-label-active"><i class="ei ei-dot" style="color:#16A34A"></i> {{ t('softphone.phases.active') }}</div>
    <div class="sp-caller">{{ call.displayName | phone }}</div>

    <div *ngIf="call.contextLoading"
         style="display:flex;align-items:center;gap:4px;font-size:12px;color:var(--gray-400);margin-top:4px">
      <span class="sp-spinner"></span> {{ t('softphone.lookingUpContact') }}
    </div>
    <button *ngIf="!call.contextLoading && call.context.entityType"
            (click)="goToEntity()"
            style="display:block;width:100%;text-align:left;background:#374151;
                   border:1px solid var(--orange-strong);border-radius:6px;padding:8px 10px;
                   margin-top:6px;cursor:pointer;color:oklch(from #4ade80 max(l, var(--text-min-l)) c h);font-size:12px;
                   font-weight:600;font-family:inherit">
      <i class="ei ei-link"></i> {{ t(call.context.entityType === 'lead' ? 'labels.sourceTypes.lead' : 'labels.sourceTypes.partner') }}: {{ call.context.companyName || call.displayName }}
    </button>

    <div class="sp-duration">{{ fmtDuration(call.durationSec) }}</div>

    <!-- Wyświetlacz wpisanych cyfr DTMF -->
    <div class="sp-dtmf-display">{{ call.dtmfBuffer || '&nbsp;' }}</div>

    <!-- Klawiatura DTMF (IVR) — zawsze widoczna podczas aktywnej rozmowy -->
    <div class="sp-dtmf-grid">
      <button *ngFor="let key of dtmfKeys" class="sp-dtmf-key" (click)="sendDtmf(key)">{{ key }}</button>
    </div>

    <div class="sp-row" style="gap:8px;margin-top:8px">
      <button class="sp-btn sp-btn-mute" [class.muted]="call.muted" (click)="toggleMute()">
        @if (call.muted) { <i class="ei ei-volume-x"></i> {{ t('softphone.muted') }} } @else { <i class="ei ei-mic"></i> {{ t('softphone.mute') }} }
      </button>
      <button class="sp-btn sp-btn-hangup" (click)="hangup()">{{ t('softphone.hangUp') }}</button>
    </div>
  </ng-container>

  <!-- Call finished: saved on its own, a note is optional -->
  <ng-container *ngIf="call.phase === 'post-call'">
    <div class="sp-phase-label"><i class="ei ei-phone"></i> {{ t('softphone.postCall.title') }}</div>
    <div class="sp-caller" style="font-size:14px">
      {{ call.displayName | phone }}
      <span *ngIf="call.durationSec > 0" style="color:var(--gray-400);font-weight:400"> · {{ fmtDuration(call.durationSec) }}</span>
    </div>
    <div *ngIf="call.saveFailed" class="sp-error">{{ t('softphone.postCall.saveFailed') }}</div>
    <div *ngIf="!call.savedCall && !call.saveFailed" class="sp-status"><span class="sp-spinner"></span> {{ t('softphone.postCall.saving') }}</div>
    <ng-container *ngIf="call.savedCall as saved">
      <ng-container *ngIf="saved.lead_id || saved.partner_id; else notInCrm">
        <div class="sp-status sp-status-ok">✓ {{ t(saved.lead_id ? 'softphone.postCall.savedOnLead' : 'softphone.postCall.savedOnPartner') }}</div>
        <div class="sp-status">{{ t(saved.transcript_status === 'too_short' ? 'softphone.postCall.transcriptTooShort' : 'softphone.postCall.transcriptPending') }}</div>
        <button *ngIf="saved.transcript_status !== 'too_short'" type="button" class="sp-link" (click)="goToTranscripts()">{{ t('softphone.postCall.openTranscripts') }}</button>
        <textarea class="sp-note" [(ngModel)]="noteText" rows="3"
          [placeholder]="t('softphone.postCall.notePlaceholder')"
          [attr.aria-label]="t('softphone.postCall.notePlaceholder')"></textarea>
        <div *ngIf="noteSaveFailed" class="sp-error">{{ t('softphone.postCall.saveFailed') }}</div>
      </ng-container>
      <ng-template #notInCrm><div class="sp-status">{{ t('softphone.postCall.notInCrm') }}</div></ng-template>
    </ng-container>
    <div class="sp-row" style="gap:8px;margin-top:8px">
      <button class="sp-btn sp-btn-cancel" [disabled]="saving" (click)="closePostCall()">{{ 'actions.close' | transloco }}</button>
      <button *ngIf="call.saveFailed" class="sp-btn sp-btn-save" (click)="retrySave()">{{ t('callTranscripts.retry') }}</button>
      <button *ngIf="call.savedCall?.lead_id || call.savedCall?.partner_id" class="sp-btn sp-btn-save"
              [disabled]="saving || !noteText.trim()" (click)="saveNote()">
        {{ t(saving ? 'softphone.postCall.saving' : 'softphone.postCall.addNote') }}
      </button>
    </div>
  </ng-container>
</div>
</ng-container>
  `,
  styles: [`
.sp-backdrop {
  position: fixed; inset: 0; background: rgba(0,0,0,.35);
  display: flex; align-items: center; justify-content: center;
  z-index: 9999;
}
.sp-card {
  background: var(--surface); border-radius: 14px; padding: 24px 28px;
  box-shadow: 0 7px 29px rgba(0,0,0,0.198); min-width: 280px;
}
.sp-confirm .sp-title {
  font-size: 16px; font-weight: 700; color: var(--gray-800); margin-bottom: 14px;
}
.sp-number-input {
  width: 100%; box-sizing: border-box;
  border: 1.5px solid var(--gray-300); border-radius: 8px;
  padding: 8px 12px; font-size: 16px; outline: none;
}
.sp-number-input:focus { border-color: var(--orange-strong); }

.sp-widget {
  position: fixed; bottom: 24px; right: 24px; z-index: 9998;
  background: #1f2937; color: #f9fafb;
  border-radius: 14px; padding: 18px 20px; min-width: 240px;
  box-shadow: 0 7px 29px rgba(0,0,0,0.315);
  transition: min-width .2s ease;
}
.sp-widget-wide { min-width: 360px; }

.sp-phase-label {
  font-size: 12px; font-weight: 700; text-transform: uppercase;
  letter-spacing: .6px; color: var(--gray-400); margin-bottom: 6px;
}
.sp-label-active  { color: oklch(from #4ade80 max(l, var(--text-min-l)) c h); }
.sp-label-incoming { color: #60a5fa; }
.sp-caller {
  font-size: 16px; font-weight: 600; color: #f9fafb;
  margin-bottom: 2px;
}
.sp-duration {
  font-size: 22px; font-weight: 700; color: #f9fafb;
  font-variant-numeric: tabular-nums; margin: 4px 0;
}
.sp-row { display: flex; align-items: center; }
.sp-btn {
  flex: 1; padding: 8px 12px; border-radius: 8px;
  font-size: 14px; font-weight: 600; border: none; cursor: pointer;
  transition: opacity .15s;
}
.sp-btn:hover:not(:disabled) { opacity: .85; }
.sp-btn:disabled { opacity: .5; cursor: default; }
.sp-btn-call   { background: #22c55e; color: #fff; }
.sp-btn-hangup { background: #ef4444; color: #fff; }
.sp-btn-cancel { background: #4b5563; color: #f9fafb; }
.sp-btn-mute   { background: #374151; color: #f9fafb; }
.sp-btn-mute.muted { background: var(--orange-strong); color: #fff; }
.sp-btn-save   { background: var(--orange-strong); color: #fff; flex: 2; }
.sp-note {
  width: 100%; box-sizing: border-box; margin-top: 10px;
  background: #374151; color: #f9fafb; border: 1.5px solid #4b5563;
  border-radius: 8px; padding: 10px 12px; font-size: 14px;
  resize: vertical; outline: none; font-family: inherit; line-height: 1.5;
}
.sp-note::placeholder { color: var(--gray-500); }
.sp-note:focus { border-color: var(--orange-strong); }
.sp-note:disabled { opacity: .6; cursor: wait; }
.sp-error {
  font-size: 12px; color: #f87171; margin-top: 6px;
}
.sp-status { font-size: 12px; color: var(--gray-400); margin-top: 6px; display: flex; align-items: center; gap: 4px; }
.sp-status-ok { color: oklch(from #4ade80 max(l, var(--text-min-l)) c h); }
.sp-link {
  background: none; border: none; padding: 4px 0; cursor: pointer; font: inherit;
  font-size: 12px; font-weight: 600; color: #60a5fa; text-decoration: underline;
}
.sp-spinner {
  display: inline-block; width: 10px; height: 10px;
  border: 2px solid #4b5563; border-top-color: #9ca3af;
  border-radius: 50%; animation: sp-spin .8s linear infinite;
}
@keyframes sp-spin { to { transform: rotate(360deg); } }
.sp-dtmf-display {
  background: #111827; border: 1px solid #374151; border-radius: 6px;
  padding: 4px 10px; margin: 8px 0 4px;
  font-size: 16px; font-weight: 700; letter-spacing: 3px;
  color: #f9fafb; text-align: right; min-height: 28px;
  font-variant-numeric: tabular-nums; font-family: monospace;
}
.sp-dtmf-grid {
  display: grid; grid-template-columns: repeat(3, 1fr);
  gap: 4px; margin: 0 0 4px;
}
.sp-dtmf-key {
  background: #374151; color: #f9fafb;
  border: 1px solid #4b5563; border-radius: 8px;
  font-size: 16px; font-weight: 700; padding: 10px 0;
  cursor: pointer; font-family: inherit;
  transition: background .1s;
}
.sp-dtmf-key:hover  { background: #4b5563; }
.sp-dtmf-key:active { background: var(--orange-strong); color: #fff; }
  `],
})
export class SoftphoneOverlayComponent implements OnInit, OnDestroy {
  private pbx    = inject(PbxService);
  private crmApi = inject(CrmApiService);
  private cdr    = inject(ChangeDetectorRef);
  private router = inject(Router);
  private toast  = inject(ToastService);
  private transloco = inject(TranslocoService);

  call:      ActiveCall | null = null;
  pending:   { number: string; context: any; availableNumbers?: { label: string; number: string }[] } | null = null;
  editNumber = '';
  noteText   = '';
  saving     = false;
  noteSaveFailed = false;
  micErrorMsg = '';

  answering = false; // true między kliknięciem "Odbierz" a fazą active

  fmtDuration = fmtDuration;

  private subs = new Subscription();

  ngOnInit(): void {
    this.subs.add(this.pbx.activeCall$.subscribe(c => {
      this.call = c;

      if (!c) {
        this.noteText       = '';
        this.saving         = false;
        this.noteSaveFailed = false;
        this.answering      = false;
      } else if (c.phase === 'active') {
        this.answering = false;
      }

      this.cdr.markForCheck();
    }));

    this.subs.add(this.pbx.pendingCall$.subscribe(p => {
      this.pending = p;
      this.editNumber = p?.number ?? '';
      this.micErrorMsg = '';
      this.cdr.markForCheck();
    }));

    this.subs.add(this.pbx.micError$.subscribe(msg => {
      this.micErrorMsg = msg;
      this.cdr.markForCheck();
      setTimeout(() => { this.micErrorMsg = ''; this.cdr.markForCheck(); }, 8000);
    }));
  }

  ngOnDestroy(): void {
    this.subs.unsubscribe();
  }

  confirm(): void {
    const num = this.editNumber.trim();
    if (!num) return;
    void this.pbx.confirmCall(num, this.pending?.context ?? {});
  }

  cancelPending(): void { this.pbx.cancelPending(); }

  answer(): void {
    if (this.answering) return;
    this.answering = true;
    this.cdr.markForCheck();
    void this.pbx.answer();
  }

  hangup(): void { void this.pbx.hangup(); }

  goToEntity(): void {
    const { entityType, entityId } = this.call?.context ?? {};
    if ((entityType === 'lead' || entityType === 'partner') && entityId) this.openCard(entityType, entityId);
  }

  goToTranscripts(): void {
    const { lead_id, partner_id } = this.call?.savedCall ?? {};
    if (lead_id)         this.openCard('lead', lead_id, 'transcripts');
    else if (partner_id) this.openCard('partner', partner_id, 'transcripts');
  }

  private openCard(entityType: 'lead' | 'partner', entityId: number | string, tab?: string): void {
    const listPath = entityType === 'lead' ? '/crm/leads' : '/crm/partners';
    const openDetail = () => this.router.navigate([listPath, entityId], { queryParams: { tab } });

    // Both cards read the route only once, so going from one card straight to
    // another would keep the old one — pass through the list to get a fresh card.
    if (this.router.url.startsWith(listPath + '/')) {
      void this.router.navigateByUrl(listPath, { skipLocationChange: true }).then(openDetail);
    } else {
      void openDetail();
    }
  }

  toggleMute(): void {
    if (this.call) this.pbx.setMuted(!this.call.muted);
  }

  readonly dtmfKeys = ['1','2','3','4','5','6','7','8','9','*','0','#'];

  sendDtmf(tone: string): void {
    this.pbx.sendDtmf(tone);
  }

  closePostCall(): void { this.pbx.clearCall(); }

  retrySave(): void { this.pbx.retrySaveCallLog(); }

  saveNote(): void {
    const savedCall = this.call?.savedCall;
    const note = this.noteText.trim();
    if (!savedCall || !note || this.saving) return;

    this.saving = true;
    this.noteSaveFailed = false;
    this.crmApi.saveCallNote(savedCall.id, note).subscribe({
      next: () => {
        this.pbx.callLogged$.next();
        if (this.call?.savedCall?.id === savedCall.id) this.pbx.clearCall();
      },
      error: () => {
        // The window may already show another call.
        if (this.call?.savedCall?.id !== savedCall.id) {
          this.toast.error(this.transloco.translate('crm.softphone.postCall.saveFailed'));
          return;
        }
        this.saving = false;
        this.noteSaveFailed = true;
        this.cdr.markForCheck();
      },
    });
  }
}
