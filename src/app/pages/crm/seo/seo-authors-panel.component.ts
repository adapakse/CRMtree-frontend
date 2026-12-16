import { ChangeDetectionStrategy, Component, EventEmitter, OnInit, Output, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { LucideTrash2 } from '@lucide/angular';
import { TranslocoDirective, TranslocoPipe, TranslocoService, provideTranslocoScope } from '@jsverse/transloco';
import { CrmSeoService, SeoAuthor } from '../../../core/services/crm-seo.service';
import { ToastService } from '../../../core/services/toast.service';
import { normalizeLinkedinUrl } from '../../../shared/utils/linkedin-url.util';
import { FormErrorSummaryComponent } from '../../../shared/forms/form-error-summary.component';
import { localizedApiErrorMessage } from '../../../core/services/api-error.util';

@Component({
  selector: 'wt-seo-authors-panel',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, LucideTrash2, TranslocoDirective, TranslocoPipe, FormErrorSummaryComponent],
  providers: [provideTranslocoScope('crm')],
  template: `
    <ng-container *transloco="let t; prefix: 'crm'">
    <div class="author-grid">
      @for (a of authors(); track a.id) {
        <div class="author-card" [class.inactive]="!a.is_active">
          @if (editingId() === a.id) {
            <label class="field-label">{{ t('seo.authors.fields.fullName') }} <span class="required-star">*</span></label>
            <input class="field-input" [(ngModel)]="editName" [class.fi-err]="editSubmitted && !editName.trim()">
            @if (editSubmitted && !editName.trim()) { <span class="ferr">{{ t('fieldErrors.fullName') }}</span> }
            <label class="field-label">{{ t('seo.authors.fields.jobTitle') }}</label>
            <input class="field-input" [(ngModel)]="editJobTitle" [placeholder]="t('seo.authors.placeholders.jobTitleEdit')">
            <label class="field-label">{{ t('seo.authors.fields.bio') }}</label>
            <textarea class="field-input" rows="3" [(ngModel)]="editBio"></textarea>
            <label class="field-label">{{ t('seo.authors.fields.photo') }}</label>
            <div class="photo-upload-row">
              @if (photoSrc(a); as src) { <img class="author-photo" [src]="src" alt=""> }
              <input #photoInput type="file" accept="image/jpeg,image/png,image/webp" (change)="uploadPhoto(a.id, photoInput)" [disabled]="uploadingPhoto()">
            </div>
            <label class="field-label">{{ t('seo.authors.fields.linkedinProfile') }}</label>
            <input class="field-input" [(ngModel)]="editLinkedinUrl" placeholder="https://linkedin.com/in/...">
            <div class="author-edit-actions">
              @if (editSubmitted) { <wt-form-error-summary [count]="editName.trim() ? 0 : 1" /> }
              <button type="button" class="btn btn-g btn-sm" (click)="saveEdit(a.id)" [disabled]="savingEdit()">
                @if (savingEdit()) { {{ t('seo.authors.actions.saving') }} } @else { {{ 'actions.save' | transloco }} }
              </button>
              <button type="button" class="btn btn-g btn-sm" (click)="cancelEdit()">{{ 'actions.cancel' | transloco }}</button>
            </div>
          } @else {
            <div class="author-card-top">
              @if (photoSrc(a); as src) { <img class="author-photo" [src]="src" alt=""> }
              <div class="author-heading">
                <span class="author-name">{{ a.full_name }}</span>
                @if (a.job_title) { <span class="author-job-title">{{ a.job_title }}</span> }
              </div>
            </div>
            @if (a.bio) { <p class="author-bio">{{ a.bio }}</p> }
            @if (a.linkedin_url) {
              <a class="author-linkedin" [href]="a.linkedin_url" target="_blank" rel="noopener noreferrer" [title]="t('seo.authors.fields.linkedinProfile')" [attr.aria-label]="t('seo.authors.fields.linkedinProfile')">
                <svg class="linkedin-icon" viewBox="0 0 24 24" width="21" height="21" fill="currentColor" aria-hidden="true">
                  <path d="M20.45 20.45h-3.56v-5.57c0-1.33-.02-3.03-1.85-3.03-1.85 0-2.14 1.45-2.14 2.94v5.66H9.34V9h3.41v1.56h.05c.48-.9 1.64-1.85 3.37-1.85 3.6 0 4.27 2.37 4.27 5.45v6.29zM5.34 7.43a2.07 2.07 0 1 1 0-4.13 2.07 2.07 0 0 1 0 4.13zM7.12 20.45H3.56V9h3.56v11.45z"/>
                </svg>
              </a>
            }
            @if (!a.is_active) { <span class="author-inactive-badge">{{ t('seo.authors.inactiveBadge') }}</span> }
            <div class="author-card-actions">
              <button type="button" class="btn btn-g btn-sm" (click)="startEdit(a)">{{ t('seo.authors.actions.edit') }}</button>
              @if (a.is_active) {
                <button type="button" class="btn btn-g btn-sm" (click)="toggleActive(a)">{{ t('seo.authors.actions.deactivate') }}</button>
              } @else {
                <button type="button" class="btn btn-g btn-sm" (click)="toggleActive(a)">{{ t('seo.authors.actions.activate') }}</button>
              }
              <button type="button" class="btn-delete" (click)="remove(a.id)" [title]="t('seo.authors.actions.delete')" [attr.aria-label]="t('seo.authors.actions.delete')">
                <svg lucideTrash2 [size]="14"></svg>
              </button>
            </div>
          }
        </div>
      }
      <div class="author-card author-card-new">
        @if (adding()) {
          <label class="field-label">{{ t('seo.authors.fields.fullName') }} <span class="required-star">*</span></label>
          <input class="field-input" [(ngModel)]="newName" [placeholder]="t('seo.authors.placeholders.fullName')" [class.fi-err]="newSubmitted && !newName.trim()">
          @if (newSubmitted && !newName.trim()) { <span class="ferr">{{ t('fieldErrors.fullName') }}</span> }
          <label class="field-label">{{ t('seo.authors.fields.jobTitle') }}</label>
          <input class="field-input" [(ngModel)]="newJobTitle" [placeholder]="t('seo.authors.placeholders.jobTitleNew')">
          <label class="field-label">{{ t('seo.authors.fields.bio') }}</label>
          <textarea class="field-input" rows="3" [(ngModel)]="newBio" [placeholder]="t('seo.authors.placeholders.bio')"></textarea>
          <label class="field-label">{{ t('seo.authors.fields.photo') }}</label>
          <input #newPhotoInput type="file" accept="image/jpeg,image/png,image/webp"
                 (change)="onNewPhotoSelected(newPhotoInput)">
          <label class="field-label">{{ t('seo.authors.fields.linkedinProfile') }}</label>
          <input class="field-input" [(ngModel)]="newLinkedinUrl" placeholder="https://linkedin.com/in/...">
          <div class="author-edit-actions">
            @if (newSubmitted) { <wt-form-error-summary [count]="newName.trim() ? 0 : 1" /> }
            <button type="button" class="btn btn-g btn-sm" (click)="add()" [disabled]="savingNew()">
              @if (savingNew()) { {{ t('seo.authors.actions.adding') }} } @else { {{ t('seo.authors.actions.add') }} }
            </button>
            <button type="button" class="btn btn-g btn-sm" (click)="adding.set(false)">{{ 'actions.cancel' | transloco }}</button>
          </div>
        } @else {
          <button type="button" class="btn-add-author" (click)="newSubmitted = false; adding.set(true)">{{ t('seo.authors.actions.addNew') }}</button>
        }
      </div>
    </div>
    @if (authors().length === 0 && !adding()) {
      <p class="empty">{{ t('seo.authors.empty') }}</p>
    }
    </ng-container>
  `,
  styles: [`
    .author-grid { display:grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 0.6rem; align-items: start; }
    .author-card { border: 1px solid var(--gray-200); border-radius: var(--radius); padding: 0.7rem 0.85rem; background: var(--surface); }
    .author-card.inactive { opacity: 0.6; }
    .author-card-top { display:flex; align-items:center; gap: 0.6rem; }
    .author-photo { width: 40px; height: 40px; border-radius: 50%; object-fit: cover; flex-shrink: 0; }
    .author-heading { display:flex; flex-direction: column; min-width: 0; }
    .author-name { font-size: 0.85rem; font-weight: 700; color: var(--gray-900); }
    .author-job-title { font-size: 0.72rem; color: var(--gray-500); }
    .author-bio { font-size: 0.78rem; color: var(--gray-600); margin: 0.5rem 0 0; line-height: 1.4; }
    .author-linkedin { display: inline-flex; align-items: center; margin-top: 0.5rem; color: oklch(from #0a66c2 max(l, var(--text-min-l)) c h); }
    .author-linkedin:hover { opacity: 0.75; }
    .linkedin-icon { flex-shrink: 0; }
    .author-inactive-badge {
      display: inline-block; margin-top: 0.5rem; font-size: 0.68rem; font-weight: 700; text-transform: uppercase;
      letter-spacing: .03em; padding: 0.15em 0.55em; border-radius: 4px; background: var(--gray-100); color: var(--gray-600);
    }
    .author-card-actions { display: flex; align-items: center; justify-content: flex-end; gap: 0.3rem; margin-top: 0.6rem; }
    .author-edit-actions { display: flex; gap: 0.5rem; margin-top: 0.6rem; }
    .author-card .field-label { display: block; font-size: 0.72rem; font-weight: 600; color: var(--gray-700); margin: 0.45rem 0 0.2rem; }
    .author-card .field-label:first-child { margin-top: 0; }
    .author-card .field-input { width: 100%; border: 1.5px solid var(--gray-200); border-radius: 10px; padding: 0.4rem 0.55rem; font-family: inherit; font-size: 0.8rem; }
    .required-star { color: oklch(from #dc2626 max(l, var(--text-min-l)) c h); }
    .author-card-new { display: flex; flex-direction: column; justify-content: center; border-style: dashed; }
    .btn-add-author {
      border: none; background: transparent; color: var(--gray-500); font-weight: 600; font-size: 0.85rem;
      cursor: pointer; padding: 1rem 0; width: 100%; text-align: center;
    }
    .btn-add-author:hover { color: var(--orange-dark); }
    .btn-delete {
      display: inline-flex; align-items: center; justify-content: center;
      border: none; border-radius: 9px; background: color-mix(in srgb, #fee2e2 var(--tint-mix), var(--surface)); color: oklch(from #991b1b max(l, var(--text-min-l)) c h);
      cursor: pointer; padding: 4px 10px; flex-shrink: 0;
    }
    .btn-delete:hover { background: color-mix(in srgb, #fecaca var(--tint-mix), var(--surface)); }
    .empty { color: var(--gray-500); font-size: 0.82rem; margin: 0.75rem 0 0; }
    .photo-upload-row { display: flex; align-items: center; gap: 0.6rem; }
    .photo-upload-row input[type="file"] { font-size: 0.75rem; flex: 1; min-width: 0; }
    .hint { font-size: 0.75rem; color: var(--gray-500); margin: 0.45rem 0 0; }
  `],
})
export class SeoAuthorsPanelComponent implements OnInit {
  @Output() authorsChanged = new EventEmitter<void>();

