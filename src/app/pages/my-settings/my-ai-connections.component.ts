import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../../environments/environment';
import { ToastService } from '../../core/services/toast.service';
import { TranslocoDirective, TranslocoPipe, TranslocoService, provideTranslocoScope } from '@jsverse/transloco';
import { ConfirmService } from '../../core/services/confirm.service';

interface AiConnection {
  id: string;
  client_name: string;
  created_at: string;
  last_used_at: string | null;
}

// AI apps (Claude, ChatGPT) the user let read the CRM through /api/mcp —
// disconnecting cuts the app off at once (the backend revokes the connection).
@Component({
  selector: 'wt-my-ai-connections',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, TranslocoDirective, TranslocoPipe],
  providers: [provideTranslocoScope('account')],
  template: `
    <div class="card connections-card" *transloco="let t; prefix: 'account'">
      <h2><i class="ei ei-bot"></i> {{ t('myAiConnections.title') }}</h2>
      <p class="hint">{{ t('myAiConnections.hint') }}</p>
      @if (loading()) {
        <p class="hint">{{ 'states.loading' | transloco }}</p>
      } @else if (connections().length === 0) {
        <p class="empty">{{ t('myAiConnections.empty') }}</p>
      } @else {
        <ul class="connection-list">
          @for (c of connections(); track c.id) {
            <li class="connection-row">
              <div class="connection-info">
                <span class="connection-name">{{ c.client_name }}</span>
                <span class="connection-meta">
                  {{ t('myAiConnections.connectedSince', { date: (c.created_at | date:'d MMM y') }) }} ·
                  @if (c.last_used_at) { {{ t('myAiConnections.lastUsed', { date: (c.last_used_at | date:'d MMM y, HH:mm') }) }} }
                  @else { {{ t('myAiConnections.neverUsed') }} }
                </span>
              </div>
              <button type="button" class="btn btn-d btn-sm" (click)="disconnect(c)" [disabled]="disconnecting() === c.id">
                @if (disconnecting() === c.id) { {{ t('myAiConnections.disconnecting') }} } @else { {{ t('myAiConnections.disconnect') }} }
              </button>
            </li>
          }
        </ul>
      }
    </div>
  `,
  styles: [`
    .connections-card { padding: 24px; }
    h2 { font-family: 'Sora', sans-serif; font-size: 16px; font-weight: 700; color: var(--gray-800); margin: 0 0 4px; display: flex; align-items: center; gap: 8px; }
    .hint { font-size: 12px; color: var(--gray-500); margin: 0 0 20px; line-height: 1.5; }
    .empty { font-size: 14px; color: var(--gray-500); margin: 0; }
    .connection-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
    .connection-row {
      display: flex; align-items: center; gap: 12px; flex-wrap: wrap;
      background: var(--gray-50); border-radius: 12px; padding: 12px 16px;
    }
    .connection-info { display: flex; flex-direction: column; flex: 1; min-width: 0; }
    .connection-name { font-size: 14px; font-weight: 600; color: var(--gray-800); }
    .connection-meta { font-size: 12px; color: var(--gray-500); }
  `],
})
export class MyAiConnectionsComponent implements OnInit {
  private http = inject(HttpClient);
  private readonly confirmDialog = inject(ConfirmService);
  private toast = inject(ToastService);
  private transloco = inject(TranslocoService);
  private readonly api = `${environment.apiUrl}/oauth/connections`;

  readonly connections = signal<AiConnection[]>([]);
  readonly loading = signal(true);
  readonly disconnecting = signal<string | null>(null);

  ngOnInit(): void {
    this.http.get<AiConnection[]>(this.api).subscribe({
      next: (list) => { this.connections.set(list); this.loading.set(false); },
      error: () => this.loading.set(false),
    });
  }

  disconnect(connection: AiConnection): void {
    const name = connection.client_name;
    this.confirmDialog.ask(this.transloco.translate('account.myAiConnections.disconnectConfirm', { name }), { danger: true }).then(ok => {
      if (!ok) return;
      this.disconnecting.set(connection.id);
      this.http.delete<void>(`${this.api}/${encodeURIComponent(connection.id)}`).subscribe({
        next: () => {
          this.connections.update((list) => list.filter((c) => c.id !== connection.id));
          this.disconnecting.set(null);
          this.toast.success(this.transloco.translate('account.myAiConnections.disconnected', { name }));
        },
        error: () => {
          this.disconnecting.set(null);
          this.toast.error(this.transloco.translate('account.myAiConnections.disconnectFailed'));
        },
      });
    });
  }
}
