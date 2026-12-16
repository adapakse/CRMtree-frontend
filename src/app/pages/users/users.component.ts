import { Component, inject, signal, computed, OnInit, ChangeDetectorRef, NgZone } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { UserService, GroupService } from '../../core/services/api.services';
import { ToastService } from '../../core/services/toast.service';
import { ConfirmService } from '../../core/services/confirm.service';
import { AppSettingsService } from '../../core/services/app-settings.service';
import { User, GroupProfile, VisibilityGrant } from '../../core/models/models';
import { AvatarComponent, GroupPillComponent } from '../../shared/components/badges.components';
import { CrmApiService, SalesBudget } from '../../core/services/crm-api.service';
import { AuthService } from '../../core/auth/auth.service';
import { TranslocoDirective, TranslocoPipe, TranslocoService, provideTranslocoScope } from '@jsverse/transloco';
import { LocaleService } from '../../core/i18n/locale.service';
import { localizedApiErrorMessage } from '../../core/services/api-error.util';
import { TenantDefaultLabelPipe, TenantDefaultLabels } from '../../core/i18n/tenant-default-label.pipe';
import { PhoneInputComponent } from '../../shared/components/phone-input/phone-input.component';
import { ActivateDirective } from '../../shared/utils/activate.directive';

@Component({
  selector: 'wt-users',
  standalone: true,
  imports: [ActivateDirective, PhoneInputComponent, CommonModule, FormsModule, AvatarComponent, GroupPillComponent, TranslocoDirective, TranslocoPipe, TenantDefaultLabelPipe],
  providers: [provideTranslocoScope('admin')],
  template: `
<ng-container *transloco="let t; prefix: 'admin'">
    <div id="topbar">
      <span class="page-title">{{ t('users.title') }}</span>
      <span class="tsp"></span>
      <div class="srch-wrap">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
        <input class="srch" type="search" [placeholder]="t('users.searchPlaceholder')"
               [(ngModel)]="search" (ngModelChange)="onSearch()">
      </div>
      @if (isAdmin()) {
        <button class="btn btn-p" (click)="openNew()">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          {{ t('users.newUser') }}
        </button>
      }
    </div>

    <div id="content">
      <div class="filters">
        <select class="fsel filter-select" [(ngModel)]="filterGroup" (ngModelChange)="load()">
          <option value="">{{ t('users.filters.allGroups') }}</option>
          @for (g of groups(); track g.id) { <option [value]="g.id">{{ g.display_name | tenantLabel:'groups' }}</option> }
        </select>
        <select class="fsel filter-select" [(ngModel)]="filterActive" (ngModelChange)="load()">
          <option value="">{{ t('users.filters.allUsers') }}</option>
          <option value="true">{{ t('users.filters.activeOnly') }}</option>
          <option value="false">{{ t('users.filters.inactiveOnly') }}</option>
        </select>
        <span style="font-size:12px;color:var(--gray-400)">{{ t('users.count', { count: total() }) }}</span>
      </div>

      <div class="tw">
        <div class="thead" style="grid-template-columns:40px 1fr 200px 1fr 110px 120px 80px">
          <div class="th"></div>
          <div class="th sortable" (click)="sortBy('display_name')">{{ t('users.columns.user') }} <span class="si">{{ sortIcon('display_name') }}</span></div>
          <div class="th sortable" (click)="sortBy('email')">{{ t('users.columns.email') }} <span class="si">{{ sortIcon('email') }}</span></div>
          <div class="th">{{ t('users.columns.groupsAndRoles') }}</div>
          <div class="th sortable" (click)="sortBy('crm_role')">{{ t('users.fields.crmRole') }} <span class="si">{{ sortIcon('crm_role') }}</span></div>
          <div class="th sortable" (click)="sortBy('last_login')">{{ t('users.columns.lastLogin') }} <span class="si">{{ sortIcon('last_login') }}</span></div>
          <div class="th sortable" (click)="sortBy('is_active')">{{ t('users.fields.status') }} <span class="si">{{ sortIcon('is_active') }}</span></div>
        </div>

        @if (loading()) {
          <div class="loading-overlay"><div class="spinner"></div></div>
        }

        @for (user of sortedUsers(); track user.id) {
          <div class="tr" style="grid-template-columns:40px 1fr 200px 1fr 110px 120px 80px" (click)="openUser(user)" wtActivate>
            <div class="td"><wt-avatar [name]="user.display_name" [size]="28" /></div>
            <div class="td">
              <div style="font-weight:500;color:var(--gray-900)">{{ user.display_name }}</div>
              @if (user.is_admin) { <span style="font-size:10px;background:var(--orange-pale);color:var(--orange-dark);padding:1px 6px;border-radius:4px;font-weight:600">{{ t('users.adminBadge') }}</span> }
            </div>
            <div class="td" style="font-size:12px;color:var(--gray-500)">{{ user.email }}</div>
            <div class="td">
              <div style="display:flex;flex-wrap:wrap;gap:4px">
                @for (role of rolesPreview(user); track role.role_id) {
                  <span class="pill" [class]="groupCls(role.group_name)" style="font-size:10px">
                    {{ (role.group_display || role.group_name) | tenantLabel:'groups' }}
                    <span style="opacity:.7">{{ role.access_level }}</span>
                  </span>
                }
                @if (rolesOverflow(user) > 0) {
                  <span style="font-size:12px;color:var(--gray-400)">+{{ rolesOverflow(user) }}</span>
                }
                <!-- Grant widoczności NIE jest przynależnością do grupy — osobna
                     pigułka, żeby admin nie pomylił jej z rolą grupową. -->
                @for (grant of user.visibility_grants ?? []; track grant.id) {
                  <span style="font-size:10px;background:color-mix(in srgb, #dbeafe var(--tint-mix), var(--surface));color:oklch(from #1e40af max(l, var(--text-min-l)) c h);padding:1px 6px;border-radius:4px;font-weight:600;white-space:nowrap"
                        [title]="grantTooltip(grant)">
                    <i class="ei ei-eye"></i> {{ (grant.group_display || grant.group_name) | tenantLabel:'groups' }}
                    <span style="opacity:.7">{{ grant.access_level }}</span>
                  </span>
                }
              </div>
            </div>
            <div class="td">
              @if (user.crm_role === 'sales_manager') {
                <span style="font-size:10px;background:color-mix(in srgb, #dbeafe var(--tint-mix), var(--surface));color:oklch(from #1e40af max(l, var(--text-min-l)) c h);padding:2px 8px;border-radius:4px;font-weight:600;white-space:nowrap">{{ t('users.crmRoles.managerShort') }}</span>
              } @else if (user.crm_role === 'salesperson') {
                <span style="font-size:10px;background:color-mix(in srgb, #dcfce7 var(--tint-mix), var(--surface));color:oklch(from #166534 max(l, var(--text-min-l)) c h);padding:2px 8px;border-radius:4px;font-weight:600;white-space:nowrap">{{ t('users.crmRoles.salespersonShort') }}</span>
              } @else {
                <span style="font-size:12px;color:var(--gray-300)">—</span>
              }
            </div>
            <div class="td" style="font-size:12px;color:var(--gray-400)">
              {{ user.last_login_at ? (user.last_login_at | date:'d MMM y, HH:mm') : t('users.neverLoggedIn') }}
            </div>
            <div class="td">
              <span class="badge" [class]="user.is_active ? 's-signed' : 's-rejected'">
                <span class="bdot"></span>{{ user.is_active ? t('users.statuses.active') : t('users.statuses.inactive') }}
              </span>
            </div>
          </div>
        }
        @empty {
          @if (!loading()) {
            <div class="empty-state"><div class="empty-icon">&#128100;</div><div class="empty-title">{{ t('users.empty') }}</div></div>
          }
        }
      </div>

      @if (totalPages() > 1) {
        <div style="display:flex;align-items:center;gap:8px;margin-top:16px;justify-content:flex-end">
          <button class="btn btn-g btn-sm" [disabled]="page() === 1" (click)="setPage(page()-1)">{{ t('users.pagination.previous') }}</button>
          <span style="font-size:12px;color:var(--gray-500)">{{ t('users.pagination.page', { page: page(), total: totalPages() }) }}</span>
          <button class="btn btn-g btn-sm" [disabled]="page() === totalPages()" (click)="setPage(page()+1)">{{ t('users.pagination.next') }}</button>
        </div>
      }
    </div>

    <!-- New User Modal -->
    @if (isAdmin() && showNew()) {
      <div class="mol" (click)="showNew.set(false)">
        <div class="mo" (click)="$event.stopPropagation()">
          <div class="moh">
            <div class="moico" style="background:var(--orange-pale)">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--orange)" stroke-width="2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
            </div>
            <div>
              <div class="mot">{{ t('users.create.title') }}</div>
              <div class="mos">{{ t('users.create.subtitle') }}</div>
            </div>
            <div class="mox" (click)="showNew.set(false)">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </div>
          </div>

          <div style="padding:24px">
            <div class="fgrid">
              <div class="fg">
                <label class="fl" for="f-users-1">{{ t('users.fields.firstName') }} <span class="req">*</span></label>
                <input id="f-users-1" class="fi" [(ngModel)]="newFirst" [placeholder]="t('users.create.firstNamePlaceholder')" [class.fi-err]="submitted && !newFirst" [attr.aria-invalid]="!!(submitted && !newFirst)" aria-describedby="f-users-1-err">
                @if (submitted && !newFirst) { <span class="ferr" id="f-users-1-err" role="alert">{{ t('users.fields.required') }}</span> }
              </div>
              <div class="fg">
                <label class="fl" for="f-users-2">{{ t('users.fields.lastName') }} <span class="req">*</span></label>
                <input id="f-users-2" class="fi" [(ngModel)]="newLast" [placeholder]="t('users.create.lastNamePlaceholder')" [class.fi-err]="submitted && !newLast" [attr.aria-invalid]="!!(submitted && !newLast)" aria-describedby="f-users-2-err">
                @if (submitted && !newLast) { <span class="ferr" id="f-users-2-err" role="alert">{{ t('users.fields.required') }}</span> }
              </div>
              <div class="fg" style="grid-column:1/-1">
                <label class="fl" for="f-users-3">{{ t('users.fields.email') }} <span class="req">*</span></label>
                <input id="f-users-3" class="fi" type="email" [(ngModel)]="newEmail" [placeholder]="t('users.create.emailPlaceholder')" [class.fi-err]="submitted && !newEmail" [attr.aria-invalid]="!!(submitted && !newEmail)" aria-describedby="f-users-3-err">
                @if (submitted && !newEmail) { <span class="ferr" id="f-users-3-err" role="alert">{{ t('users.fields.required') }}</span> }
              </div>
              <div class="fg">
                <label class="fl" for="f-users-4">{{ t('users.fields.status') }}</label>
                <select id="f-users-4" class="fsel" [(ngModel)]="newActive">
                  <option [ngValue]="true">{{ t('users.statuses.active') }}</option>
                  <option [ngValue]="false">{{ t('users.statuses.inactive') }}</option>
                </select>
              </div>
              <div class="fg">
                <label class="fl" for="f-users-5">{{ t('users.fields.adminRole') }}</label>
                <select id="f-users-5" class="fsel" [(ngModel)]="newAdmin">
                  <option [ngValue]="false">{{ t('users.adminRoles.regular') }}</option>
                  <option [ngValue]="true">{{ t('users.adminRoles.admin') }}</option>
                </select>
              </div>
              <div class="fg" style="grid-column:1/-1">
                <label class="fl" for="f-users-6">{{ t('users.fields.crmRole') }}</label>
                <select id="f-users-6" class="fsel" [(ngModel)]="newCrmRole">
                  <option value="">{{ t('users.crmRoles.none') }}</option>
                  <option value="salesperson">{{ t('users.crmRoles.salesperson') }}</option>
                  <option value="sales_manager">{{ t('users.crmRoles.salesManager') }}</option>
                </select>
              </div>
              <div class="fg" style="grid-column:1/-1">
                <div class="sec-title" style="margin-top:8px">{{ t('users.sections.projectFields') }}</div>
              </div>
              <div class="fg">
                <label class="fl">{{ t('users.fields.phone') }}</label>
                <wt-phone-input [(ngModel)]="newPhone" />
              </div>
              <div class="fg">
                <label class="fl" for="f-users-7">{{ t('users.fields.company') }}</label>
                <input id="f-users-7" class="fi" [(ngModel)]="newCompany" maxlength="200"
                       name="user-company" autocomplete="off">
              </div>
              <div class="fg" style="grid-column:1/-1">
                <div class="sec-title" style="margin-top:8px">{{ t('users.password.title') }}</div>
              </div>
              <div class="fg">
                <label class="fl" for="f-users-8">{{ t('users.password.newPassword') }}</label>
                <input id="f-users-8" class="fi" type="password" [(ngModel)]="newUserPassword"
                       [placeholder]="t('users.password.placeholder')" autocomplete="new-password">
              </div>
              <div class="fg">
                <label class="fl" for="f-users-9">{{ t('users.password.repeat') }}</label>
                <input id="f-users-9" class="fi" type="password" [(ngModel)]="newUserPasswordConfirm"
                       [placeholder]="t('users.password.placeholder')" autocomplete="new-password">
              </div>
              <div class="fg" style="grid-column:1/-1">
                <span style="font-size:12px;color:var(--gray-500)">{{ t('users.password.createHint') }}</span>
                @if (newUserPasswordError) {
                  <span class="ferr">{{ newUserPasswordError }}</span>
                }
              </div>
              @if (hasProjectsFeature()) {
                <div class="fg">
                  <label class="fl" for="f-users-10">{{ t('users.fields.accountType') }}</label>
                  <select id="f-users-10" class="fsel" [(ngModel)]="newExternal">
                    <option [ngValue]="false">{{ t('users.accountTypes.internal') }}</option>
                    <option [ngValue]="true">{{ t('users.accountTypes.external') }}</option>
                  </select>
                </div>
                <div class="fg">
                  <label class="fl" for="f-users-11">{{ t('users.fields.canCreateProjects') }}</label>
                  <select id="f-users-11" class="fsel" [(ngModel)]="newCanCreateProjects" [disabled]="newExternal">
                    <option [ngValue]="false">{{ t('users.no') }}</option>
                    <option [ngValue]="true">{{ t('users.yes') }}</option>
                  </select>
                </div>
                @if (!newExternal) {
                  <label class="check-field">
                    <input type="checkbox" [(ngModel)]="newCanViewKsefInvoices"> {{ t('users.fields.canViewKsefInvoices') }}
                  </label>
                }
              }
              <div class="fg" style="grid-column:1/-1">
                <label class="fl" for="f-users-12">{{ t('users.create.assignGroup') }}</label>
                <select id="f-users-12" class="fsel" [(ngModel)]="newGroup">
                  <option value="">{{ t('users.create.noGroup') }}</option>
                  @for (g of groups(); track g.id) { <option [value]="g.id">{{ g.display_name | tenantLabel:'groups' }}</option> }
                </select>
              </div>
              @if (newGroup) {
                <div class="fg">
                  <label class="fl" for="f-users-13">{{ t('users.create.accessLevel') }}</label>
                  <select id="f-users-13" class="fsel" [(ngModel)]="newGroupAccess">
                    <option value="read">{{ t('users.accessLevels.read') }}</option>
                    <option value="full">{{ t('users.accessLevels.full') }}</option>
                  </select>
                </div>
              }
            </div>
            <div style="background:var(--gray-50);border-radius:12px;padding:12px 16px;margin-top:16px;font-size:12px;color:var(--gray-500);line-height:1.6">
              <strong style="color:var(--gray-700)">{{ t('users.create.ssoNoteLabel') }}</strong> {{ t('users.create.ssoNoteText') }}
            </div>
          </div>

          <div style="padding:16px 24px;border-top:1px solid var(--gray-200);display:flex;gap:8px;justify-content:flex-end;background:var(--gray-50)">
            <button class="btn btn-g" (click)="showNew.set(false)">{{ 'actions.cancel' | transloco }}</button>
            <button class="btn btn-p" [disabled]="saving()" (click)="createUser()">{{ t('users.create.submit') }}</button>
          </div>
        </div>
      </div>
    }

    <!-- Edit User Panel -->
    @if (selected()) {
      <div class="overlay" (click)="selected.set(null)">
        <div class="panel" (click)="$event.stopPropagation()">
          <div class="ph">
            <wt-avatar [name]="selected()!.display_name" [size]="40" />
            <div>
              <div class="pt">{{ selected()!.display_name }}</div>
              <div class="ps">{{ selected()!.email }}</div>
            </div>
            <div class="pc" (click)="selected.set(null)">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </div>
          </div>

          <div class="pb">
            @if (isAdmin()) {
              <div class="sec-title">{{ t('users.edit.accountSettings') }}</div>
              <div class="fgrid">
                <div class="fg">
                  <label class="fl" for="f-users-14">{{ t('users.fields.firstName') }}</label>
                  <input id="f-users-14" class="fi" [(ngModel)]="editFirst">
                </div>
                <div class="fg">
                  <label class="fl" for="f-users-15">{{ t('users.fields.lastName') }}</label>
                  <input id="f-users-15" class="fi" [(ngModel)]="editLast">
                </div>

                <!-- ★ Email edit -->
                <div class="fg" style="grid-column:1/-1">
                  <label class="fl" for="f-users-16">{{ t('users.fields.email') }}</label>
                  <input id="f-users-16" class="fi" type="email" [(ngModel)]="editEmail"
                         [class.fi-err]="!!emailError"
                         (ngModelChange)="emailError = ''">
                  @if (emailError) {
                    <span class="ferr">{{ emailError }}</span>
                  }
                  <span style="font-size:12px;color:var(--gray-400);margin-top:2px;line-height:1.5">
                    {{ t('users.edit.emailHint') }}
                  </span>
                </div>

                <div class="fg">
                  <label class="fl" for="f-users-17">{{ t('users.fields.status') }}</label>
                  <select id="f-users-17" class="fsel" [(ngModel)]="editActive">
                    <option [ngValue]="true">{{ t('users.statuses.active') }}</option>
                    <option [ngValue]="false">{{ t('users.statuses.inactive') }}</option>
                  </select>
                </div>
                <div class="fg">
                  <label class="fl" for="f-users-18">{{ t('users.fields.adminRole') }}</label>
                  <select id="f-users-18" class="fsel" [(ngModel)]="editAdmin">
                    <option [ngValue]="false">{{ t('users.adminRoles.regular') }}</option>
                    <option [ngValue]="true">{{ t('users.adminRoles.admin') }}</option>
                  </select>
                </div>
                <div class="fg" style="grid-column:1/-1">
                  <label class="fl" for="f-users-19">{{ t('users.fields.crmRole') }}</label>
                  <select id="f-users-19" class="fsel" [(ngModel)]="editCrmRole">
                    <option value="">{{ t('users.crmRoles.none') }}</option>
                    <option value="salesperson">{{ t('users.crmRoles.salesperson') }}</option>
                    <option value="sales_manager">{{ t('users.crmRoles.salesManager') }}</option>
                  </select>
                </div>
                <div class="fg" style="grid-column:1/-1">
                  <div class="sec-title" style="margin-top:8px">{{ t('users.sections.projectFields') }}</div>
                </div>
                <div class="fg">
                  <label class="fl">{{ t('users.fields.phone') }}</label>
                  <wt-phone-input [(ngModel)]="editPhone" />
                </div>
                <div class="fg">
                  <label class="fl" for="f-users-20">{{ t('users.fields.company') }}</label>
                  <input id="f-users-20" class="fi" [(ngModel)]="editCompany" maxlength="200"
                         name="user-company-edit" autocomplete="off">
                </div>
                @if (hasProjectsFeature()) {
                  <div class="fg">
                    <label class="fl" for="f-users-21">{{ t('users.fields.accountType') }}</label>
                    <select id="f-users-21" class="fsel" [(ngModel)]="editExternal">
                      <option [ngValue]="false">{{ t('users.accountTypes.internal') }}</option>
                      <option [ngValue]="true">{{ t('users.accountTypes.external') }}</option>
                    </select>
                  </div>
                  <div class="fg">
                    <label class="fl" for="f-users-22">{{ t('users.fields.canCreateProjects') }}</label>
                    <select id="f-users-22" class="fsel" [(ngModel)]="editCanCreateProjects" [disabled]="editExternal">
                      <option [ngValue]="false">{{ t('users.no') }}</option>
                      <option [ngValue]="true">{{ t('users.yes') }}</option>
                    </select>
                  </div>
                  @if (!editExternal) {
                    <label class="check-field">
                      <input type="checkbox" [(ngModel)]="editCanViewKsefInvoices"> {{ t('users.fields.canViewKsefInvoices') }}
                    </label>
                  }
                }
              </div>
              <button class="btn btn-p" style="margin-top:20px" (click)="saveUser()">{{ t('users.edit.saveChanges') }}</button>

              <div class="sec-title" style="margin-top:32px">{{ t('users.password.title') }}</div>
              <div class="fgrid">
                <div class="fg">
                  <label class="fl" for="f-users-23">{{ t('users.password.new') }}</label>
                  <input id="f-users-23" class="fi" type="password" [(ngModel)]="newPasswordVal" [placeholder]="t('users.password.placeholder')"
                         [class.fi-err]="passwordError">
                </div>
                <div class="fg">
                  <label class="fl" for="f-users-24">{{ t('users.password.repeat') }}</label>
                  <input id="f-users-24" class="fi" type="password" [(ngModel)]="newPasswordConfirm" [placeholder]="t('users.password.placeholder')"
                         [class.fi-err]="passwordError">
                </div>
              </div>
              @if (passwordError) { <span class="ferr">{{ passwordError }}</span> }
              <button class="btn btn-p" style="margin-top:20px" [disabled]="passwordSaving()" (click)="setPassword()">
                {{ passwordSaving() ? t('users.saving') : t('users.password.submit') }}
              </button>
            }

            <!-- ── Planowane Budżety Sprzedażowe ──────────────────────────────────── -->
            @if (isSalesManager() && selected()!.crm_role === 'salesperson') {
              <div class="sec-title" style="margin-top:24px"><i class="ei ei-briefcase"></i> {{ t('users.budgets.title') }}</div>

              <div style="display:flex;gap:12px;margin-bottom:16px;align-items:flex-end">
                <div class="fg" style="flex:1">
                  <label class="fl" for="f-users-25">{{ t('users.budgets.year') }}</label>
                  <select id="f-users-25" class="fsel" [(ngModel)]="budgetYear" (ngModelChange)="loadBudgets()">
                    @for (y of budgetYears; track y) { <option [value]="y">{{ y }}</option> }
                  </select>
                </div>
                <div class="fg" style="flex:1">
                  <label class="fl" for="f-users-26">{{ t('users.budgets.periodType') }}</label>
                  <select id="f-users-26" class="fsel" [(ngModel)]="budgetPeriodType" (ngModelChange)="onBudgetPeriodTypeChange()">
                    <option value="month">{{ t('users.budgets.monthly') }}</option>
                    <option value="quarter">{{ t('users.budgets.quarterly') }}</option>
                  </select>
                </div>
              </div>

              @if (budgetsLoading) {
                <div style="text-align:center;padding:16px;color:var(--gray-400);font-size:12px">{{ 'states.loading' | transloco }}</div>
              } @else {

              <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:12px"
                   [style.grid-template-columns]="budgetPeriodType === 'quarter' ? 'repeat(2,1fr)' : 'repeat(3,1fr)'">
                @for (p of budgetPeriods(); track p.num) {
                  <div style="background:var(--gray-50);border-radius:12px;padding:8px">
                    <div style="font-size:10px;font-weight:700;color:var(--gray-500);text-transform:uppercase;margin-bottom:4px">{{ p.label }}</div>
                    <div style="display:flex;gap:4px;align-items:center">
                      <input type="number" min="0" step="1000"
                             class="fi" style="width:100%;box-sizing:border-box;font-size:12px;padding:4px 8px;text-align:right"
                             [value]="getBudgetAmount(p.num)"
                             (change)="onBudgetAmountChange(p.num, $event)">
                    </div>
                  </div>
                }
              </div>

              <!-- Waluta + Suma roczna -->
              <div style="display:flex;gap:12px;align-items:flex-end">
                <div class="fg" style="width:100px">
                  <label class="fl" for="f-users-27">{{ t('users.budgets.currency') }}</label>
                  <select id="f-users-27" class="fsel" [(ngModel)]="budgetCurrency">
                    <option value="PLN">PLN</option>
                    <option value="EUR">EUR</option>
                    <option value="USD">USD</option>
                    <option value="GBP">GBP</option>
                    <option value="CHF">CHF</option>
                  </select>
                </div>
                <div style="flex:1;background:var(--orange-pale);border-radius:12px;padding:10px 16px;display:flex;justify-content:space-between;align-items:center">
                  <span style="font-size:12px;font-weight:700;color:var(--orange-dark)">{{ t('users.budgets.annualTotal') }}</span>
                  <span style="font-family:'Sora',sans-serif;font-size:16px;font-weight:700;color: var(--orange-text)">{{ budgetAnnualTotal | number:'1.0-0' }} {{ budgetCurrency }}</span>
                </div>
              </div>

              @if (budgetDirty) {
                <div style="display:flex;gap:8px;margin-top:20px">
                  <button class="btn btn-p" style="flex:1" [disabled]="budgetSaving" (click)="saveBudgets()">
                    @if (budgetSaving) { {{ t('users.saving') }} } @else { <i class="ei ei-save"></i> {{ t('users.budgets.save') }} }
                  </button>
                  <button class="btn btn-g" (click)="loadBudgets()">{{ 'actions.cancel' | transloco }}</button>
                </div>
              }

              } <!-- /if not loading -->
            }
            <!-- ───────────────────────────────────────────────────────────────────────── -->

            @if (isAdmin()) {
              <div class="sec-title" style="margin-top:24px">{{ t('users.roles.title', { count: (selected()!.roles ?? []).length }) }}</div>
              @for (role of selected()!.roles ?? []; track role.role_id) {
                <div style="display:flex;align-items:center;gap:12px;padding:8px 0;border-bottom:1px solid var(--gray-100)">
                  <wt-group-pill [name]="role.group_display || role.group_name" />
                  <span class="badge" [class]="role.access_level === 'full' ? 's-signed' : 's-new'">{{ role.access_level }}</span>
                  <span style="flex:1"></span>
                  <button class="btn btn-d btn-sm" (click)="removeRole(role.role_id)">{{ t('users.remove') }}</button>
                </div>
              }

              <div class="sec-title" style="margin-top:24px">{{ t('users.roles.assignTitle') }}</div>
              <div style="display:flex;gap:8px;align-items:flex-end">
                <div class="fg" style="flex:1">
                  <label class="fl" for="f-users-28">{{ t('users.roles.group') }}</label>
                  <select id="f-users-28" class="fsel" [(ngModel)]="newRoleGroup" [class.fi-err]="roleSubmitted && !newRoleGroup">
                    <option value="">{{ t('users.chooseGroup') }}</option>
                    @for (g of groups(); track g.id) { <option [value]="g.id">{{ g.display_name | tenantLabel:'groups' }}</option> }
                  </select>
                  @if (roleSubmitted && !newRoleGroup) { <span class="ferr" role="alert">{{ t('users.errors.chooseGroup') }}</span> }
                </div>
                <div class="fg" style="width:120px">
                  <label class="fl" for="f-users-29">{{ t('users.access') }}</label>
                  <select id="f-users-29" class="fsel" [(ngModel)]="newRoleAccess">
                    <option value="read">{{ t('users.accessLevels.read') }}</option>
                    <option value="full">{{ t('users.accessLevels.full') }}</option>
                  </select>
                </div>
                <button class="btn btn-p" (click)="assignRole()">{{ t('users.roles.assign') }}</button>
              </div>

              <!-- Granty widoczności CRM — celowo osobno od „Role w grupach":
                   grant nie dodaje usera do grupy, tylko rozszerza jego widok
                   na rekordy AKTUALNYCH członków grupy docelowej. -->
              <div class="sec-title" style="margin-top:24px">
                {{ t('users.grants.title', { count: (selected()!.visibility_grants ?? []).length }) }}
              </div>
              @for (grant of selected()!.visibility_grants ?? []; track grant.id) {
                <div style="display:flex;align-items:center;gap:12px;padding:8px 0;border-bottom:1px solid var(--gray-100)">
                  <wt-group-pill [name]="grant.group_display || grant.group_name" />
                  <span style="font-size:12px;color:var(--gray-600)">{{ moduleLabel(grant.module) }}</span>
                  <span class="badge" [class]="grant.access_level === 'full' ? 's-signed' : 's-new'">{{ grant.access_level }}</span>
                  <span style="flex:1"></span>
                  <button class="btn btn-d btn-sm" (click)="removeVisibilityGrant(grant.id)">{{ t('users.remove') }}</button>
                </div>
              }

              <div class="sec-title" style="margin-top:24px">{{ t('users.grants.addTitle') }}</div>
              <div style="display:flex;gap:8px;align-items:flex-end">
                <div class="fg" style="flex:1">
                  <label class="fl" for="f-users-30">{{ t('users.grants.group') }}</label>
                  <select id="f-users-30" class="fsel" [(ngModel)]="newGrantGroup" [class.fi-err]="grantSubmitted && !newGrantGroup">
                    <option value="">{{ t('users.chooseGroup') }}</option>
                    @for (g of groups(); track g.id) { <option [value]="g.id">{{ g.display_name | tenantLabel:'groups' }}</option> }
                  </select>
                  @if (grantSubmitted && !newGrantGroup) { <span class="ferr" role="alert">{{ t('users.errors.chooseGroup') }}</span> }
                </div>
                <div class="fg" style="width:120px">
                  <label class="fl" for="f-users-31">{{ t('users.grants.module') }}</label>
                  <select id="f-users-31" class="fsel" [(ngModel)]="newGrantModule">
                    <option value="leads">{{ t('users.modules.leads') }}</option>
                    <option value="partners">{{ t('users.modules.partners') }}</option>
                  </select>
                </div>
                <div class="fg" style="width:110px">
                  <label class="fl" for="f-users-32">{{ t('users.access') }}</label>
                  <select id="f-users-32" class="fsel" [(ngModel)]="newGrantAccess">
                    <option value="read">{{ t('users.accessLevels.read') }}</option>
                    <option value="full">{{ t('users.accessLevels.full') }}</option>
                  </select>
                </div>
                <button class="btn btn-p" (click)="addVisibilityGrant()">{{ t('users.grants.add') }}</button>
              </div>
              <div style="font-size:12px;color:var(--gray-500);margin-top:8px">
                {{ t('users.grants.hint') }}
              </div>

              @if (tenantHasProspects() || tenantHasCallAnalysis() || (tenantHasEmailCampaigns() && !selected()!.is_admin)) {
                <div class="sec-title" style="margin-top:24px">{{ t('users.featureAccess.title') }}</div>
              }
              @if (tenantHasProspects()) {
                <div style="display:flex;align-items:center;gap:12px;padding:12px 16px;background:var(--gray-50);border-radius:12px;margin-top:8px">
                  <div style="flex:1">
                    <div style="font-weight:600">{{ t('users.featureAccess.prospects') }}</div>
                    <div style="font-size:12px;color:var(--gray-500)">{{ t('users.featureAccess.prospectsHint') }}</div>
                  </div>
                  <input type="checkbox"
                         [checked]="!!prospectsRole()"
                         (change)="toggleProspectsAccess($any($event.target).checked)">
                </div>
              }
              <!-- Analizator rozmów — uprawnienie imienne (user_feature_access).
                   Admin tenanta ma dostęp zawsze, więc przełącznik nic by u niego
                   nie zmienił i celowo go nie pokazujemy. -->
              @if (tenantHasCallAnalysis() && !selected()!.is_admin) {
                <div style="display:flex;align-items:center;gap:12px;padding:12px 16px;background:var(--gray-50);border-radius:12px;margin-top:8px">
                  <div style="flex:1">
                    <div style="font-weight:600">{{ t('users.featureAccess.callAnalysis') }}</div>
                    <div style="font-size:12px;color:var(--gray-500)">{{ t('users.featureAccess.callAnalysisHint') }}</div>
                  </div>
                  <input type="checkbox"
                         [disabled]="featureSaving()"
                         [checked]="callAnalysisAccess()"
                         (change)="toggleCallAnalysisAccess($any($event.target).checked)">
                </div>
              }
              @if (tenantHasEmailCampaigns() && !selected()!.is_admin) {
                <div style="display:flex;align-items:center;gap:12px;padding:12px 16px;background:var(--gray-50);border-radius:12px;margin-top:8px">
                  <div style="flex:1">
                    <div style="font-weight:600">{{ t('users.featureAccess.emailCampaigns') }}</div>
                    <div style="font-size:12px;color:var(--gray-500)">{{ t('users.featureAccess.emailCampaignsHint') }}</div>
                  </div>
                  <input type="checkbox"
                         [disabled]="featureSaving()"
                         [checked]="emailCampaignsAccess()"
                         (change)="toggleEmailCampaignsAccess($any($event.target).checked)">
                </div>
              }
            }
          </div>

          <div class="pf">
            <button class="btn btn-g" (click)="selected.set(null)">{{ 'actions.close' | transloco }}</button>
            @if (isAdmin() && selected()!.id !== currentUserId()) {
              <button class="btn btn-d" style="margin-left:auto" (click)="deleteUser()">{{ t('users.edit.deleteUser') }}</button>
            }
          </div>
        </div>
      </div>
    }
</ng-container>
  `,
  styles: [`
    #topbar { height:60px;background:var(--surface);border-bottom:1px solid var(--gray-200);display:flex;align-items:center;gap:12px;padding:0 24px;flex-shrink:0; }
    .page-title { font-family:'Sora',sans-serif;font-size:18px;font-weight:700;color:var(--gray-900); }
    .tsp { flex:1; }
    .srch-wrap { position:relative;display:flex;align-items:center; }
    .srch-wrap svg { position:absolute;left:10px;width:15px;height:15px;color:var(--gray-400);pointer-events:none; }
    #content { flex:1;overflow-y:auto;padding:24px; }
    .filter-select { width:auto; min-width:200px; }
    .filters { display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;padding:12px 18px;margin-bottom:16px;background:var(--surface);border-radius:var(--radius);box-shadow:var(--shadow-sm); }
    .thead { display:grid;background:var(--gray-50);border-bottom:1px solid var(--gray-200);padding:0 16px; }
    .th { padding:10px 8px;font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:.5px;color:var(--gray-500);display:flex;align-items:center;gap:4px; }
    .sortable { cursor:pointer;user-select:none; }
    .sortable:hover { color:var(--gray-700); }
    .si { font-size:10px;color:var(--gray-400); }
    .tr { display:grid;padding:0 16px;border-bottom:1px solid var(--gray-100);cursor:pointer;transition:background .1s;align-items:center; }
    .tr:hover { background:var(--gray-50); }
    .td { padding:12px 8px;font-size:14px;color:var(--gray-700);overflow:hidden; }
    .overlay { position:fixed;inset:0;background:rgba(0,0,0,.35);z-index:100;backdrop-filter:blur(2px);display:flex;align-items:flex-start;justify-content:flex-end; }
    .panel { width:580px;height:100vh;background:var(--surface);box-shadow:var(--shadow-lg);overflow-y:auto;display:flex;flex-direction:column;animation:slideIn .2s ease; }
    .ph { padding:20px 24px;border-bottom:1px solid var(--gray-200);display:flex;align-items:center;gap:12px;background:var(--surface);position:sticky;top:0;z-index:1; }
    .pt { font-family:'Sora',sans-serif;font-size:16px;font-weight:700;color:var(--gray-900); }
    .ps { font-size:12px;color:var(--gray-500);margin-top:2px; }
    .pc { margin-left:auto;cursor:pointer;color:var(--gray-400);padding:4px;border-radius:6px; }
    .pc:hover { background:var(--gray-100); }
    .pb { padding:24px;flex:1; }
    .pf { padding:16px 24px;border-top:1px solid var(--gray-200);display:flex;gap:8px;justify-content:flex-end;background:var(--gray-50);position:sticky;bottom:0; }
    .mol { position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:200;display:flex;align-items:center;justify-content:center;backdrop-filter:blur(3px); }
    .mo { background:var(--surface);border-radius:12px;width:540px;max-width:95vw;box-shadow:var(--shadow-lg);overflow:hidden; }
    .moh { padding:20px 24px 16px;border-bottom:1px solid var(--gray-200);display:flex;align-items:center;gap:12px; }
    .moico { width:38px;height:38px;border-radius:10px;display:flex;align-items:center;justify-content:center;flex-shrink:0; }
    .mot { font-family:'Sora',sans-serif;font-size:16px;font-weight:700;color:var(--gray-900); }
    .mos { font-size:12px;color:var(--gray-500);margin-top:2px; }
    .mox { margin-left:auto;cursor:pointer;color:var(--gray-400);padding:4px;border-radius:6px; }
    .mox:hover { background:var(--gray-100); }
    .fgrid { display:grid;grid-template-columns:1fr 1fr;gap:16px; }
    .fg { display:flex;flex-direction:column;gap:4px; }
    .check-field { grid-column:1/-1;display:flex;align-items:center;gap:8px;font-size:14px;color:var(--gray-800);cursor:pointer; }
    .fl { font-size:12px;font-weight:600;color:var(--gray-600); }
    .fi-err { border-color:#ef4444 !important; }
    .ferr { font-size:14px;color:oklch(from #ef4444 max(l, var(--text-min-l)) c h); }
    .sec-title { font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:var(--gray-500);margin-bottom:12px;padding-bottom:8px;border-bottom:1px solid var(--gray-100); }
  `],
})
export class UsersComponent implements OnInit {
  private userSvc     = inject(UserService);
  private groupSvc    = inject(GroupService);
  private toast       = inject(ToastService);
  private readonly confirmDialog = inject(ConfirmService);
  private appSettings = inject(AppSettingsService);
  private crmApi      = inject(CrmApiService);
  private auth        = inject(AuthService);
  private cdr         = inject(ChangeDetectorRef);
  private zone        = inject(NgZone);
  private transloco   = inject(TranslocoService);
  private readonly tenantLabels = inject(TenantDefaultLabels);
  private locale      = inject(LocaleService);

