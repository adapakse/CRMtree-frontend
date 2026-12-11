import { TenantFieldValue } from '../services/tenant-fields.service';
// ── User ──────────────────────────────────────────────────
export interface UserRole {
  role_id: string;
  group_id: string;
  group_name: string;
  group_display: string;
  access_level: 'read' | 'full';
}

// Grant widoczności CRM: grantee widzi rekordy CAŁEJ grupy docelowej w danym
// module. Grant NIE oznacza przynależności do tej grupy (osobny mechanizm).
export interface VisibilityGrant {
  id: string;
  target_group_id: string;
  group_name: string;
  group_display: string | null;
  module: 'leads' | 'partners';
  access_level: 'read' | 'full';
  granted_at?: string;
  note?: string | null;
}

export interface User {
  id: string;
  email: string;
  first_name: string;
  last_name: string;
  display_name: string;
  is_admin: boolean;
  is_active: boolean;
  is_super_admin?: boolean;
  tenant_id?: string | null;
  must_change_password?: boolean;
  tenant_features?: Partial<Record<CrmFeature, boolean>>;
  /** Uprawnienia nadane imiennie przez admina tenanta (user_feature_access). */
  user_features?: Partial<Record<CrmFeature, boolean>>;
  crm_role?: 'salesperson' | 'sales_manager' | null;
  phone?: string | null;
  company?: string | null;
  is_external?: boolean;
  can_create_projects?: boolean;
  /** Raw flag; a tenant admin has the right regardless of it. */
  can_view_ksef_invoices?: boolean;
  /** E-mails about project deadlines (daily overdue summary, moved end dates, delayed projects); on unless switched off. */
  project_deadline_notifications_enabled?: boolean;
  /** Interface language picked by the user; null = follow the tenant default. */
  locale?: string | null;
  tenant_default_locale?: string | null;
  /** Light or dark theme saved on the account; null = not chosen yet. */
  theme_mode?: 'light' | 'dark' | null;
  last_login_at?: string;
  created_at?: string;
  roles?: UserRole[];
  visibility_grants?: VisibilityGrant[];
}

// ── Tenant ────────────────────────────────────────────────
export type CrmFeature = 'documents' | 'leads' | 'sales_reports' | 'onboarding' | 'partner_registry' | 'dwh_integration' | 'performance' | 'seo_bot' | 'whatsapp' | 'prospects' | 'pbx' | 'call_analysis' | 'projects' | 'email_campaigns' | 'google_ads_leads' | 'mcp' | 'email_inbox';

export interface TenantFeature {
  feature: CrmFeature;
  is_enabled: boolean;
}

export interface Tenant {
  id: string;
  name: string;
  slug: string;
  email_domain?: string | null;
  dwh_schema_prefix?: string | null;
  is_active: boolean;
  seo_daily_article_limit?: number;
  time_zone?: string;
  user_count?: number;
  total_users?: number;
  features?: TenantFeature[];
  auth_configs?: { provider: string; is_enabled: boolean }[];
  active_email_provider?: 'gmail' | 'outlook' | 'zoho' | 'yandex' | null;
  crm_training_mode?: boolean;
  subscription?: TenantSubscription | null;
  billing_details?: TenantBillingDetails | null;
  deleted_at?: string | null;
  deleted_by?: string | null;
  created_at: string;
  updated_at: string;
}

// ── Billing ───────────────────────────────────────────────
export type BillingCycle = 'monthly' | 'annual';

export interface BillingPlan {
  id: string;
  code: 'lite' | 'standard' | 'professional';
  name: string;
  price_monthly_eur: string | null;
  price_annual_eur: string | null;
  is_custom_pricing: boolean;
  is_active: boolean;
}

export interface TenantSubscription {
  plan_id: string;
  plan_code: string;
  plan_name: string;
  billing_cycle: BillingCycle;
  custom_price_eur: string | null;
  started_at: string;
  // When the CURRENT plan started (tenant_subscription_history.effective_from
  // of the open row) — not the same as started_at, which anchors the
  // tenant's original subscription and never changes on a plan change.
  plan_started_at: string;
  // Billing's own "subscription ended" state — independent from
  // tenants.is_active. Non-null: the calendar period it falls into is still
  // billed in full, nothing after it. Cleared by reassigning a plan.
  cancelled_at: string | null;
}

