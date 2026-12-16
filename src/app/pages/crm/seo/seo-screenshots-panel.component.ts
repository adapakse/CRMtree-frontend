import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { LucideTrash2 } from '@lucide/angular';
import { TranslocoDirective, TranslocoPipe, TranslocoService, provideTranslocoScope } from '@jsverse/transloco';
import { CrmSeoService, SeoScreenshot } from '../../../core/services/crm-seo.service';
import { ToastService } from '../../../core/services/toast.service';
import { FormErrorSummaryComponent } from '../../../shared/forms/form-error-summary.component';
import { ConfirmService } from '../../../core/services/confirm.service';
import { localizedApiErrorMessage } from '../../../core/services/api-error.util';

@Component({
  selector: 'wt-seo-screenshots-panel',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, LucideTrash2, TranslocoDirective, TranslocoPipe, FormErrorSummaryComponent],
  providers: [provideTranslocoScope('crm')],
  template: `
    <ng-container *transloco="let t; prefix: 'crm'">
    <p class="hint">
      {{ t('seo.screenshots.hint') }}
    </p>
    <div class="shot-grid">
      @for (s of screenshots(); track s.id) {
        <div class="shot-card">
          <img class="shot-img" [src]="seoService.screenshotSrc(s.id)" [alt]="s.caption" loading="lazy">
          @if (editingId() === s.id) {
            <label class="field-label" [for]="'tag-' + s.id">{{ t('seo.screenshots.fields.feature') }}</label>
            <input class="field-input" [id]="'tag-' + s.id" [(ngModel)]="editTag" [class.fi-err]="editSubmitted && !editTag.trim()">
            @if (editSubmitted && !editTag.trim()) { <span class="ferr">{{ t('fieldErrors.featureTag') }}</span> }
            <label class="field-label" [for]="'caption-' + s.id">{{ t('seo.screenshots.fields.caption') }}</label>
            <input class="field-input" [id]="'caption-' + s.id" [(ngModel)]="editCaption" [class.fi-err]="editSubmitted && !editCaption.trim()">
            @if (editSubmitted && !editCaption.trim()) { <span class="ferr">{{ t('fieldErrors.caption') }}</span> }
            @if (editSubmitted) { <wt-form-error-summary [count]="(editTag.trim() ? 0 : 1) + (editCaption.trim() ? 0 : 1)" /> }
            <div class="card-actions">
              <button type="button" class="btn btn-g btn-sm" (click)="saveEdit(s.id)">{{ 'actions.save' | transloco }}</button>
              <button type="button" class="btn btn-g btn-sm" (click)="editingId.set(null)">{{ 'actions.cancel' | transloco }}</button>
            </div>
          } @else {
            <span class="shot-tag">{{ s.feature_tag }}</span>
            <p class="shot-caption">{{ s.caption }}</p>
            <div class="card-actions">
              <button type="button" class="btn btn-g btn-sm" (click)="startEdit(s)">{{ t('seo.screenshots.actions.edit') }}</button>
              <button type="button" class="btn-delete" (click)="remove(s.id)" [title]="t('seo.screenshots.actions.delete')" [attr.aria-label]="t('seo.screenshots.actions.delete')">
                <svg lucideTrash2 [size]="14"></svg>
              </button>
            </div>
          }
        </div>
      }
      <div class="shot-card shot-card-new">
        <label class="field-label" for="newShotFile">{{ t('seo.screenshots.fields.file') }}</label>
        <input #fileInput id="newShotFile" type="file" accept="image/png,image/jpeg,image/webp" (change)="onFileSelected(fileInput)" [class.fi-err]="newSubmitted && !newFile" [attr.aria-invalid]="!!(newSubmitted && !newFile)" aria-describedby="newShotFile-err">
        @if (newSubmitted && !newFile) { <span class="ferr" id="newShotFile-err" role="alert">{{ t('fieldErrors.imageFile') }}</span> }
        <label class="field-label" for="newShotTag">{{ t('seo.screenshots.fields.feature') }}</label>
        <input id="newShotTag" class="field-input" [(ngModel)]="newTag" [placeholder]="t('seo.screenshots.placeholders.feature')" [class.fi-err]="newSubmitted && !newTag.trim()" [attr.aria-invalid]="!!(newSubmitted && !newTag.trim())" aria-describedby="newShotTag-err">
        @if (newSubmitted && !newTag.trim()) { <span class="ferr" id="newShotTag-err" role="alert">{{ t('fieldErrors.featureTag') }}</span> }
        <label class="field-label" for="newShotCaption">{{ t('seo.screenshots.fields.captionUnderImage') }}</label>
        <input id="newShotCaption" class="field-input" [(ngModel)]="newCaption" [placeholder]="t('seo.screenshots.placeholders.caption')" [class.fi-err]="newSubmitted && !newCaption.trim()" [attr.aria-invalid]="!!(newSubmitted && !newCaption.trim())" aria-describedby="newShotCaption-err">
        @if (newSubmitted && !newCaption.trim()) { <span class="ferr" id="newShotCaption-err" role="alert">{{ t('fieldErrors.caption') }}</span> }
        @if (newSubmitted) { <wt-form-error-summary [count]="newErrorCount()" /> }
        <button type="button" class="btn btn-g btn-sm" (click)="upload(fileInput)" [disabled]="uploading()">
          @if (uploading()) { {{ t('seo.screenshots.actions.uploading') }} } @else { {{ t('seo.screenshots.actions.add') }} }
        </button>
      </div>
    </div>
    </ng-container>
  `,
  styles: [`
    .hint { font-size: 0.78rem; color: var(--gray-500); margin: 0 0 0.75rem; }
    .shot-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 0.6rem; align-items: start; }
    .shot-card { border: 1px solid var(--gray-200); border-radius: var(--radius); padding: 0.7rem; background: var(--surface); }
    .shot-card-new { border-style: dashed; }
    .shot-img { display: block; width: 100%; aspect-ratio: 16 / 10; object-fit: cover; border-radius: 6px; border: 1px solid var(--gray-100); }
    .shot-tag {
      display: inline-block; margin-top: 0.5rem; font-size: 0.68rem; font-weight: 700; padding: 0.15em 0.55em;
      border-radius: 999px; background: var(--orange-pale); color: var(--orange-dark);
    }
    .shot-caption { font-size: 0.78rem; color: var(--gray-600); margin: 0.35rem 0 0; line-height: 1.4; }
    .card-actions { display: flex; justify-content: flex-end; gap: 0.3rem; margin-top: 0.6rem; }
    .field-label { display: block; font-size: 0.72rem; font-weight: 600; color: var(--gray-700); margin: 0.5rem 0 0.2rem; }
    .field-input { width: 100%; border: 1.5px solid var(--gray-200); border-radius: 10px; padding: 0.4rem 0.55rem; font-family: inherit; font-size: 0.8rem; }
    input[type="file"] { font-size: 0.75rem; width: 100%; }
    .shot-card-new .btn-sm { margin-top: 0.7rem; width: 100%; }
    .btn-delete {
      display: inline-flex; align-items: center; justify-content: center;
      border: none; border-radius: 9px; background: color-mix(in srgb, #fee2e2 var(--tint-mix), var(--surface)); color: oklch(from #991b1b max(l, var(--text-min-l)) c h); cursor: pointer; padding: 4px 10px;
    }
  `],
})
export class SeoScreenshotsPanelComponent implements OnInit {
  readonly seoService = inject(CrmSeoService);
  private readonly confirmDialog = inject(ConfirmService);
  private toast = inject(ToastService);
  private transloco = inject(TranslocoService);