  isSalesManager = computed(() => {
    const u = this.auth.user();
    return !!(u?.is_admin || (u as any)?.crm_role === 'sales_manager');
  });

  isAdmin = computed(() => !!this.auth.user()?.is_admin);
  currentUserId = computed(() => this.auth.user()?.id ?? '');
  tenantHasProspects = computed(() => this.auth.hasFeature('prospects'));

  prospectsRole = computed(() => this.selected()?.roles?.find(r => r.group_name === 'Prospekty'));

  tenantHasCallAnalysis = computed(() => this.auth.hasFeature('call_analysis'));
  callAnalysisAccess = signal(false);
  tenantHasEmailCampaigns = computed(() => this.auth.hasFeature('email_campaigns'));
  emailCampaignsAccess = signal(false);
  featureSaving      = signal(false);

  users      = signal<User[]>([]);
  groups     = signal<GroupProfile[]>([]);
  loading    = signal(true);
  saving     = signal(false);
  total      = signal(0);
  page       = signal(1);
  totalPages = signal(1);
  selected   = signal<User | null>(null);
  showNew    = signal(false);

  search       = '';
  filterGroup  = '';
  filterActive = '';

  sortCol = signal<string>('display_name');
  sortDir = signal<'asc' | 'desc'>('asc');

  sortedUsers = computed(() => {
    const col = this.sortCol();
    const dir = this.sortDir();
    return [...this.users()].sort((a: any, b: any) => {
      let av: any, bv: any;
      switch (col) {
        case 'display_name': av = a.display_name ?? ''; bv = b.display_name ?? ''; break;
        case 'email':        av = a.email ?? '';        bv = b.email ?? ''; break;
        case 'crm_role':     av = a.crm_role ?? '';     bv = b.crm_role ?? ''; break;
        case 'last_login':   av = a.last_login_at ?? ''; bv = b.last_login_at ?? ''; break;
        case 'is_active':    av = a.is_active ? 1 : 0;  bv = b.is_active ? 1 : 0; break;
        default:             av = a.display_name ?? ''; bv = b.display_name ?? '';
      }
      const cmp = typeof av === 'string' ? av.localeCompare(bv, this.locale.activeLocale(), { sensitivity: 'base' }) : av - bv;
      return dir === 'asc' ? cmp : -cmp;
    });
  });