export interface Invoice {
  id: string;
  invoice_number: string;
  billing_cycle: BillingCycle;
  period_start: string;
  period_end: string;
  due_date: string;
  active_user_count: number;
  unit_price_eur: string;
  total_amount_eur: string; // net (przed VAT)
  vat_rate: string;
  vat_amount_eur: string;
  currency: string;
  status: 'issued' | 'void';
  void_reason: string | null;
  voided_at: string | null;
  pdf_blob_path: string | null;
  generated_at: string;
  tenant_id: string;
  tenant_name: string;
  plan_code: string;
  plan_name: string;
}

// Legal buyer data for a tenant's invoices — separate from Tenant.name,
// which is just the CRM display name.
export interface TenantBillingDetails {
  company_name: string | null;
  nip: string | null;
  street: string | null;
  postal_code: string | null;
  city: string | null;
  country: string | null;
  invoice_email: string | null;
}

// CRMtree's own legal/seller data — platform-wide singleton, filled in by a
// superadmin in the Rozliczenia page. Never hardcoded/invented.
export interface SellerConfig {
  company_name: string | null;
  nip: string | null;
  address: string | null;
  bank_account_number: string | null;
  payment_term_days: number;
}

export interface AuthTokens {
  access_token: string;
  refresh_token: string;
}

// ── Group ─────────────────────────────────────────────────
export interface GroupProfile {
  id: string;
  name: string;
  display_name: string;
  description?: string;
  has_owner_restriction: boolean;
  is_active: boolean;
  member_count?: number;
  document_count?: number;
  members?: GroupMember[];
}

export interface GroupMember {
  user_id: string;
  email: string;
  display_name: string;
  access_level: 'read' | 'full';
}

// ── Document ──────────────────────────────────────────────
export type DocStatus    = 'new'|'being_edited'|'being_signed'|'being_approved'|'signed'|'hold'|'completed'|'rejected';
export type DocType      = 'partner_agreement'|'it_supplier_agreement'|'employee_agreement'|'nda'|'operator_agreement'|'invoice';
export type GdprType     = 'data_processing_entrustment'|'data_administration'|'no_gdpr';
export type AccessLevel  = 'read' | 'full';

export interface DocumentTag {
  id: string;
  key: string;
  value: string;
  created_at?: string;
}

export interface DocumentVersion {
  id: string;
  version_number: number;
  label: string;
  is_signed: boolean;
  blob_size_bytes?: number;
  mime_type?: string;
  signatory_name?: string;
  signatory_email?: string;
  created_at: string;
}

// ── Active Task Info (for list views) ─────────────────────
export interface ActiveTaskInfo {
  id: string;
  task_type: TaskType;
  task_status: TaskStatus;
  assigned_to: string;
  assignee_name: string;
  assigner_name: string;
  due_date?: string;
  message?: string;
}

/** One project cost item an invoice document is linked to. */
export interface DocumentProjectLink {
  cost_item_id: string;
  project_id: string;
  project_key: string;
  project_name: string;
  /** null = the cost belongs to the whole project. */
  task_id: string | null;
  task_number: number | null;
  task_name: string | null;
  amount: number;
  /** Currency of the linked project. */
  currency: string;
  status: 'planned' | 'incurred';
  linked_by: string | null;
  linked_by_name: string | null;
  linked_at: string;
  /** Whether the viewer may open the project. */
  can_open: boolean;
}