  private seoService = inject(CrmSeoService);
  private toast = inject(ToastService);
  private transloco = inject(TranslocoService);

  readonly authors = signal<SeoAuthor[]>([]);

  readonly editingId = signal<number | null>(null);
  readonly savingEdit = signal(false);
  readonly uploadingPhoto = signal(false);
  editName = '';
  editSubmitted = false;
  newSubmitted = false;
  editJobTitle = '';
  editBio = '';
  editLinkedinUrl = '';

  readonly adding = signal(false);
  readonly savingNew = signal(false);
  newName = '';
  newJobTitle = '';
  newBio = '';
  newLinkedinUrl = '';
  newPhotoFile: File | null = null;

  ngOnInit(): void {
    this.load();
  }

  private load(): void {
    this.seoService.authors().subscribe((a) => this.authors.set(a));
  }

  startEdit(a: SeoAuthor): void {
    this.editSubmitted = false;
    this.editingId.set(a.id);
    this.editName = a.full_name;
    this.editJobTitle = a.job_title ?? '';
    this.editBio = a.bio ?? '';
    this.editLinkedinUrl = a.linkedin_url ?? '';
  }

  cancelEdit(): void {
    this.editingId.set(null);
  }

  photoSrc(a: SeoAuthor): string | null {
    return this.seoService.authorPhotoSrc(a);
  }

