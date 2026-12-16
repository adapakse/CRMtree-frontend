import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, OnInit, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoDirective, TranslocoService, provideTranslocoScope } from '@jsverse/transloco';
import { CrmApiService, EmailStatus } from '../../../core/services/crm-api.service';
import { EmailOauthListenerService } from '../../../core/services/email-oauth-listener.service';
import {
  MailboxApiService, MailboxMessage, MailboxMessageContent, MailboxView,
} from '../../../core/services/mailbox-api.service';
import { ToastService } from '../../../core/services/toast.service';
import { describeHttpError } from '../../../core/services/http-error-message';
import { ListParams, ListQueryState, PagedResult, createListLoader } from '../../../shared/list/list-query';
import { ListPagerComponent } from '../../../shared/list/list-pager.component';
import { CrmInboxCreateLeadComponent } from './crm-inbox-create-lead.component';
import { CrmInboxLinkComponent } from './crm-inbox-link.component';
import { CrmInboxBlocklistComponent } from './crm-inbox-blocklist.component';
import { INBOX_SHARED_STYLES } from './inbox.styles';

type MailboxState = 'loading' | 'notConfigured' | 'notConnected' | 'ready';
type Dialog = 'createLead' | 'link' | 'blocklist' | 'disconnect' | null;

const VIEWS: MailboxView[] = ['all', 'unknown', 'linked'];
const SEARCH_DEBOUNCE_MS = 300;
// The message opened in the preview is part of the address, not a list filter.
const SCREEN_PARAMS = ['message'];

/**
 * Inbox: the signed-in person's own mailbox inside CRM. Incoming mail from
 * senders CRM does not know yet becomes a lead in one click; nobody else —
 * the tenant admin included — can open this mailbox.
 */