  sortBy(col: string): void {
    if (this.sortCol() === col) this.sortDir.update(d => d === 'asc' ? 'desc' : 'asc');
    else { this.sortCol.set(col); this.sortDir.set('asc'); }
  }

  sortIcon(col: string): string {
    if (this.sortCol() !== col) return '↕';
    return this.sortDir() === 'asc' ? '↑' : '↓';
  }

  editFirst  = '';
  editLast   = '';
  editEmail  = '';        // ★ nowe pole
  editActive = true;
  editAdmin  = false;
  editCrmRole: string = '';   // ★ rola CRM
  emailError = '';        // ★ walidacja inline

  newPasswordVal     = '';
  newPasswordConfirm = '';
  passwordError      = '';
  passwordSaving     = signal(false);

  newRoleGroup  = '';
  roleSubmitted = false;
  grantSubmitted = false;
  newRoleAccess: 'read' | 'full' = 'read';

  newGrantGroup  = '';
  newGrantModule: 'leads' | 'partners' = 'leads';
  newGrantAccess: 'read' | 'full' = 'read';

  newFirst       = '';
  newLast        = '';
  newEmail       = '';
  newActive      = true;
  newAdmin       = false;
  newCrmRole     = '';           // ★ rola CRM dla nowego usera
  newPhone       = '';
  newCompany     = '';
  newUserPassword        = '';
  newUserPasswordConfirm = '';
  newUserPasswordError   = '';
  newExternal    = false;
  newCanCreateProjects = false;
  newCanViewKsefInvoices = false;
  editPhone      = '';
  editCompany    = '';
  editExternal   = false;
  editCanCreateProjects = false;
  editCanViewKsefInvoices = false;
  readonly hasProjectsFeature = computed(() => this.auth.hasFeature('projects'));
  newGroup       = '';
  newGroupAccess: 'read' | 'full' = 'read';
  submitted      = false;