  uploadPhoto(id: number, input: HTMLInputElement): void {
    const file = input.files?.[0];
    if (!file) return;
    this.uploadingPhoto.set(true);
    this.seoService.uploadAuthorPhoto(id, file).subscribe({
      next: (updated) => {
        this.uploadingPhoto.set(false);
        input.value = '';
        this.authors.update((list) => list.map((a) => (a.id === id ? updated : a)));
        this.toast.success(this.transloco.translate('crm.seo.authors.toasts.photoUploaded'));
      },
      error: (err) => {
        this.uploadingPhoto.set(false);
        input.value = '';
        this.toast.error(localizedApiErrorMessage(err?.error?.error, this.transloco) ?? this.transloco.translate('crm.seo.authors.toasts.photoUploadFailed'));
      },
    });
  }

  saveEdit(id: number): void {
    const full_name = this.editName.trim();
    if (!full_name) {
      this.editSubmitted = true;
      return;
    }
    this.savingEdit.set(true);
    this.seoService.updateAuthor(id, {
      full_name,
      job_title: this.editJobTitle.trim() || null,
      bio: this.editBio.trim() || null,
      linkedin_url: normalizeLinkedinUrl(this.editLinkedinUrl),
    }).subscribe({
      next: () => {
        this.savingEdit.set(false);
        this.editingId.set(null);
        this.toast.success(this.transloco.translate('crm.seo.authors.toasts.updated'));
        this.load();
        this.authorsChanged.emit();
      },
      error: (err) => {
        this.savingEdit.set(false);
        this.toast.error(localizedApiErrorMessage(err?.error?.error, this.transloco) ?? this.transloco.translate('crm.seo.authors.toasts.saveFailed'));
      },
    });
  }

