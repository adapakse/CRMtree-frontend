import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, OnInit, inject, input, signal, viewChild,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TranslocoDirective, TranslocoPipe, TranslocoService, provideTranslocoScope } from '@jsverse/transloco';
import { AuthService } from '../../core/auth/auth.service';
import { ToastService } from '../../core/services/toast.service';
import { ProjectMessage, ProjectsApiService } from '../../core/services/projects-api.service';
import { ProjectUnreadService } from '../../core/services/project-unread.service';
import { localizedApiErrorMessage } from '../../core/services/api-error.util';

// The backend has no push channel, so an open thread is refreshed by polling.
const POLL_INTERVAL_MS = 8_000;
const MAX_MESSAGE_LENGTH = 4000;
// The server lets an author correct or take back a message for 24 hours; the links disappear with it.
const CHANGE_WINDOW_MS = 24 * 60 * 60 * 1000;
// Must match the width and max-height of `.history-tip`.
const HISTORY_TIP_WIDTH_PX = 280;
const HISTORY_TIP_MAX_HEIGHT_PX = 240;

/** Chat thread of a project (taskId = null) or of a single task. */
@Component({
  selector: 'wt-project-chat',
  standalone: true,
  imports: [FormsModule, DatePipe, TranslocoDirective, TranslocoPipe],
  providers: [provideTranslocoScope('projects')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ng-container *transloco="let t; prefix: 'projects'">
      <div class="thread" #thread>
        @for (message of messages(); track message.id) {
          <div class="message" [class.own]="message.author_id === currentUserId" [class.editing]="editingId() === message.id">
            <div class="meta">
              <strong>{{ message.author_name ?? t('chat.deletedUser') }}</strong>
              <span>{{ message.created_at | date:'dd.MM.yyyy HH:mm' }}</span>
              @if (message.edited_at && !message.is_deleted) {
                @if (message.previous_versions?.length) {
                  <span class="edited-history" tabindex="0"
                        (mouseenter)="showHistory($event, message.id)" (mouseleave)="historyTip.set(null)"
                        (focus)="showHistory($event, message.id)" (blur)="historyTip.set(null)">({{ t('chat.own.editedAt', { time: (message.edited_at | date:'HH:mm') }) }})
                  </span>
                  @if (historyTip(); as tip) {
                    @if (tip.messageId === message.id) {
                    <span class="history-tip" role="tooltip" [style.left.px]="tip.left" [style.top.px]="tip.top" [style.bottom.px]="tip.bottom">
                      @for (version of message.previous_versions; track version.replaced_at) {
                        <span class="history-version">
                          <span class="history-when">{{ t('chat.own.previousVersion') }} · {{ version.written_at | date:'dd.MM.yyyy HH:mm' }}</span>
                          {{ version.body }}
                        </span>
                      }
                    </span>
                    }
                  }
                } @else { <span>({{ t('chat.own.edited') }})</span> }
              }
              @if (message.author_id === currentUserId && !message.is_deleted) {
                <span class="receipt" [class.by-all]="message.is_read_by_all" role="img"
                      [title]="receiptLabel(message)" [attr.aria-label]="receiptLabel(message)">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    @if (hasReaders(message)) {
                      <path d="M18 6 7 17l-5-5"/><path d="m22 10-7.5 7.5L13 16"/>
                    } @else {
                      <path d="M20 6 9 17l-5-5"/>
                    }
                  </svg>
                </span>
              }
            </div>
            @if (message.kind === 'review_return') {
              <div class="kind">{{ t('chat.reviewReturn') }}</div>
            }
            @if (message.is_deleted) {
              <div class="body deleted">{{ t('chat.own.deleted') }}</div>
            } @else if (editingId() === message.id) {
              <textarea #editBox class="fta" rows="2" [(ngModel)]="editDraft" [maxlength]="maxLength"></textarea>
              <div class="own-actions">
                <button type="button" class="link" (click)="editingId.set(null)">{{ t('chat.own.cancel') }}</button>
                <button type="button" class="link strong" [disabled]="!editDraft.trim()" (click)="saveEdit(message)">{{ t('chat.own.save') }}</button>
              </div>
            } @else {
              <div class="body">{{ message.body }}</div>
              @if (canChange(message)) {
                <div class="own-actions">
                  @if (deletingId() === message.id) {
                    <span>{{ t('chat.own.confirmDelete') }}</span>
                    <button type="button" class="link" (click)="deletingId.set(null)">{{ t('chat.own.cancel') }}</button>
                    <button type="button" class="link danger" (click)="deleteMessage(message)">{{ t('chat.own.delete') }}</button>
                  } @else {
                    <button type="button" class="link" (click)="startEdit(message)">{{ t('chat.own.edit') }}</button>
                    <button type="button" class="link danger" (click)="deletingId.set(message.id)">{{ t('chat.own.delete') }}</button>
                  }
                </div>
              }
            }
          </div>
        } @empty {
          <div class="empty">{{ isLoading() ? ('states.loading' | transloco) : t('chat.empty') }}</div>
        }
      </div>

      @if (canPost()) {
        <div class="composer">
          <textarea class="fta" rows="2" [(ngModel)]="draft" [maxlength]="maxLength" [placeholder]="t('chat.placeholder')"
                    (keydown.enter)="sendOnEnter($event)" [class.fi-err]="isEmptySubmitted && !draft.trim()"></textarea>
          <button class="btn btn-p btn-sm" [disabled]="isSending()" (click)="send()">{{ t('chat.send') }}</button>
        </div>
        @if (isEmptySubmitted && !draft.trim()) { <span class="ferr" role="alert">{{ t('chat.errors.empty') }}</span> }
        <div class="hint">{{ t('chat.hint') }}</div>
      }
    </ng-container>
  `,
  styles: [`
    :host { display:flex; flex-direction:column; gap:8px; flex-shrink:0; }
    .thread { display:flex; flex-direction:column; gap:8px; overflow-y:auto; max-height:420px; padding:4px 2px; flex-shrink:0; }
    .message { flex-shrink:0; }
    .message { align-self:flex-start; max-width:80%; background:var(--gray-100); border-radius:10px; padding:8px 12px; }
    .message.own { align-self:flex-end; background:var(--orange-pale); }
    /* The bubble is as narrow as its text; while it is corrected it takes its full width, so the box is not cramped. */
    .message.editing { width:100%; }
    .meta { display:flex; flex-wrap:wrap; gap:0 8px; font-size:12px; color:var(--gray-500); margin-bottom:2px; }
    /* The name, the date and the "edited" mark never break in the middle; a narrow bubble moves a whole one to the next line. */
    .meta > * { white-space:nowrap; }
    .meta strong { color:var(--gray-700); }
    .kind { font-size:12px; font-weight:700; color:#92400E; margin-bottom:2px; }
    .receipt { display:inline-flex; align-items:center; margin-left:auto; color:var(--gray-500); }
    .receipt.by-all { color:var(--orange-text); }
    .receipt svg { width:16px; height:16px; }
    .body { font-size:14px; color:var(--gray-800); white-space:pre-wrap; overflow-wrap:anywhere; }
    .body.deleted { font-style:italic; color:var(--gray-500); }
    /* For whoever manages the project the "edited" mark opens what the message said before. */
    .edited-history { text-decoration:underline dotted; cursor:help; }
    /* Fixed to the window: inside the scrolling thread it would be cut off at the thread's edge. */
    .history-tip { position:fixed; z-index:400; display:flex; flex-direction:column; gap:8px; width:280px; max-height:240px; overflow:auto; padding:8px 10px; border-radius:8px; background:var(--gray-900, #1F2933); color:#fff; font-size:12px; white-space:normal; box-shadow:0 8px 24px rgba(0,0,0,.2); pointer-events:none; }
    .history-version { display:block; overflow-wrap:anywhere; }
    .history-when { display:block; color:#CBD5E1; font-weight:600; }
    .own-actions { display:flex; justify-content:flex-end; align-items:center; gap:12px; margin-top:4px; font-size:12px; color:var(--gray-600); }
    .link { border:none; background:none; padding:0; font:inherit; font-weight:600; color:var(--gray-600); cursor:pointer; }
    .link:hover { text-decoration:underline; }
    .link.strong { color:#257A40; }
    .link.danger { color:#B91C1C; }
    .link:disabled { opacity:.5; cursor:default; }
    .empty { font-size:14px; color:var(--gray-400); padding:12px 0; }
    .composer { display:flex; gap:8px; align-items:flex-end; margin-top:8px; }
    .composer textarea { min-height:44px; }
    .hint { font-size:12px; color:var(--gray-400); }
  `],
})
export class ProjectChatComponent implements OnInit {
  private readonly api = inject(ProjectsApiService);
  private readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);
  private readonly transloco = inject(TranslocoService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly unread = inject(ProjectUnreadService);

  readonly projectId = input.required<string>();
  readonly taskId = input<string | null>(null);
  readonly canPost = input(true);

  readonly messages = signal<ProjectMessage[]>([]);
  readonly isLoading = signal(true);
  readonly isSending = signal(false);
  readonly maxLength = MAX_MESSAGE_LENGTH;
  readonly currentUserId = this.auth.user()?.id;
  private readonly thread = viewChild<ElementRef<HTMLElement>>('thread');
  private readonly editBox = viewChild<ElementRef<HTMLTextAreaElement>>('editBox');

  draft = '';
  editDraft = '';
  readonly editingId = signal<string | null>(null);
  readonly deletingId = signal<string | null>(null);
  /** Where the earlier wording of a corrected message is shown: under its "edited" mark, or above it near the window's bottom. */
  readonly historyTip = signal<{ messageId: string; left: number; top: number | null; bottom: number | null } | null>(null);
  private lastReadMessageId: string | null = null;
  /** Grows with every own change the server confirmed; a refresh that started before one is dropped, it may hold the old state. */
  private confirmedChanges = 0;

  ngOnInit(): void {
    this.loadMessages();
    const timer = setInterval(() => this.loadMessages(), POLL_INTERVAL_MS);
    this.destroyRef.onDestroy(() => clearInterval(timer));
  }

  isEmptySubmitted = false;

  hasReaders(message: ProjectMessage): boolean {
    return (message.read_by?.length ?? 0) > 0;
  }

  /** One tick: sent. Two ticks: somebody has read it; in colour once everyone has. */
  receiptLabel(message: ProjectMessage): string {
    if (!this.hasReaders(message)) return this.transloco.translate('projects.chat.read.sent');
    const names = message.read_by!
      .map(reader => reader.display_name ?? this.transloco.translate('projects.chat.deletedUser'))
      .join(', ');
    return this.transloco.translate(
      message.is_read_by_all ? 'projects.chat.read.readByAll' : 'projects.chat.read.readBy', { names },
    );
  }

  /** Own messages only, while the project takes messages; the comment of a returned task is a record. */
  canChange(message: ProjectMessage): boolean {
    return this.canPost() && message.author_id === this.currentUserId && !message.is_deleted && !message.kind
      && Date.now() - new Date(message.created_at).getTime() < CHANGE_WINDOW_MS;
  }

  showHistory(event: Event, messageId: string): void {
    const mark = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const left = Math.max(8, Math.min(mark.left, window.innerWidth - HISTORY_TIP_WIDTH_PX - 8));
    const hasRoomBelow = window.innerHeight - mark.bottom > HISTORY_TIP_MAX_HEIGHT_PX + 8;
    this.historyTip.set(hasRoomBelow
      ? { messageId, left, top: mark.bottom + 4, bottom: null }
      : { messageId, left, top: null, bottom: window.innerHeight - mark.top + 4 });
  }

  startEdit(message: ProjectMessage): void {
    this.editDraft = message.body;
    this.deletingId.set(null);
    this.editingId.set(message.id);
    // The box exists only after the next render.
    setTimeout(() => this.editBox()?.nativeElement.focus());
  }

  saveEdit(message: ProjectMessage): void {
    const body = this.editDraft.trim();
    if (!body) return;
    this.api.editMessage(this.projectId(), message.id, body).subscribe({
      next: saved => {
        this.confirmedChanges++;
        this.editingId.set(null);
        this.replaceMessage(message.id, { body: saved.body, edited_at: saved.edited_at });
      },
      error: err => this.toast.error(
        localizedApiErrorMessage(err?.error?.error, this.transloco) ?? this.transloco.translate('projects.chat.own.editFailed')),
    });
  }

  deleteMessage(message: ProjectMessage): void {
    this.api.deleteMessage(this.projectId(), message.id).subscribe({
      next: () => {
        this.confirmedChanges++;
        this.deletingId.set(null);
        this.replaceMessage(message.id, { body: '', is_deleted: true });
      },
      error: err => this.toast.error(
        localizedApiErrorMessage(err?.error?.error, this.transloco) ?? this.transloco.translate('projects.chat.own.deleteFailed')),
    });
  }

  private replaceMessage(messageId: string, changes: Partial<ProjectMessage>): void {
    this.messages.update(messages => messages.map(message => (message.id === messageId ? { ...message, ...changes } : message)));
  }

  sendOnEnter(event: Event): void {
    if ((event as KeyboardEvent).shiftKey) return;
    event.preventDefault();
    this.send();
  }

  send(): void {
    const body = this.draft.trim();
    if (this.isSending()) return;
    if (!body) {
      this.isEmptySubmitted = true;
      return;
    }
    this.isEmptySubmitted = false;
    this.isSending.set(true);
    this.api.postMessage(this.projectId(), this.taskId(), body).subscribe({
      next: message => {
        this.confirmedChanges++;
        this.draft = '';
        this.isSending.set(false);
        this.messages.update(messages => [...messages, message]);
        // The server counts the thread as read by its author up to this message.
        this.lastReadMessageId = message.id;
        this.scrollToNewest();
      },
      error: err => {
        this.isSending.set(false);
        this.toast.error(localizedApiErrorMessage(err?.error?.error, this.transloco) ?? this.transloco.translate('projects.chat.sendFailed'));
      },
    });
  }

  private loadMessages(): void {
    const changesAtStart = this.confirmedChanges;
    this.api.listMessages(this.projectId(), this.taskId()).subscribe({
      next: messages => {
        if (changesAtStart !== this.confirmedChanges) return;
        const hasNewMessages = messages.length !== this.messages().length;
        this.messages.set(messages);
        this.isLoading.set(false);
        if (hasNewMessages) this.scrollToNewest();
        this.markShownMessagesRead(messages);
      },
      // A failed background refresh is not worth a toast every few seconds.
      error: () => this.isLoading.set(false),
    });
  }

  // An open thread on a visible page counts as read up to its newest message.
  private markShownMessagesRead(messages: ProjectMessage[]): void {
    const newest = messages.at(-1);
    if (!newest || newest.id === this.lastReadMessageId || document.visibilityState !== 'visible') return;
    this.api.markMessagesRead(this.projectId(), this.taskId(), newest.id).subscribe({
      next: () => {
        this.lastReadMessageId = newest.id;
        this.unread.refresh();
      },
      // Not marked: the next refresh of the thread tries again.
      error: () => undefined,
    });
  }

  private scrollToNewest(): void {
    // Deferred so the new message is rendered before measuring the scroll height.
    setTimeout(() => {
      const element = this.thread()?.nativeElement;
      if (element) element.scrollTop = element.scrollHeight;
    });
  }
}