@Component({
  selector: 'wt-crm-inbox',
  standalone: true,
  imports: [DatePipe, RouterLink, TranslocoDirective, ListPagerComponent, CrmInboxCreateLeadComponent, CrmInboxLinkComponent,
            CrmInboxBlocklistComponent],
  providers: [EmailOauthListenerService, provideTranslocoScope('inbox')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
<div class="ib-page" *transloco="let t; prefix: 'inbox'">
  <div class="ib-top">
    <div>
      <h1>{{ t('page.title') }}</h1>
      <p class="ib-sub">{{ t('page.subtitle') }}</p>
    </div>
    @if (state() === 'ready') {
      <div class="ib-top-actions">
        @if (isConnected()) {
          <button class="btn btn-g ib-disconnect" (click)="dialog.set('disconnect')"><i class="ei ei-x-circle"></i> {{ t('page.disconnect') }}</button>
        }
        <button class="btn btn-g" (click)="dialog.set('blocklist')"><i class="ei ei-ban"></i> {{ t('page.blocklist') }}</button>
      </div>
    }
  </div>

  @switch (state()) {
    @case ('loading') { <div class="card empty-state">{{ t('page.loading') }}</div> }
    @case ('notConfigured') {
      <div class="card empty-state ib-empty">
        <span class="empty-tile"><i class="ei ei-mail"></i></span>
        <div class="empty-title">{{ t('connect.notConfiguredTitle') }}</div>
        <span>{{ t('connect.notConfiguredBody') }}</span>
      </div>
    }
    @case ('notConnected') {
      <div class="card empty-state ib-empty">
        <span class="empty-tile"><i class="ei ei-mail"></i></span>
        <div class="empty-title">{{ t('connect.title') }}</div>
        <span>{{ t('connect.body') }}</span>
        <span class="ib-muted">{{ t('connect.privacy') }}</span>
        <button class="btn btn-p" (click)="connectMailbox()"><i class="ei ei-link"></i> {{ t('connect.button') }}</button>
      </div>
    }
    @case ('ready') {
      <div class="ib-bar">
        <div class="tabs seg" role="group" [attr.aria-label]="t('page.views')">
          @for (option of views; track option) {
            <button class="tab-btn" [class.active]="view() === option" (click)="setView(option)">
              {{ t('views.' + option) }}
              @if (option === 'unknown' && api.unknownTotal()) { <span class="ib-cnt">{{ api.unknownTotal() }}</span> }
            </button>
          }
        </div>
        <input type="search" class="srch" maxlength="200" [placeholder]="t('page.search')" [attr.aria-label]="t('page.search')"
               [value]="query.value('q')" (input)="onSearch($any($event.target).value)">
      </div>

      <div class="ib-grid" [class.has-open]="!!openId()">
        <div class="ib-list-col">
          @if (!messages().length) {
            <div class="card empty-state ib-empty">
              @if (loader.isLoading()) {
                <div>{{ t('page.loading') }}</div>
              } @else if (query.value('q')) {
                <span class="empty-tile"><i class="ei ei-search"></i></span>
                <div class="empty-title">{{ t('list.noMatch') }}</div>
                <button class="btn btn-g" (click)="onSearch('')">{{ t('list.clearSearch') }}</button>
              } @else {
                <span class="empty-tile"><i class="ei ei-inbox"></i></span>
                <div class="empty-title">{{ t('list.empty.' + view()) }}</div>
                <span>{{ t('list.emptyHint') }}</span>
              }
            </div>
          } @else {
            <div class="card ib-list" #list [class.is-loading]="loader.isLoading()">
              @for (message of messages(); track message.id) {
                <button class="ib-row" [class.is-open]="openId() === message.id" [class.is-unread]="!message.is_read"
                        (click)="open(message.id)">
                  <span class="ib-row-top">
                    <span class="ib-from">{{ message.from_name || message.from_email }}</span>
                    <span class="ib-date">{{ message.received_at | date:'d.MM.yyyy HH:mm' }}</span>
                  </span>
                  <span class="ib-subject">{{ message.subject || t('list.noSubject') }}</span>
                  <span class="ib-snippet">{{ message.snippet }}</span>
                  <span class="ib-tags">
                    @if (message.has_attachments) { <i class="ei ei-paperclip" [attr.aria-label]="t('list.hasAttachments')"></i> }
                    @switch (message.classification) {
                      @case ('matched') { <span class="pill ib-pill-linked">{{ linkedLabel(message) }}</span> }
                      @case ('unknown') { <span class="pill ib-pill-unknown">{{ t('status.unknown') }}</span> }
                      @default { <span class="pill pill-neutral">{{ t('status.' + message.classification) }}</span> }
                    }
                  </span>
                </button>
              }
            </div>
            <wt-list-pager [query]="query" [total]="total()" />
          }
        </div>

        <div class="ib-preview-col">
          @if (!openId()) {
            <div class="card empty-state ib-empty ib-preview-empty">
              <span class="empty-tile"><i class="ei ei-mail"></i></span>
              <div class="empty-title">{{ t('preview.pick') }}</div>
            </div>
          } @else {
            <div class="card ib-preview">
              <button class="btn-quiet ib-back" (click)="close()">← {{ t('preview.back') }}</button>
              @if (isContentLoading()) {
                <div class="ib-muted">{{ t('page.loading') }}</div>
              } @else if (contentError()) {
                <div class="ib-note" role="alert"><i class="ei ei-warn"></i> <span>{{ contentError() }}</span></div>
              } @else if (content(); as message) {
                <h2 class="ib-title">{{ message.subject || t('list.noSubject') }}</h2>
                <div class="ib-meta">
                  <b>{{ message.from_name || message.from_email }}</b>
                  @if (message.from_name) { <span class="ib-muted">{{ message.from_email }}</span> }
                  <span class="ib-muted">{{ message.received_at | date:'d.MM.yyyy HH:mm' }}</span>
                </div>

                <div class="ib-sender">
                  @if (message.classification === 'matched') {
                    <i class="ei ei-link"></i>
                    @if (message.is_linked_record_hidden) {
                      <span>{{ t('preview.linkedHidden') }}</span>
                    } @else if (message.lead_id) {
                      <span>{{ t('preview.linkedLead') }} <a [routerLink]="['/crm/leads', message.lead_id]">{{ message.lead_company }}</a></span>
                    } @else {
                      <span>{{ t('preview.linkedPartner') }} <a [routerLink]="['/crm/partners', message.partner_id]">{{ message.partner_company }}</a></span>
                    }
                  } @else {
                    <span class="ib-sender-text">{{ t('preview.notInCrm.' + message.classification) }}</span>
                    <span class="ib-actions">
                      <button class="btn btn-p btn-sm" (click)="dialog.set('createLead')"><i class="ei ei-plus"></i> {{ t('actions.createLead') }}</button>
                      <button class="btn btn-g btn-sm" (click)="dialog.set('link')"><i class="ei ei-link"></i> {{ t('actions.link') }}</button>
                      <span class="ib-menu-wrap">
                        <button class="btn btn-g btn-sm" [attr.aria-expanded]="isIgnoreMenuOpen()" (click)="isIgnoreMenuOpen.set(!isIgnoreMenuOpen())">
                          <i class="ei ei-ban"></i> {{ t('actions.ignore') }}</button>
                        @if (isIgnoreMenuOpen()) {
                          <span class="ib-menu" role="menu">
                            @if (message.classification === 'unknown') {
                              <button role="menuitem" (click)="dismiss(message)">{{ t('actions.ignoreMessage') }}</button>
                            }
                            <button role="menuitem" (click)="block(message.from_email)">{{ t('actions.blockAddress', { address: message.from_email }) }}</button>
                            <button role="menuitem" (click)="block(domainOf(message.from_email))">{{ t('actions.blockDomain', { domain: domainOf(message.from_email) }) }}</button>
                          </span>
                        }
                      </span>
                    </span>
                  }
                </div>

                @if (message.attachments.length) {
                  <div class="ib-attachments">
                    @for (attachment of message.attachments; track $index) {
                      <span class="pill pill-neutral"><i class="ei ei-paperclip"></i> {{ attachment.filename }}</span>
                    }
                  </div>
                }
                <div class="ib-body" [innerHTML]="message.body"></div>
                @if (message.quoted_body) {
                  <details class="ib-quoted">
                    <summary>{{ t('preview.showQuoted') }}</summary>
                    <div class="ib-body" [innerHTML]="message.quoted_body"></div>
                  </details>
                }
              }
            </div>
          }
        </div>
      </div>
    }
  }

  @if (content(); as message) {
    @if (dialog() === 'createLead') {
      <wt-crm-inbox-create-lead [message]="message" (closed)="dialog.set(null)" (created)="onLinked()" (linkRequested)="dialog.set('link')" />
    }
    @if (dialog() === 'link') {
      <wt-crm-inbox-link [message]="message" (closed)="dialog.set(null)" (linked)="onLinked()" />
    }
  }
  @if (dialog() === 'blocklist') {
    <wt-crm-inbox-blocklist (closed)="dialog.set(null)" (changed)="loader.reload()" />
  }
  @if (dialog() === 'disconnect') {
    <div class="ib-overlay is-centered" (click)="dialog.set(null)">
      <div class="ib-dialog" role="dialog" aria-modal="true" aria-labelledby="ib-disconnect-title" (click)="$event.stopPropagation()">
        <div class="ib-panel-hdr">
          <h2 id="ib-disconnect-title">{{ t('disconnect.title') }}</h2>
          <button class="ib-close" [attr.aria-label]="t('actions.close')" (click)="dialog.set(null)">✕</button>
        </div>
        <div class="ib-panel-body"><p class="ib-disconnect-text">{{ t('disconnect.body') }}</p></div>
        <div class="ib-panel-ftr">
          <button class="btn btn-g" (click)="dialog.set(null)">{{ t('actions.cancel') }}</button>
          <button class="btn btn-d" (click)="disconnectMailbox()">{{ t('disconnect.confirm') }}</button>
        </div>
      </div>
    </div>
  }
</div>
  `,
  styles: [INBOX_SHARED_STYLES, `
    :host { display: block; }
    .ib-page { display: grid; gap: 16px; padding: 24px; min-width: 0; }
    .ib-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
    h1 { margin: 0; font-size: 20px; font-weight: 600; color: var(--gray-900); }
    .ib-sub { margin: 4px 0 0; font-size: 14px; color: var(--gray-500); }
    .ib-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
    .ib-bar .tab-btn { white-space: nowrap; }
    .ib-cnt { margin-left: 4px; padding: 0 6px; border-radius: 999px; font-size: 12px; background: var(--count-badge-bg);
              color: var(--count-badge-text); border: 1px solid var(--count-badge-border); }
    .ib-grid { display: grid; grid-template-columns: minmax(280px, 400px) minmax(0, 1fr); gap: 16px; align-items: start; }
    .ib-list-col { display: grid; gap: 12px; min-width: 0; }
    .ib-preview-col { min-width: 0; }
    .ib-empty { display: flex; flex-direction: column; align-items: center; gap: 8px; text-align: center; }
    .ib-empty .empty-tile, .ib-empty .empty-title { margin-bottom: 0; }
    .ib-top-actions { display: flex; flex-wrap: wrap; gap: 8px; }
    .ib-disconnect-text { margin: 0; font-size: 14px; line-height: 1.5; color: var(--gray-700); }
    .ib-list { padding: 0; overflow: hidden; }
    .ib-list.is-loading { opacity: .6; }
    .ib-row { display: grid; gap: 2px; width: 100%; text-align: left; padding: 12px 16px; border: 0; border-bottom: 1px solid var(--gray-100);
              background: none; cursor: pointer; font-family: inherit; color: var(--gray-700); }
    .ib-row:last-child { border-bottom: 0; }
    .ib-row:hover { background: var(--gray-50); }
    .ib-row.is-open { background: var(--orange-pale); }
    .ib-row-top { display: flex; justify-content: space-between; gap: 8px; }
    .ib-from { font-size: 14px; color: var(--gray-900); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ib-row.is-unread .ib-from, .ib-row.is-unread .ib-subject { font-weight: 600; }
    .ib-date { font-size: 12px; color: var(--gray-500); white-space: nowrap; }
    .ib-subject { font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ib-snippet { font-size: 12px; color: var(--gray-500); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ib-tags { display: flex; align-items: center; gap: 6px; margin-top: 4px; font-size: 12px; color: var(--gray-500); min-width: 0; }
    .ib-tags .pill { display: inline-block; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ib-pill-unknown { background: color-mix(in srgb, #FEF3C7 var(--tint-mix), var(--surface)); color: oklch(from #B45309 max(l, var(--text-min-l)) c h); }
    .ib-pill-linked { background: color-mix(in srgb, #F0FDF4 var(--tint-mix), var(--surface)); color: oklch(from #15803D max(l, var(--text-min-l)) c h); }
    .ib-preview { display: grid; gap: 12px; padding: 20px; min-width: 0; }
    .ib-preview-empty { min-height: 240px; justify-content: center; }
    .ib-back { display: none; justify-self: start; }
    .ib-title { margin: 0; font-size: 16px; font-weight: 600; color: var(--gray-900); overflow-wrap: anywhere; }
    .ib-meta { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; font-size: 14px; color: var(--gray-800); }
    .ib-sender { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; padding: 10px 14px; border-radius: 10px; font-size: 14px;
                 background: var(--gray-50); border: 1px solid var(--gray-200); color: var(--gray-700); }
    .ib-sender a { color: var(--orange); font-weight: 600; }
    .ib-sender-text { flex: 1 1 200px; }
    .ib-actions { display: flex; flex-wrap: wrap; gap: 8px; }
    .ib-menu-wrap { position: relative; display: inline-flex; }
    .ib-menu { position: absolute; top: calc(100% + 4px); right: 0; z-index: 20; min-width: 240px; display: grid; padding: 4px;
               background: var(--surface); border: 1px solid var(--gray-200); border-radius: 10px; box-shadow: var(--shadow); }
    .ib-menu button { border: 0; background: none; text-align: left; padding: 8px 10px; border-radius: 8px; font: inherit; font-size: 14px;
                      color: var(--gray-800); cursor: pointer; overflow-wrap: anywhere; }
    .ib-menu button:hover { background: var(--gray-50); }
    .ib-attachments { display: flex; flex-wrap: wrap; gap: 6px; }
    .ib-body { max-width: 720px; font-size: 14px; line-height: 1.6; color: var(--gray-800); overflow-x: auto; overflow-wrap: anywhere; }
    /* Mail markup arrives without the sender's styles; these rules keep what is left readable. */
    :host ::ng-deep .ib-body :is(table, tbody, tr, td, th, center, div, p, h1, h2, h3, h4) { text-align: left; }
    :host ::ng-deep .ib-body table { width: auto; max-width: 100%; margin-left: 0; margin-right: 0; border-collapse: collapse; }
    :host ::ng-deep .ib-body td, :host ::ng-deep .ib-body th { padding: 0; vertical-align: top; }
    :host ::ng-deep .ib-body p { margin: 0 0 12px; }
    :host ::ng-deep .ib-body div + div { margin-top: 4px; }
    :host ::ng-deep .ib-body a { color: var(--orange); }
    :host ::ng-deep .ib-body img { max-width: 100%; height: auto; }
    @media (min-width: 1280px) {
      .ib-list { max-height: calc(100dvh - 296px); min-height: 240px; overflow-y: auto; }
      .ib-preview { max-height: calc(100dvh - 236px); overflow-y: auto; align-content: start; }
    }
    .ib-quoted summary { cursor: pointer; font-size: 12px; color: var(--gray-500); }
    @media (max-width: 1279px) {
      .ib-grid { grid-template-columns: minmax(0, 1fr); }
      .ib-grid.has-open .ib-list-col { display: none; }
      .ib-grid:not(.has-open) .ib-preview-col { display: none; }
      .ib-back { display: inline-flex; }
    }
    @media (max-width: 767px) {
      .ib-page { padding: 16px; }
      .ib-bar .srch { width: 100%; }
      .ib-top-actions, .ib-top-actions .btn { width: 100%; }
      .ib-top-actions .btn { justify-content: center; }
      .ib-actions, .ib-actions .btn, .ib-menu-wrap { width: 100%; }
      .ib-actions .btn { justify-content: center; }
      .ib-menu { left: 0; right: 0; }
    }
  `],
})
export class CrmInboxComponent implements OnInit {
  readonly api = inject(MailboxApiService);
  private readonly crmApi = inject(CrmApiService);
  private readonly oauthListener = inject(EmailOauthListenerService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly transloco = inject(TranslocoService);
  private readonly destroyRef = inject(DestroyRef);

  readonly views = VIEWS;
  readonly state = signal<MailboxState>('loading');
  readonly query = new ListQueryState();
  readonly view = computed<MailboxView>(() => (VIEWS.find(option => option === this.query.value('view')) ?? 'all'));

  readonly loader = createListLoader<PagedResult<MailboxMessage>>(
    computed(() => (this.state() === 'ready' ? this.query.params() : null)),
    params => this.api.listMessages(this.toApiQuery(params)),
    error => this.toast.error(describeHttpError(error, this.transloco)),
  );
  readonly messages = computed(() => this.loader.result()?.items ?? []);
  readonly total = computed(() => this.loader.result()?.total ?? 0);

  readonly openId = signal<string | null>(null);
  readonly content = signal<MailboxMessageContent | null>(null);
  readonly isContentLoading = signal(false);
  readonly contentError = signal<string | null>(null);
  readonly dialog = signal<Dialog>(null);
  readonly isIgnoreMenuOpen = signal(false);
  /** False in training mode, where the Inbox works without a connected mailbox. */
  readonly isConnected = signal(false);
  private readonly listElement = viewChild<ElementRef<HTMLElement>>('list');

  private searchTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.query.restore(this.route.snapshot.queryParamMap, SCREEN_PARAMS);
    this.openId.set(this.route.snapshot.queryParamMap.get('message'));
    effect(() => {
      const queryParams: ListParams = { ...this.query.queryParams() };
      const openId = this.openId();
      if (openId) queryParams['message'] = openId;
      untracked(() => this.router.navigate([], { relativeTo: this.route, queryParams, replaceUrl: true }));
    });
    effect(() => {
      this.query.page();
      untracked(() => this.listElement()?.nativeElement.scrollTo({ top: 0 }));
    });
    this.destroyRef.onDestroy(() => { if (this.searchTimer) clearTimeout(this.searchTimer); });
  }

  ngOnInit(): void {
    this.loadStatus();
    this.oauthListener.result$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(status => {
      // 'recheck' = back on this tab after the OAuth popup (its signal may not arrive across subdomains).
      // Once the mailbox is connected, stop rechecking and do not reload the open message.
      if (status === 'recheck' && this.isConnected()) { this.oauthListener.disarm(); return; }
      if (status === 'connected' || status === 'recheck') this.loadStatus();
    });
  }

  setView(view: MailboxView): void {
    this.query.setValue('view', view === 'all' ? '' : view);
  }

  onSearch(text: string): void {
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.query.setValue('q', text.trim()), text ? SEARCH_DEBOUNCE_MS : 0);
  }

  open(messageId: string): void {
    this.openId.set(messageId);
    this.loadContent(messageId);
  }

  close(): void {
    this.openId.set(null);
    this.content.set(null);
    this.contentError.set(null);
    this.isIgnoreMenuOpen.set(false);
  }

  connectMailbox(): void {
    this.crmApi.getMyEmailOauthUrl().subscribe({
      next: ({ url }) => { this.oauthListener.arm(); window.open(url, 'mailbox-oauth', 'width=520,height=650'); },
      error: error => this.toast.error(describeHttpError(error, this.transloco)),
    });
  }

  disconnectMailbox(): void {
    this.dialog.set(null);
    this.crmApi.disconnectMyEmail().subscribe({
      next: () => {
        this.toast.success(this.transloco.translate('inbox.toast.disconnected'));
        this.close();
        this.loadStatus();
        this.api.refreshCounts();
      },
      error: error => this.toast.error(describeHttpError(error, this.transloco)),
    });
  }

  dismiss(message: MailboxMessage): void {
    this.isIgnoreMenuOpen.set(false);
    this.api.dismiss(message.id).subscribe({
      next: () => {
        this.toast.success(this.transloco.translate('inbox.toast.dismissed'));
        this.afterChange(message.id);
      },
      error: () => undefined,
    });
  }

  block(pattern: string): void {
    this.isIgnoreMenuOpen.set(false);
    const openId = this.openId();
    this.api.addToBlocklist(pattern).subscribe({
      next: entry => {
        this.toast.success(this.transloco.translate('inbox.toast.blocked', { pattern: entry.pattern }));
        if (openId) this.afterChange(openId);
      },
      error: error => this.toast.error(describeHttpError(error, this.transloco)),
    });
  }

  onLinked(): void {
    this.dialog.set(null);
    const openId = this.openId();
    if (openId) this.afterChange(openId);
  }

  domainOf(address: string): string {
    return address.slice(address.lastIndexOf('@') + 1);
  }

  linkedLabel(message: MailboxMessage): string {
    if (message.is_linked_record_hidden) return this.transloco.translate('inbox.status.matched');
    return message.lead_company || message.partner_company || this.transloco.translate('inbox.status.matched');
  }

  private loadStatus(): void {
    this.crmApi.getEmailStatus().subscribe({
      next: status => {
        this.isConnected.set(!!status.connected);
        this.state.set(this.stateOf(status));
        if (this.state() !== 'ready') return;
        this.api.refreshCounts();
        const openId = this.openId();
        if (openId) this.loadContent(openId);
      },
      error: () => this.state.set('notConfigured'),
    });
  }

  private stateOf(status: EmailStatus): MailboxState {
    if (status.connected || status.training) return 'ready';
    return status.configured ? 'notConnected' : 'notConfigured';
  }

  private loadContent(messageId: string): void {
    this.isContentLoading.set(true);
    this.contentError.set(null);
    this.content.set(null);
    this.isIgnoreMenuOpen.set(false);
    this.api.getMessage(messageId).subscribe({
      next: content => {
        if (this.openId() !== messageId) return;
        this.content.set(content);
        this.isContentLoading.set(false);
        this.loader.reload();
      },
      error: error => {
        if (this.openId() !== messageId) return;
        this.isContentLoading.set(false);
        this.contentError.set(this.transloco.translate(error?.status === 404 ? 'inbox.preview.notFound' : 'inbox.preview.loadFailed'));
      },
    });
  }

  /** Reloads the list and the open message after its sender was linked, ignored or blocked. */
  private afterChange(messageId: string): void {
    this.loader.reload();
    this.loadContent(messageId);
  }

  private toApiQuery(params: ListParams): { view: MailboxView; q: string; page: number; page_size: number } {
    return {
      view: VIEWS.find(option => option === params['view']) ?? 'all',
      q: params['q'] ?? '',
      page: Number(params['page']) || 1,
      page_size: Number(params['page_size']),
    };
  }
}
