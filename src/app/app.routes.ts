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
        title: 'shell.nav.documents',
        loadComponent: () => import('./pages/documents/list/documents-list.component').then(m => m.DocumentsListComponent),
      },
      {
        path: 'workflow',
        title: 'shell.nav.workflow',
        loadComponent: () => import('./pages/workflow/workflow.component').then(m => m.WorkflowComponent),
      },
      {
        path: 'groups',
        title: 'shell.nav.groupsAndRoles',
        loadComponent: () => import('./pages/groups/groups.component').then(m => m.GroupsComponent),
      },
      {
        path: 'users',
        title: 'shell.nav.users',
        canActivate: [adminOrSalesManagerGuard],
        loadComponent: () => import('./pages/users/users.component').then(m => m.UsersComponent),
      },
      {
        path: 'logs',
        title: 'shell.nav.auditLogs',
        canActivate: [adminGuard],
        loadComponent: () => import('./pages/logs/logs.component').then(m => m.LogsComponent),
      },
      {
        path: 'admin/settings',
        title: 'shell.nav.appSettings',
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
        title: 'shell.nav.dataManagement',
        canActivate: [adminGuard],
        loadComponent: () => import('./pages/admin/data-management/data-management.component').then(m => m.DataManagementComponent),
      },
      {
        path: 'admin/pbx',
        title: 'shell.nav.pbxNumbers',
        canActivate: [adminGuard],
        loadComponent: () => import('./pages/admin/pbx/admin-pbx.component').then(m => m.AdminPbxComponent),
      },
      {
        path: 'admin/tenants',
        title: 'shell.nav.tenants',
        canActivate: [superAdminGuard],
        loadComponent: () => import('./pages/admin/tenants/tenants.component').then(m => m.TenantsComponent),
      },
      {
        path: 'admin/billing',
        title: 'shell.nav.billing',
        canActivate: [superAdminGuard],
        loadComponent: () => import('./pages/admin/billing/billing.component').then(m => m.BillingComponent),
      },

      // ── CRM ──────────────────────────────────────────────────────────────
      {
        path: 'crm/dashboard',
        title: 'shell.nav.dashboard',
        canActivate: [crmGuard],
        loadComponent: () => import('./pages/crm/sales-dashboard/crm-sales-dashboard.component').then(m => m.CrmSalesDashboardComponent),
      },
      {
        path: 'crm/leads',
        title: 'shell.nav.leads',
        canActivate: [crmGuard],
        loadComponent: () => import('./pages/crm/leads/crm-leads-list.component').then(m => m.CrmLeadsListComponent),
      },
      {
        path: 'crm/leads/:id',
        title: 'shell.nav.leads',
        canActivate: [crmGuard],
        loadComponent: () => import('./pages/crm/leads/crm-lead-detail.component').then(m => m.CrmLeadDetailComponent),
      },
      {
        path: 'crm/reports',
        title: 'shell.nav.salesReports',
        canActivate: [crmGuard],
        loadComponent: () => import('./pages/crm/reports/crm-reports.component').then(m => m.CrmReportsComponent),
      },
      {
        path: 'crm/reports/leads',
        title: 'shell.nav.salesReports',
        canActivate: [crmGuard],
        loadComponent: () => import('./pages/crm/reports/crm-reports-leads.component').then(m => m.CrmReportsLeadsComponent),
      },
      {
        path: 'crm/reports/partners',
        title: 'shell.nav.performance',
        canActivate: [crmGuard],
        loadComponent: () => import('./pages/crm/reports/crm-reports-partners.component').then(m => m.CrmReportsPartnersComponent),
      },
      {
        path: 'crm/calendar',
        title: 'shell.nav.activityCalendar',
        canActivate: [crmGuard],
        loadComponent: () => import('./pages/crm/calendar/crm-calendar.component').then(m => m.CrmCalendarComponent),
      },
      {
        path: 'crm/import',
        title: 'shell.nav.csvImport',
        canActivate: [adminGuard],
        loadComponent: () => import('./pages/crm/import/crm-import.component').then(m => m.CrmImportComponent),
      },
      {
        path: 'crm/partners',
        title: 'shell.nav.partnerRegistry',
        canActivate: [crmGuard],
        loadComponent: () => import('./pages/crm/partners/crm-partners-list.component').then(m => m.CrmPartnersListComponent),
      },
      {
        path: 'crm/partners/analytics',
        title: 'shell.nav.partnerAnalytics',
        canActivate: [crmGuard],
        loadComponent: () => import('./pages/crm/reports/crm-partners-analytics.component').then(m => m.CrmPartnersAnalyticsComponent),
      },
      {
        path: 'crm/partners/:id',
        title: 'shell.nav.partnerRegistry',
        canActivate: [crmGuard],
        loadComponent: () => import('./pages/crm/partners/crm-partner-detail.component').then(m => m.CrmPartnerDetailComponent),
      },
      {
        path: 'crm/partner-groups',
        title: 'shell.nav.partnerGroups',
        canActivate: [crmGuard],
        loadComponent: () => import('./pages/crm/groups/crm-groups.component').then(m => m.CrmGroupsComponent),
      },
      {
        path: 'crm/onboarding',
        title: 'shell.nav.onboarding',
        canActivate: [crmGuard],
        loadComponent: () => import('./pages/crm/onboarding/crm-onboarding.component').then(m => m.CrmOnboardingComponent),
      },
      {
        path: 'crm/seo',
        title: 'shell.nav.seoBot',
        canActivate: [crmGuard],
        loadComponent: () => import('./pages/crm/seo/crm-seo.component').then(m => m.CrmSeoComponent),
      },
      {
        path: 'admin/prospects',
        title: 'shell.nav.prospects',
        canActivate: [crmGuard],
        loadComponent: () => import('./pages/admin/prospects/admin-prospects.component').then(m => m.AdminProspectsComponent),
      },
      {
        path: 'admin/call-analysis',
        title: 'shell.nav.callAnalysis',
        canActivate: [crmGuard],
        loadComponent: () => import('./pages/admin/call-analysis/admin-call-analysis.component').then(m => m.AdminCallAnalysisComponent),
      },
      {
        path: 'crm/prospects-dashboard',
        title: 'shell.nav.prospectsDashboard',
        canActivate: [adminOrSalesManagerGuard],
        loadComponent: () => import('./pages/crm/dashboard/crm-prospects-dashboard.component').then(m => m.CrmProspectsDashboardComponent),
      },
      {
        path: 'crm/inbox',
        title: 'shell.nav.inbox',
        canActivate: [crmFeatureGuard('email_inbox')],
        loadComponent: () => import('./pages/crm/inbox/crm-inbox.component').then(m => m.CrmInboxComponent),
      },
      {
        path: 'crm/email-campaigns',
        title: 'shell.nav.emailCampaigns',
        canActivate: [crmFeatureGuard('email_campaigns')],
        loadComponent: () => import('./pages/crm/email-campaigns/crm-email-campaigns.component').then(m => m.CrmEmailCampaignsComponent),
      },
      {
        path: 'crm/email-campaigns/:id',
        title: 'shell.nav.emailCampaigns',
        canActivate: [crmFeatureGuard('email_campaigns')],
        loadComponent: () => import('./pages/crm/email-campaigns/crm-email-campaign-editor.component').then(m => m.CrmEmailCampaignEditorComponent),
      },
      // ─────────────────────────────────────────────────────────────────────

      // ── Projects ─────────────────────────────────────────────────────────
      {
        path: 'projects',
        title: 'shell.nav.projects',
        loadComponent: () => import('./pages/projects/projects-list.component').then(m => m.ProjectsListComponent),
      },
      // Must stay before 'projects/:id', which would otherwise take "portfolio" for a project id.
      {
        path: 'projects/portfolio',
        title: 'shell.nav.projects',
        loadComponent: () => import('./pages/projects/project-portfolio.component').then(m => m.ProjectPortfolioComponent),
      },
      {
        path: 'projects/ranking',
        title: 'shell.nav.projects',
        loadComponent: () => import('./pages/projects/project-ranking.component').then(m => m.ProjectRankingComponent),
      },
      {
        path: 'projects/:id',
        title: 'shell.nav.projects',
        loadComponent: () => import('./pages/projects/project-detail.component').then(m => m.ProjectDetailComponent),
      },
    ],
  },
  { path: '**', redirectTo: '/dashboard' },
]);