export interface Document {
  id: string;
  doc_number: string;
  name: string;
  doc_type: DocType;
  gdpr_type: GdprType;
  status: DocStatus;
  entities: string[];
  owner_id?: string;
  owner_name?: string;
  owner_email?: string;
  group_id?: string;
  group_name?: string;
  group_display?: string;
  has_owner_restriction?: boolean;
  document_group_id?: string;
  document_group_name?: string;
  creation_date?: string;
  signing_date?: string;
  expiration_date?: string;
  nip?: string;
  country?: string;
  contract_subject?: string;
  contact_name?: string;
  contact_email?: string;
  contact_phone?: string;
  // Invoice documents only (doc_type 'invoice'); null on every other type. For
  // an invoice signing_date is the issue date, expiration_date the payment due
  // date, entities are [buyer, seller] and nip is the seller's tax ID.
  invoice_number?: string | null;
  net_amount?: number | null;
  vat_amount?: number | null;
  gross_amount?: number | null;
  currency?: string | null;
  bank_account?: string | null;
  /** A code of the tenant dictionary doc_payment_statuses. */
  payment_status?: string | null;
  /** Set when the document was registered from a KSeF invoice. */
  ksef_invoice_id?: string | null;
  /** Due date passed and the status is not "paid". */
  is_payment_overdue?: boolean;
  /** Present only in the detail of an invoice. */
  project_links?: DocumentProjectLink[];
  /** Pola dodatkowe tenanta razem z wartościami tego dokumentu (migracja 0328). */
  custom_fields?: TenantFieldValue[];
  blob_name?: string;
  blob_size_bytes?: number;
  signus_envelope_id?: string;
  tags?: DocumentTag[];
  versions?: DocumentVersion[];
  workflow_tasks?: WorkflowTask[];
  /** Count of active tasks (list view) */
  active_tasks?: number;
  /** Full active task details (list view) — includes assignee, assigner, due_date */
  active_task_details?: ActiveTaskInfo[];
  version_count?: number;
  /** True if at least one CRM partner is linked to this document */
  has_partner?: boolean;
  created_at: string;
  updated_at: string;
  _access?: AccessLevel;
  /** True if user can see this doc only because of an active task (not group membership) */
  _task_access?: boolean;
}

export interface DocumentListResponse {
  data: Document[];
  total: number;
  page: number;
  limit: number;
  pages: number;
}

export interface CreateDocumentPayload {
  name: string;
  doc_type: DocType;
  gdpr_type: GdprType;
  group_id: string;
  entities?: string[];
  owner_id?: string;
  document_group_id?: string;
  expiration_date?: string;
  signing_date?: string;
  nip?: string;
  country?: string;
  contract_subject?: string;
  contact_name?: string;
  contact_email?: string;
  contact_phone?: string;
  invoice_number?: string;
  net_amount?: number | null;
  vat_amount?: number | null;
  gross_amount?: number | null;
  currency?: string;
  bank_account?: string;
  payment_status?: string;
  tags?: { key: string; value: string }[];
  file?: File;
}

export interface DocumentFilters {
  search?: string;
  status?: DocStatus;
  doc_type?: DocType;
  group_id?: string;
  gdpr_type?: GdprType;
  owner_id?: string;
  document_group_id?: string;
  expiry_before?: string;
  expiry_after?: string;
  no_files?: boolean;
  page?: number;
  limit?: number;
  sort?: string;
  order?: 'asc' | 'desc';
}

// ── Workflow ──────────────────────────────────────────────
export type TaskType   = 'read'|'edit'|'approve'|'sign';
export type TaskStatus = 'pending'|'in_progress'|'completed'|'cancelled';

export interface WorkflowTask {
  id: string;
  document_id: string;
  doc_number?: string;
  document_name?: string;
  document_status?: DocStatus;
  assigned_by?: string;
  assigner_name?: string;
  assigned_to: string;
  assignee_name?: string;
  assignee_email?: string;
  task_type: TaskType;
  task_status: TaskStatus;
  message?: string;
  due_date?: string;
  created_at: string;
  completed_at?: string;
  group_name?: string;
}

// ── Document Group ────────────────────────────────────────
export interface DocumentGroup {
  id: string;
  name: string;
  description?: string;
  document_count?: number;
  documents?: Pick<Document, 'id'|'doc_number'|'name'|'status'>[];
  created_at?: string;
}

// ── Audit ─────────────────────────────────────────────────
export interface AuditLog {
  id: string;
  user_id?: string;
  user_email?: string;
  user_name?: string;
  document_id?: string;
  document_number?: string;
  document_name?: string;
  action: string;
  before_state?: Record<string, unknown>;
  after_state?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  ip_address?: string;
  created_at: string;
}

export interface AuditLogFilters {
  date_from?: string;
  date_to?: string;
  user_id?: string;
  user_email?: string;
  document_id?: string;
  document_name?: string;
  action?: string;
  search?: string;
  page?: number;
  limit?: number;
}

export interface PaginatedResponse<T> {
  data: T[];
  total: number;
  page: number;
  limit: number;
  pages: number;
}

// ── Signus ────────────────────────────────────────────────
export interface SigningSignatory {
  email: string;
  name?: string;
}

export interface SigningInitResponse {
  envelopeId: string;
  redirectUrl: string;
}