  // ── Planowane Budżety ──────────────────────────────────────────
  budgetYear        = new Date().getFullYear();
  budgetYears       = Array.from({ length: 5 }, (_, i) => new Date().getFullYear() - 1 + i);
  budgetPeriodType: 'month' | 'quarter' = 'month';
  budgetCurrency    = 'PLN';
  budgetsLoading    = false;
  budgetSaving      = false;
  budgetDirty       = false;
  private _budgetData: SalesBudget[]    = [];
  private _budgetDraft: Record<number, number> = {};

  budgetPeriods() {
    if (this.budgetPeriodType === 'month') {
      const shortMonth = new Intl.DateTimeFormat(this.locale.activeLocale(), { month: 'short' });
      return Array.from({ length: 12 }, (_, i) => ({ num: i + 1, label: shortMonth.format(new Date(2000, i, 1)) }));
    }
    return [
      { num: 1, label: 'Q1 (I–III)' },
      { num: 2, label: 'Q2 (IV–VI)' },
      { num: 3, label: 'Q3 (VII–IX)' },
      { num: 4, label: 'Q4 (X–XII)' },
    ];
  }

  get budgetAnnualTotal(): number {
    return Object.values(this._budgetDraft).reduce((s, v) => s + (v || 0), 0);
  }

  getBudgetAmount(num: number): number { return this._budgetDraft[num] ?? 0; }