  toggleActive(a: SeoAuthor): void {
    this.seoService.updateAuthor(a.id, { is_active: !a.is_active }).subscribe({
      next: () => { this.load(); this.authorsChanged.emit(); },
      error: (err) => this.toast.error(localizedApiErrorMessage(err?.error?.error, this.transloco) ?? this.transloco.translate('crm.seo.authors.toasts.statusChangeFailed')),
    });
  }

  remove(id: number): void {
    this.seoService.deleteAuthor(id).subscribe({
      next: () => { this.toast.info(this.transloco.translate('crm.seo.authors.toasts.deleted')); this.load(); this.authorsChanged.emit(); },
      error: (err) => this.toast.error(localizedApiErrorMessage(err?.error?.error, this.transloco) ?? this.transloco.translate('crm.seo.authors.toasts.deleteFailed')),
    });
  }

  onNewPhotoSelected(input: HTMLInputElement): void {
    this.newPhotoFile = input.files?.[0] ?? null;
  }

  add(): void {
    const full_name = this.newName.trim();
    if (!full_name) {
      this.newSubmitted = true;
      return;
    }
    this.savingNew.set(true);
    this.seoService.addAuthor({
      full_name,
      job_title: this.newJobTitle.trim() || null,
      bio: this.newBio.trim() || null,
      photo_url: null,
      linkedin_url: normalizeLinkedinUrl(this.newLinkedinUrl),
    }, this.newPhotoFile).subscribe({
      next: () => {
        this.savingNew.set(false);
        this.adding.set(false);
        this.newName = '';
        this.newJobTitle = '';
        this.newBio = '';
        this.newLinkedinUrl = '';
        this.newPhotoFile = null;
        this.toast.success(this.transloco.translate('crm.seo.authors.toasts.added'));
        this.load();
        this.authorsChanged.emit();
      },
      error: (err) => {
        this.savingNew.set(false);
        this.toast.error(localizedApiErrorMessage(err?.error?.error, this.transloco) ?? this.transloco.translate('crm.seo.authors.toasts.addFailed'));
      },
    });
  }
}
