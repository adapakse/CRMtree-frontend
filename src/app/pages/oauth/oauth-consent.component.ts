import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslocoDirective, TranslocoService, provideTranslocoScope } from '@jsverse/transloco';
import { AuthService } from '../../core/auth/auth.service';
import { environment } from '../../../environments/environment';

interface ConsentRequest {
  client_name: string;
  redirect_host: string;
  scopes: string[];
  modules: string[];
  writable_modules: string[];
  user: { display_name: string | null; email: string };
  tenant_name: string | null;
  unavailable_reason: 'module_disabled' | 'no_crm_access' | null;
}

type ConsentState = 'loading' | 'ready' | 'invalid' | 'redirecting';

/**
 * Consent screen of the OAuth flow AI assistants (Claude, ChatGPT) use to
 * use the CRM through /api/mcp. The backend's /api/oauth/authorize sends
 * the browser here with a signed, short-lived `request`.
 */
@Component({
  selector: 'wt-oauth-consent',
  standalone: true,
  imports: [TranslocoDirective],
  providers: [provideTranslocoScope('auth')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div id="consent-screen" *transloco="let t; prefix: 'auth.oauthConsent'">
      <div class="consent-card">
        <div class="consent-top">
          <img class="consent-logo" src="assets/crmtree-logo.png" alt="CRMtree">
        </div>
        <div class="consent-body">
          @switch (state()) {
            @case ('loading') {
              <p class="muted">{{ t('loading') }}</p>
            }
            @case ('invalid') {
              <h1 class="title">{{ t('invalidTitle') }}</h1>
              <p class="muted">{{ t('invalidHint') }}</p>
              <button class="btn btn-g wide" type="button" (click)="goToApp()">{{ t('goToApp') }}</button>
            }
            @case ('redirecting') {
              <p class="muted">{{ t('redirecting') }}</p>
            }
            @case ('ready') {
              @if (consent(); as c) {
                <h1 class="title">{{ t('title') }}</h1>
                <p class="lead">{{ t('request', { client: c.client_name }) }}</p>
                <div class="account">
                  <span class="account-name">{{ c.user.display_name || c.user.email }}</span>
                  <span class="muted">{{ c.user.email }}@if (c.tenant_name) { · {{ c.tenant_name }} }</span>
                </div>

                @if (c.unavailable_reason) {
                  <div class="notice">{{ t('unavailable.' + c.unavailable_reason) }}</div>
                  <button class="btn btn-g wide" type="button" (click)="decide('deny')">{{ t('back', { host: c.redirect_host }) }}</button>
                } @else {
                  <div class="section-label">{{ t('canTitle') }}</div>
                  <ul class="points">
                    <li>{{ t('canRead', { modules: moduleNames(c.modules) }) }}</li>
                    @if (c.scopes.includes('crm.write')) {
                      <li>{{ t('canWrite', { modules: moduleNames(c.writable_modules) }) }}</li>
                      <li>{{ t('cannotDelete') }}</li>
                    } @else {
                      <li>{{ t('cannotWrite') }}</li>
                    }
                    @if (c.scopes.includes('offline_access')) { <li>{{ t('staysConnected') }}</li> }
                  </ul>
                  <p class="muted small">{{ t('dataLeaves') }}</p>
                  <p class="muted small">{{ t('redirectTo', { host: c.redirect_host }) }}</p>
                  @if (errorMsg()) { <div class="notice">{{ errorMsg() }}</div> }
                  <div class="actions">
                    <button class="btn btn-p wide" type="button" [disabled]="isSubmitting()" (click)="decide('approve')">{{ t('approve') }}</button>
                    <button class="btn btn-g wide" type="button" [disabled]="isSubmitting()" (click)="decide('deny')">{{ t('deny') }}</button>
                  </div>
                }
              }
            }
          }
        </div>
      </div>
    </div>
  `,
  styles: [`
    #consent-screen { position:fixed; top:var(--test-banner-height, 0px); right:0; bottom:0; left:0; overflow:auto; background:radial-gradient(circle at 20% 10%, var(--orange-pale), var(--gray-50) 60%); display:flex; align-items:center; justify-content:center; padding:16px; box-sizing:border-box; }
    .consent-card { background:var(--surface); border-radius:16px; width:440px; max-width:100%; overflow:hidden; box-shadow:var(--shadow-lg); margin:auto; }
    .consent-top { background:#292A2D; padding:24px 32px 20px; text-align:center; }
    .consent-logo { width:280px; max-width:100%; height:auto; display:block; margin:0 auto; }
    .consent-body { padding:28px 32px 32px; }
    .title { font-family:'Sora',sans-serif; font-size:18px; font-weight:600; color:var(--gray-900); margin:0 0 8px; }
    .lead { font-size:14px; color:var(--gray-700); margin:0 0 16px; line-height:1.6; }
    .account { display:flex; flex-direction:column; gap:2px; padding:12px 14px; border:1px solid var(--gray-200); border-radius:12px; margin-bottom:20px; }
    .account-name { font-size:14px; font-weight:500; color:var(--gray-900); }
    .section-label { font-size:12px; font-weight:600; color:var(--gray-600); margin-bottom:8px; }
    .points { margin:0 0 16px; padding-left:20px; font-size:14px; color:var(--gray-700); line-height:1.6; }
    .muted { font-size:14px; color:var(--gray-500); margin:0 0 8px; line-height:1.6; }
    .small { font-size:12px; }
    .notice { background:var(--gray-50); border:1px solid color-mix(in srgb, #fecaca var(--tint-mix), var(--surface)); border-radius:12px; padding:8px 12px; font-size:14px; color:oklch(from #dc2626 max(l, var(--text-min-l)) c h); margin:12px 0; }
    .actions { display:flex; flex-direction:column; gap:8px; margin-top:16px; }
    .wide { width:100%; padding:12px 16px; }
  `],
})
export class OAuthConsentComponent implements OnInit {
  private http = inject(HttpClient);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private auth = inject(AuthService);
  private transloco = inject(TranslocoService);
  private readonly api = `${environment.apiUrl}/oauth/consent`;
  private request = '';

  state = signal<ConsentState>('loading');
  consent = signal<ConsentRequest | null>(null);
  isSubmitting = signal(false);
  errorMsg = signal('');

  ngOnInit(): void {
    const params = this.route.snapshot.queryParamMap;
    this.request = params.get('request') ?? '';
    if (!this.request || params.has('error')) {
      this.state.set('invalid');
      return;
    }
    this.http.get<ConsentRequest>(this.api, { params: { request: this.request } }).subscribe({
      next: consent => { this.consent.set(consent); this.state.set('ready'); },
      error: () => this.state.set('invalid'),
    });
  }

  moduleNames(modules: string[]): string {
    return modules.map(module => this.transloco.translate(`auth.oauthConsent.modules.${module}`)).join(', ');
  }

  decide(decision: 'approve' | 'deny'): void {
    this.isSubmitting.set(true);
    this.errorMsg.set('');
    this.http.post<{ redirect_url: string }>(this.api, { request: this.request, decision }).subscribe({
      next: ({ redirect_url }) => {
        this.state.set('redirecting');
        window.location.assign(redirect_url);
      },
      error: () => {
        this.isSubmitting.set(false);
        this.state.set('invalid');
      },
    });
  }

  goToApp(): void {
    const user = this.auth.currentUser;
    this.router.navigateByUrl(user ? this.auth.landingUrl(user) : '/login');
  }
}