  onBudgetAmountChange(num: number, ev: Event): void {
    this._budgetDraft[num] = parseFloat((ev.target as HTMLInputElement).value) || 0;
    this.budgetDirty = true;
    this.cdr.markForCheck();
  }

  loadBudgets(): void {
    const u = this.selected(); if (!u) return;
    this.budgetsLoading = true; this.budgetDirty = false; this._budgetDraft = {};
    this.cdr.markForCheck();
    this.crmApi.getSalesBudgets({ user_id: u.id, year: this.budgetYear }).subscribe({
      next: bs => this.zone.run(() => {
        this._budgetData = bs;
        if (bs[0]?.period_type) this.budgetPeriodType = bs[0].period_type;
        if (bs[0]?.currency)    this.budgetCurrency   = bs[0].currency;
        this._budgetDraft = {};
        for (const b of bs) this._budgetDraft[b.period_number] = Number(b.amount);
        this.budgetsLoading = false;
        this.cdr.markForCheck();
      }),
      error: () => this.zone.run(() => { this.budgetsLoading = false; this.cdr.markForCheck(); }),
    });
  }

  onBudgetPeriodTypeChange(): void {
    if (this._budgetData.length && this._budgetData[0].period_type !== this.budgetPeriodType) {
      if (!confirm(this.transloco.translate('admin.users.budgets.changeTypeConfirm', { year: this.budgetYear }))) {
        this.budgetPeriodType = this._budgetData[0].period_type; return;
      }
      const u = this.selected();
      if (u) this.crmApi.deleteSalesBudgetsByUser(u.id, this.budgetYear).subscribe({
        next: () => { this._budgetData = []; this._budgetDraft = {}; this.budgetDirty = false; },
        error: () => this.toast.error(this.transloco.translate('admin.users.budgets.deleteFailed')),
      });
    } else { this._budgetDraft = {}; this.budgetDirty = false; }
  }

