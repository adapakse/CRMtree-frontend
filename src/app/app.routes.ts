import { Routes } from '@angular/router';
import { withI18nScopes } from './core/i18n/i18n-scope.guard';
import { authGuard, adminGuard, crmGuard, crmFeatureGuard, adminOrSalesManagerGuard, superAdminGuard, publicRootGuard, externalUserGuard } from './core/auth/guards';

export const routes: Routes = withI18nScopes([
  // ── Public, SSR-rendered marketing surface (Faza 0 — SEO fundament) ──────
  {
    path: '',
    loadComponent: () => import('./layout/public-layout/public-layout.component').then(m => m.PublicLayoutComponent),
    children: [
      {
        path: '',
        pathMatch: 'full',
        canActivate: [publicRootGuard],
        loadComponent: () => import('./pages/public/home/home.component').then(m => m.HomeComponent),
      },
      {
        path: 'blog',
        loadComponent: () => import('./pages/public/blog/blog-list.component').then(m => m.BlogListComponent),
      },
      {
        path: 'blog/temat/:slug',
        loadComponent: () => import('./pages/public/blog/blog-pillar.component').then(m => m.BlogPillarComponent),
      },
      {
        path: 'blog/:slug',
        loadComponent: () => import('./pages/public/blog/blog-detail.component').then(m => m.BlogDetailComponent),
      },
      {
        path: 'polityka-prywatnosci',
        loadComponent: () => import('./pages/public/legal/privacy-policy.component').then(m => m.PrivacyPolicyComponent),
      },
      {
        path: 'regulamin',
        loadComponent: () => import('./pages/public/legal/terms.component').then(m => m.TermsComponent),
      },
    ],
  },
  {
    path: 'login',
    loadComponent: () => import('./pages/login/login.component').then(m => m.LoginComponent),
  },
  {
    path: 'auth/callback',
    loadComponent: () => import('./pages/login/callback.component').then(m => m.CallbackComponent),
  },
  {
    path: 'change-password',
    loadComponent: () => import('./pages/login/change-password.component').then(m => m.ChangePasswordComponent),
  },
  {
    // Outside the shell: AI assistants open it in a plain browser window.
    path: 'oauth/consent',
    canActivate: [authGuard],
    loadComponent: () => import('./pages/oauth/oauth-consent.component').then(m => m.OAuthConsentComponent),
  },
  {
    path: 'crm/gmail/callback',
    loadComponent: () => import('./pages/crm/gmail-callback/gmail-callback.component').then(m => m.GmailCallbackComponent),
  },
  {
    path: 'crm/outlook/callback',
    loadComponent: () => import('./pages/crm/outlook-callback/outlook-callback.component').then(m => m.OutlookCallbackComponent),
  },
  {
    path: 'crm/zoho/callback',
    loadComponent: () => import('./pages/crm/zoho-callback/zoho-callback.component').then(m => m.ZohoCallbackComponent),
  },
  {
    path: 'crm/yandex/callback',
    loadComponent: () => import('./pages/crm/yandex-callback/yandex-callback.component').then(m => m.YandexCallbackComponent),
  },
  {
    path: '',
    loadComponent: () => import('./layout/shell/shell.component').then(m => m.ShellComponent),
    canActivate: [authGuard],
    canActivateChild: [externalUserGuard],
    children: [
      {
        path: 'dashboard',
        loadComponent: () => import('./pages/dashboard/dashboard.component').then(m => m.DashboardComponent),
      },
      {
        path: 'my-settings',
        loadComponent: () => import('./pages/my-settings/my-settings.component').then(m => m.MySettingsComponent),
      },
      {
        path: 'documents',
        loadComponent: () => import('./pages/documents/list/documents-list.component').then(m => m.DocumentsListComponent),
      },
      {
        path: 'workflow',
        loadComponent: () => import('./pages/workflow/workflow.component').then(m => m.WorkflowComponent),
      },
      {
        path: 'groups',
        loadComponent: () => import('./pages/groups/groups.component').then(m => m.GroupsComponent),
      },
      {
        path: 'users',
        canActivate: [adminOrSalesManagerGuard],
        loadComponent: () => import('./pages/users/users.component').then(m => m.UsersComponent),
      },
      {
        path: 'logs',
        canActivate: [adminGuard],
        loadComponent: () => import('./pages/logs/logs.component').then(m => m.LogsComponent),
      },
      {
        path: 'admin/settings',
        canActivate: [adminGuard],
        loadComponent: () => import('./pages/admin/settings/settings.component').then(m => m.SettingsComponent),
      },
      {
        path: 'admin/onboarding-survey',
        canActivate: [adminGuard],
        loadComponent: () => import('./pages/admin/onboarding-survey/onboarding-survey.component').then(m => m.OnboardingSurveyComponent),
      },
      {
        path: 'admin/data',
        canActivate: [adminGuard],
        loadComponent: () => import('./pages/admin/data-management/data-management.component').then(m => m.DataManagementComponent),
      },
      {
        path: 'admin/pbx',
        canActivate: [adminGuard],
        loadComponent: () => import('./pages/admin/pbx/admin-pbx.component').then(m => m.AdminPbxComponent),
      },
      {
        path: 'admin/tenants',
        canActivate: [superAdminGuard],
        loadComponent: () => import('./pages/admin/tenants/tenants.component').then(m => m.TenantsComponent),
      },
      {
        path: 'admin/billing',
        canActivate: [superAdminGuard],
        loadComponent: () => import('./pages/admin/billing/billing.component').then(m => m.BillingComponent),
      },

      // ── CRM ──────────────────────────────────────────────────────────────
      {
        path: 'crm/dashboard',
        canActivate: [crmGuard],
        loadComponent: () => import('./pages/crm/sales-dashboard/crm-sales-dashboard.component').then(m => m.CrmSalesDashboardComponent),
      },
      {
        path: 'crm/leads',
        canActivate: [crmGuard],
        loadComponent: () => import('./pages/crm/leads/crm-leads-list.component').then(m => m.CrmLeadsListComponent),
      },
      {
        path: 'crm/leads/:id',
        canActivate: [crmGuard],
        loadComponent: () => import('./pages/crm/leads/crm-lead-detail.component').then(m => m.CrmLeadDetailComponent),
      },
      {
        path: 'crm/reports',
        canActivate: [crmGuard],
        loadComponent: () => import('./pages/crm/reports/crm-reports.component').then(m => m.CrmReportsComponent),
      },
      {
        path: 'crm/reports/leads',
        canActivate: [crmGuard],
        loadComponent: () => import('./pages/crm/reports/crm-reports-leads.component').then(m => m.CrmReportsLeadsComponent),
      },
      {
        path: 'crm/reports/partners',
        canActivate: [crmGuard],
        loadComponent: () => import('./pages/crm/reports/crm-reports-partners.component').then(m => m.CrmReportsPartnersComponent),
      },
      {
        path: 'crm/calendar',
        canActivate: [crmGuard],
        loadComponent: () => import('./pages/crm/calendar/crm-calendar.component').then(m => m.CrmCalendarComponent),
      },
      {
        path: 'crm/import',
        canActivate: [adminGuard],
        loadComponent: () => import('./pages/crm/import/crm-import.component').then(m => m.CrmImportComponent),
      },
      {
        path: 'crm/partners',
        canActivate: [crmGuard],
        loadComponent: () => import('./pages/crm/partners/crm-partners-list.component').then(m => m.CrmPartnersListComponent),
      },
      {
        path: 'crm/partners/analytics',
        canActivate: [crmGuard],
        loadComponent: () => import('./pages/crm/reports/crm-partners-analytics.component').then(m => m.CrmPartnersAnalyticsComponent),
      },
      {
        path: 'crm/partners/:id',
        canActivate: [crmGuard],
        loadComponent: () => import('./pages/crm/partners/crm-partner-detail.component').then(m => m.CrmPartnerDetailComponent),
      },
      {
        path: 'crm/partner-groups',
        canActivate: [crmGuard],
        loadComponent: () => import('./pages/crm/groups/crm-groups.component').then(m => m.CrmGroupsComponent),
      },
      {
        path: 'crm/onboarding',
        canActivate: [crmGuard],
        loadComponent: () => import('./pages/crm/onboarding/crm-onboarding.component').then(m => m.CrmOnboardingComponent),
      },
      {
        path: 'crm/seo',
        canActivate: [crmGuard],
        loadComponent: () => import('./pages/crm/seo/crm-seo.component').then(m => m.CrmSeoComponent),
      },
      {
        path: 'admin/prospects',
        canActivate: [crmGuard],
        loadComponent: () => import('./pages/admin/prospects/admin-prospects.component').then(m => m.AdminProspectsComponent),
      },
      {
        path: 'admin/call-analysis',
        canActivate: [crmGuard],
        loadComponent: () => import('./pages/admin/call-analysis/admin-call-analysis.component').then(m => m.AdminCallAnalysisComponent),
      },
      {
        path: 'crm/prospects-dashboard',
        canActivate: [adminOrSalesManagerGuard],
        loadComponent: () => import('./pages/crm/dashboard/crm-prospects-dashboard.component').then(m => m.CrmProspectsDashboardComponent),
      },
      {
        path: 'crm/inbox',
        canActivate: [crmFeatureGuard('email_inbox')],
        loadComponent: () => import('./pages/crm/inbox/crm-inbox.component').then(m => m.CrmInboxComponent),
      },
      {
        path: 'crm/email-campaigns',
        canActivate: [crmFeatureGuard('email_campaigns')],
        loadComponent: () => import('./pages/crm/email-campaigns/crm-email-campaigns.component').then(m => m.CrmEmailCampaignsComponent),
      },
      {
        path: 'crm/email-campaigns/:id',
        canActivate: [crmFeatureGuard('email_campaigns')],
        loadComponent: () => import('./pages/crm/email-campaigns/crm-email-campaign-editor.component').then(m => m.CrmEmailCampaignEditorComponent),
      },
      // ─────────────────────────────────────────────────────────────────────

      // ── Projects ─────────────────────────────────────────────────────────
      {
        path: 'projects',
        loadComponent: () => import('./pages/projects/projects-list.component').then(m => m.ProjectsListComponent),
      },
      // Must stay before 'projects/:id', which would otherwise take "portfolio" for a project id.
      {
        path: 'projects/portfolio',
        loadComponent: () => import('./pages/projects/project-portfolio.component').then(m => m.ProjectPortfolioComponent),
      },
      {
        path: 'projects/ranking',
        loadComponent: () => import('./pages/projects/project-ranking.component').then(m => m.ProjectRankingComponent),
      },
      {
        path: 'projects/:id',
        loadComponent: () => import('./pages/projects/project-detail.component').then(m => m.ProjectDetailComponent),
      },
    ],
  },
  { path: '**', redirectTo: '/dashboard' },
]);