  readonly screenshots = signal<SeoScreenshot[]>([]);
  readonly editingId = signal<number | null>(null);
  readonly uploading = signal(false);

  editTag = '';
  editSubmitted = false;
  newSubmitted = false;
  editCaption = '';
  newTag = '';
  newCaption = '';
  newFile: File | null = null;

  ngOnInit(): void {
    this.load();
  }

  private load(): void {
    this.seoService.screenshots().subscribe((s) => this.screenshots.set(s));
  }

  onFileSelected(input: HTMLInputElement): void {
    this.newFile = input.files?.[0] ?? null;
  }

  newErrorCount(): number {
    return (this.newFile ? 0 : 1) + (this.newTag.trim() ? 0 : 1) + (this.newCaption.trim() ? 0 : 1);
  }

  upload(input: HTMLInputElement): void {
    if (!this.newFile || this.newErrorCount() > 0) {
      this.newSubmitted = true;
      return;
    }
    this.newSubmitted = false;
    this.uploading.set(true);
    this.seoService.uploadScreenshot(this.newFile, this.newTag.trim(), this.newCaption.trim()).subscribe({
      next: () => {
        this.toast.success(this.transloco.translate('crm.seo.screenshots.toasts.added'));
        this.newFile = null;
        this.newTag = '';
        this.newCaption = '';
        input.value = '';
        this.uploading.set(false);
        this.load();
      },
      error: (err) => {
        this.toast.error(localizedApiErrorMessage(err?.error?.error, this.transloco) ?? this.transloco.translate('crm.seo.screenshots.toasts.uploadFailed'));
        this.uploading.set(false);
      },
    });
  }

  startEdit(s: SeoScreenshot): void {
    this.editSubmitted = false;
    this.editTag = s.feature_tag;
    this.editCaption = s.caption;
    this.editingId.set(s.id);
  }

  saveEdit(id: number): void {
    if (!this.editTag.trim() || !this.editCaption.trim()) {
      this.editSubmitted = true;
      return;
    }
    this.seoService.updateScreenshot(id, { feature_tag: this.editTag.trim(), caption: this.editCaption.trim() }).subscribe({
      next: () => { this.toast.success(this.transloco.translate('crm.seo.screenshots.toasts.saved')); this.editingId.set(null); this.load(); },
      error: () => this.toast.error(this.transloco.translate('crm.seo.screenshots.toasts.saveFailed')),
    });
  }

  remove(id: number): void {
    this.confirmDialog.ask(this.transloco.translate('crm.seo.screenshots.deleteConfirm'), { danger: true }).then(ok => {
      if (!ok) return;
      this.seoService.deleteScreenshot(id).subscribe({
        next: () => { this.toast.success(this.transloco.translate('crm.seo.screenshots.toasts.deleted')); this.load(); },
        error: (err) => this.toast.error(localizedApiErrorMessage(err?.error?.error, this.transloco) ?? this.transloco.translate('crm.seo.screenshots.toasts.deleteFailed')),
      });
    });
  }
}