  saveBudgets(): void {
    const u = this.selected(); if (!u) return;
    this.budgetSaving = true;
    const entries = Object.entries(this._budgetDraft).map(([k, v]) => ({ num: +k, amt: v || 0 }));
    if (!entries.length) { this.budgetSaving = false; this.budgetDirty = false; return; }
    let pending = entries.length;
    for (const e of entries) {
      this.crmApi.upsertSalesBudget({
        user_id: u.id, year: this.budgetYear,
        period_type: this.budgetPeriodType, period_number: e.num,
        amount: e.amt, currency: this.budgetCurrency,
      }).subscribe({
        next: () => { if (--pending === 0) { this.budgetSaving = false; this.budgetDirty = false; this.loadBudgets(); this.toast.success(this.transloco.translate('admin.users.budgets.saved')); } },
        error: (err) => { this.budgetSaving = false; this.toast.error(localizedApiErrorMessage(err?.error?.error, this.transloco) ?? this.transloco.translate('admin.users.budgets.saveFailed')); },
      });
    }
  }

  private timer: ReturnType<typeof setTimeout> | null = null;

  rolesPreview(user: User): any[] {
    return (user.roles ?? []).slice(0, this.appSettings.get('roles_preview_count'));
  }

  rolesOverflow(user: User): number {
    return Math.max(0, (user.roles ?? []).length - this.appSettings.get('roles_preview_count'));
  }

  ngOnInit(): void {
    this.groupSvc.list().subscribe(g => this.groups.set(g));
    this.load();
  }

  load(): void {
    this.loading.set(true);
    const limit = this.appSettings.get('default_page_size');
    const params: Record<string, string | number> = { page: this.page(), limit };
    if (this.search)              params['search']    = this.search;
    if (this.filterGroup)         params['group_id']  = this.filterGroup;
    if (this.filterActive !== '') params['is_active'] = this.filterActive;

    this.userSvc.list(params).subscribe(res => {
      this.users.set(res.data);
      this.total.set(res.total);
      this.totalPages.set(res.pages);
      this.loading.set(false);
    });
  }

  onSearch(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.page.set(1); this.load(); }, 350);
  }

  setPage(p: number): void { this.page.set(p); this.load(); }

  groupCls(name: string): string {
    const map: Record<string, string> = {
      Management:'g-management', Zarzad:'g-zarzad', Sales:'g-sales', Sprzedaz:'g-sprzedaz',
      Marketing:'g-marketing', HR:'g-hr', Accounting:'g-accounting', Operations:'g-operations',
    };
    return map[name] ?? 'g-operations';
  }

  openNew(): void {
    this.newFirst = ''; this.newLast = ''; this.newEmail = '';
    this.newActive = true; this.newAdmin = false; this.newCrmRole = '';
    this.newPhone = ''; this.newCompany = '';
    this.newUserPassword = ''; this.newUserPasswordConfirm = ''; this.newUserPasswordError = '';
    this.newExternal = false; this.newCanCreateProjects = false; this.newCanViewKsefInvoices = false;
    this.newGroup = ''; this.newGroupAccess = 'read';
    this.submitted = false;
    this.showNew.set(true);
  }

  createUser(): void {
    this.submitted = true;
    if (!this.newFirst || !this.newLast || !this.newEmail) return;

    // Hasło jest opcjonalne — konto bez hasła działa, ale nie zaloguje się,
    // dopóki admin nie ustawi hasła na karcie użytkownika. Jeśli jednak admin
    // je podał, musi być poprawne, bo inaczej założyłby konto z hasłem, którego
    // nie zna.
    this.newUserPasswordError = '';
    if (this.newUserPassword || this.newUserPasswordConfirm) {
      if (this.newUserPassword.length < 8) {
        this.newUserPasswordError = this.transloco.translate('admin.users.password.tooShort');
        return;
      }
      if (this.newUserPassword !== this.newUserPasswordConfirm) {
        this.newUserPasswordError = this.transloco.translate('admin.users.password.mismatch');
        return;
      }
    }
    this.saving.set(true);
    this.userSvc.create({
      first_name: this.newFirst,
      last_name:  this.newLast,
      email:      this.newEmail,
      is_active:  this.newActive,
      is_admin:   this.newAdmin,
      crm_role:   this.newCrmRole || null,
      phone:      this.newPhone.trim() || null,
      company:    this.newCompany.trim() || null,
      is_external: this.newExternal,
      can_create_projects: this.newCanCreateProjects && !this.newExternal,
      can_view_ksef_invoices: this.newCanViewKsefInvoices && !this.newExternal,
      password: this.newUserPassword || null,
    } as any).subscribe({
      next: (user) => {
        if (this.newGroup) {
          this.userSvc.assignRole(user.id, this.newGroup, this.newGroupAccess).subscribe();
        }
        this.users.update(list => [user, ...list]);
        this.total.update(n => n + 1);
        this.showNew.set(false);
        this.saving.set(false);
        this.toast.success(this.transloco.translate('admin.users.create.success', { name: user.display_name }));
      },
      error: (err) => {
        this.saving.set(false);
        this.toast.error(localizedApiErrorMessage(err?.error?.error, this.transloco) ?? this.transloco.translate('admin.users.create.failed'));
      },
    });
  }

  setPassword(): void {
    const u = this.selected();
    if (!u) return;
    this.passwordError = '';
    if (this.newPasswordVal.length < 8) { this.passwordError = this.transloco.translate('admin.users.password.tooShort'); return; }
    if (this.newPasswordVal !== this.newPasswordConfirm) { this.passwordError = this.transloco.translate('admin.users.password.mismatch'); return; }
    this.passwordSaving.set(true);
    this.userSvc.setPassword(u.id, this.newPasswordVal).subscribe({
      next: () => {
        this.passwordSaving.set(false);
        this.newPasswordVal = '';
        this.newPasswordConfirm = '';
        this.toast.success(this.transloco.translate('admin.users.password.saved'));
      },
      error: err => {
        this.passwordSaving.set(false);
        this.passwordError = localizedApiErrorMessage(err?.error?.error, this.transloco) ?? this.transloco.translate('admin.users.password.saveFailed');
      },
    });
  }

  openUser(user: User): void {
    this.callAnalysisAccess.set(false);
    this.emailCampaignsAccess.set(false);
    if ((this.tenantHasCallAnalysis() || this.tenantHasEmailCampaigns()) && !user.is_admin) {
      this.userSvc.getFeatureAccess(user.id).subscribe({
        next: map => {
          this.callAnalysisAccess.set(map['call_analysis'] === true);
          this.emailCampaignsAccess.set(map['email_campaigns'] === true);
        },
        error: () => { this.callAnalysisAccess.set(false); this.emailCampaignsAccess.set(false); },
      });
    }
    this.userSvc.get(user.id).subscribe({
      next: u => {
        this.selected.set(u);
        this.editFirst   = u.first_name;
        this.editLast    = u.last_name;
        this.editEmail   = u.email;
        this.editActive  = u.is_active;
        this.editAdmin   = u.is_admin;
        this.editCrmRole = (u as any).crm_role ?? '';
        this.editPhone      = u.phone ?? '';
        this.editCompany    = u.company ?? '';
        this.editExternal   = u.is_external ?? false;
        this.editCanCreateProjects = u.can_create_projects ?? false;
        this.editCanViewKsefInvoices = u.can_view_ksef_invoices ?? false;
        this.emailError        = '';
        this.newPasswordVal    = '';
        this.newPasswordConfirm = '';
        this.passwordError     = '';
        this.newRoleGroup  = '';
        this.newRoleAccess = 'read';
        this.newGrantGroup  = '';
        this.newGrantModule = 'leads';
        this.newGrantAccess = 'read';
        if (this.isSalesManager() && (u as any).crm_role === 'salesperson') {
          this._budgetDraft = {}; this.budgetDirty = false;
          this.loadBudgets();
        }
      },
      error: err => this.toast.error(localizedApiErrorMessage(err?.error?.error, this.transloco) ?? this.transloco.translate('admin.users.edit.loadFailed')),
    });
  }

  deleteUser(): void {
    const u = this.selected();
    if (!u) return;
    this.confirmDialog.ask(this.transloco.translate('admin.users.edit.deleteConfirm', { name: u.display_name, email: u.email }), { danger: true }).then(ok => {
      if (!ok) return;
      this.userSvc.delete(u.id).subscribe({
        next: () => {
          this.users.update(list => list.filter(x => x.id !== u.id));
          this.total.update(n => n - 1);
          this.selected.set(null);
          this.toast.success(this.transloco.translate('admin.users.edit.deleted'));
        },
        error: err => this.toast.error(localizedApiErrorMessage(err?.error?.error, this.transloco) ?? this.transloco.translate('admin.users.edit.deleteFailed')),
      });
    });
  }

  saveUser(): void {
    const u = this.selected();
    if (!u) return;

    // Walidacja email
    if (!this.editEmail || !this.editEmail.includes('@')) {
      this.emailError = this.transloco.translate('admin.users.edit.emailInvalid');
      return;
    }
    this.emailError = '';

    this.userSvc.update(u.id, {
      first_name: this.editFirst,
      last_name:  this.editLast,
      email:      this.editEmail,
      is_active:  this.editActive,
      is_admin:   this.editAdmin,
      crm_role:   this.editCrmRole || null,
      phone:      this.editPhone.trim() || null,
      company:    this.editCompany.trim() || null,
      is_external: this.editExternal,
      can_create_projects: this.editCanCreateProjects && !this.editExternal,
      can_view_ksef_invoices: this.editCanViewKsefInvoices && !this.editExternal,
    } as any).subscribe({
      next: updated => {
        this.selected.set({ ...u, ...updated });
        this.users.update(list => list.map(x => x.id === u.id ? { ...x, ...updated, crm_role: (updated as any).crm_role } : x));
        this.toast.success(this.transloco.translate('admin.users.edit.updated'));
      },
      error: err => {
        const msg: string = err?.error?.error ?? '';
        // Backend zwraca błąd unique constraint jeśli email zajęty
        if (msg.toLowerCase().includes('email') || msg.toLowerCase().includes('duplicate') || msg.toLowerCase().includes('unique')) {
          this.emailError = this.transloco.translate('admin.users.edit.emailTaken');
        } else {
          this.toast.error(localizedApiErrorMessage(msg || undefined, this.transloco) || this.transloco.translate('admin.users.edit.updateFailed'));
        }
      },
    });
  }

  assignRole(): void {
    const u = this.selected();
    if (!u) return;
    this.roleSubmitted = !this.newRoleGroup;
    if (!this.newRoleGroup) return;
    this.userSvc.assignRole(u.id, this.newRoleGroup, this.newRoleAccess).subscribe(role => {
      const group = this.groups().find(g => g.id === this.newRoleGroup);
      const newRole = { ...role, group_name: group?.name ?? '', group_display: group?.display_name ?? '' };
      this.selected.update(s => s ? { ...s, roles: [...(s.roles ?? []), newRole] } : s);
      this.newRoleGroup = '';
      this.toast.success(this.transloco.translate('admin.users.roles.assigned'));
    });
  }

  removeRole(roleId: string): void {
    const u = this.selected();
    if (!u) return;
    this.userSvc.removeRole(u.id, roleId).subscribe({
      next: () => {
        this.selected.update(s => s ? { ...s, roles: (s.roles ?? []).filter(r => r.role_id !== roleId) } : s);
        this.toast.success(this.transloco.translate('admin.users.roles.removed'));
      },
      error: err => this.toast.error(localizedApiErrorMessage(err?.error?.error, this.transloco) ?? this.transloco.translate('admin.users.roles.removeFailed')),
    });
  }

  moduleLabel(module: 'leads' | 'partners'): string {
    return this.transloco.translate('admin.users.modules.' + module);
  }

  grantTooltip(grant: VisibilityGrant): string {
    return this.transloco.translate('admin.users.grants.tooltip', {
      group: this.tenantLabels.label('groups', grant.group_display || grant.group_name),
      module: this.moduleLabel(grant.module),
      access: this.transloco.translate(grant.access_level === 'full' ? 'admin.users.grants.tooltipAccess.full' : 'admin.users.grants.tooltipAccess.read'),
    });
  }

  addVisibilityGrant(): void {
    const u = this.selected();
    if (!u) return;
    this.grantSubmitted = !this.newGrantGroup;
    if (!this.newGrantGroup) return;
    this.userSvc
      .addVisibilityGrant(u.id, this.newGrantGroup, this.newGrantModule, this.newGrantAccess)
      .subscribe({
        next: grant => {
          const group = this.groups().find(g => g.id === this.newGrantGroup);
          const saved: VisibilityGrant = {
            ...grant,
            group_name:    grant.group_name    ?? group?.name ?? '',
            group_display: grant.group_display ?? group?.display_name ?? null,
          };
          // Upsert po stronie serwera (ON CONFLICT) — ta sama para grupa+moduł
          // podmienia poziom dostępu, nie tworzy drugiego wiersza.
          this.applyGrants(u.id, prev => [
            ...prev.filter(g => !(g.target_group_id === saved.target_group_id && g.module === saved.module)),
            saved,
          ]);
          this.newGrantGroup = '';
          this.toast.success(this.transloco.translate('admin.users.grants.added'));
        },
        error: err => this.toast.error(localizedApiErrorMessage(err?.error?.error, this.transloco) ?? this.transloco.translate('admin.users.grants.addFailed')),
      });
  }

  removeVisibilityGrant(grantId: string): void {
    const u = this.selected();
    if (!u) return;
    this.userSvc.removeVisibilityGrant(u.id, grantId).subscribe({
      next: () => {
        this.applyGrants(u.id, prev => prev.filter(g => g.id !== grantId));
        this.toast.success(this.transloco.translate('admin.users.grants.removed'));
      },
      error: err => this.toast.error(localizedApiErrorMessage(err?.error?.error, this.transloco) ?? this.transloco.translate('admin.users.grants.removeFailed')),
    });
  }

  // Analizator rozmów — uprawnienie imienne, osobny mechanizm niż Prospekty
  // (tam dostęp daje członkostwo w grupie „Prospekty"). Przy błędzie wracamy do
  // poprzedniego stanu, żeby przełącznik nie pokazywał czegoś, czego nie zapisano.
  toggleEmailCampaignsAccess(checked: boolean): void {
    const u = this.selected();
    if (!u) return;
    const previous = this.emailCampaignsAccess();
    this.emailCampaignsAccess.set(checked);
    this.featureSaving.set(true);
    this.userSvc.setFeatureAccess(u.id, 'email_campaigns', checked).subscribe({
      next: () => {
        this.featureSaving.set(false);
        this.toast.success(this.transloco.translate(
          checked ? 'admin.users.featureAccess.emailCampaignsEnabled'
                  : 'admin.users.featureAccess.emailCampaignsDisabled'));
      },
      error: () => {
        this.featureSaving.set(false);
        this.emailCampaignsAccess.set(previous);
        this.toast.error(this.transloco.translate('admin.users.featureAccess.saveFailed'));
      },
    });
  }

  toggleCallAnalysisAccess(checked: boolean): void {
    const u = this.selected();
    if (!u) return;
    const previous = this.callAnalysisAccess();
    this.callAnalysisAccess.set(checked);
    this.featureSaving.set(true);
    this.userSvc.setFeatureAccess(u.id, 'call_analysis', checked).subscribe({
      next: () => {
        this.featureSaving.set(false);
        this.toast.success(this.transloco.translate(
          checked ? 'admin.users.featureAccess.callAnalysisEnabled'
                  : 'admin.users.featureAccess.callAnalysisDisabled'));
      },
      error: err => {
        this.featureSaving.set(false);
        this.callAnalysisAccess.set(previous);
        this.toast.error(this.transloco.translate('admin.users.featureAccess.saveFailed'));
      },
    });
  }

  // Granty są pokazywane i w panelu, i jako pigułki na liście — obie kopie muszą
  // się zmienić, inaczej lista zostaje z nieaktualnym stanem do przeładowania.
  private applyGrants(userId: string, fn: (prev: VisibilityGrant[]) => VisibilityGrant[]): void {
    this.selected.update(s => s && s.id === userId ? { ...s, visibility_grants: fn(s.visibility_grants ?? []) } : s);
    this.users.update(list => list.map(x =>
      x.id === userId ? { ...x, visibility_grants: fn(x.visibility_grants ?? []) } : x,
    ));
  }

  // "Feature Access" to przyjazny checkbox nad tym samym mechanizmem co Group
  // Roles — włączenie dodaje usera do grupy "Prospekty" (access_level 'full'),
  // wyłączenie usuwa tę rolę. Celowo nie ma osobnej tabeli uprawnień.
  toggleProspectsAccess(checked: boolean): void {
    const u = this.selected();
    if (!u) return;
    if (checked) {
      const existingGroup = this.groups().find(g => g.name === 'Prospekty');
      const assign = (group: GroupProfile) => {
        this.userSvc.assignRole(u.id, group.id, 'full').subscribe(role => {
          const newRole = { ...role, group_name: group.name, group_display: group.display_name };
          this.selected.update(s => s ? { ...s, roles: [...(s.roles ?? []), newRole] } : s);
          this.toast.success(this.transloco.translate('admin.users.featureAccess.prospectsEnabled'));
        });
      };
      if (existingGroup) {
        assign(existingGroup);
      } else {
        // Grupa jeszcze nie istnieje dla tego tenanta (np. pierwszy raz włączamy
        // Prospekty) — tworzymy ją tak samo jak zrobiłaby to migracja dogfoodingowa.
        this.groupSvc.create({
          name: 'Prospekty',
          display_name: 'Prospekty',
          description: this.transloco.translate('admin.users.featureAccess.prospectsGroupDescription'),
          is_active: true,
        }).subscribe(group => {
          this.groups.update(gs => [...gs, group]);
          assign(group);
        });
      }
    } else {
      const existing = this.prospectsRole();
      if (!existing) return;
      this.userSvc.removeRole(u.id, existing.role_id).subscribe({
        next: () => {
          this.selected.update(s => s ? { ...s, roles: (s.roles ?? []).filter(r => r.role_id !== existing.role_id) } : s);
          this.toast.success(this.transloco.translate('admin.users.featureAccess.prospectsDisabled'));
        },
        error: err => this.toast.error(localizedApiErrorMessage(err?.error?.error, this.transloco) ?? this.transloco.translate('admin.users.roles.removeFailed')),
      });
    }
  }
}
