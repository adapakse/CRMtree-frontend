import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output } from '@angular/core';
import { formatPhoneDisplay } from '../../utils/phone-format.util';

/** One contact person on a lead/partner card: name, role below it, then e-mail and phone with line icons. */
@Component({
  selector: 'wt-contact-block',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (name) { <div class="cb-name">{{ name }}</div> }
    @if (title) { <div class="cb-title">{{ title }}</div> }
    @if (email) {
      <div class="cb-line">
        <i class="ei ei-mail cb-ic"></i>
        <a class="cb-link cb-email" [href]="'mailto:' + email">{{ email }}</a>
        @if (emailActionTitle) {
          <button type="button" class="cb-action" [title]="emailActionTitle" (click)="emailAction.emit()" [attr.aria-label]="emailActionTitle"><svg class="ic" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg></button>
        }
      </div>
    }
    @if (phone) {
      <div class="cb-line">
        <i class="ei ei-phone cb-ic"></i>
        <a class="cb-link" [href]="'tel:' + phone">{{ phoneDisplay }}</a>
        @if (phoneActionTitle) {
          <button type="button" class="cb-action" [title]="phoneActionTitle" (click)="phoneAction.emit()" [attr.aria-label]="phoneActionTitle"><svg class="ic" viewBox="0 0 24 24"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/></svg></button>
        }
      </div>
    }
    @if (!name && !title && !email && !phone) { <div class="cb-empty">—</div> }
  `,
  styles: [`
    :host { display: block; font-size: 12px; line-height: 16px; }
    .cb-name { font-weight: 600; color: var(--gray-900); }
    .cb-title { color: var(--gray-500); }
    .cb-line { display: flex; align-items: flex-start; gap: 6px; margin-top: 2px; min-width: 0; }
    .cb-ic { flex-shrink: 0; margin-top: 2px; color: var(--gray-400); }
    .cb-link { color: var(--orange-text); text-decoration: none; min-width: 0; }
    .cb-link:hover { text-decoration: underline; }
    .cb-email { overflow-wrap: anywhere; }
    .cb-action { background: none; border: none; cursor: pointer; color: var(--gray-400); padding: 0 4px; height: 16px; display: inline-flex; align-items: center; flex-shrink: 0; }
    .cb-action:hover { color: var(--orange-text); }
    .cb-action svg.ic { vertical-align: 0; }
    .cb-empty { color: var(--gray-400); }
  `],
})
export class ContactBlockComponent {
  @Input() name: string | null | undefined;
  @Input() title: string | null | undefined;
  @Input() email: string | null | undefined;
  @Input() phone: string | null | undefined;
  @Input() emailActionTitle: string | null = null;
  @Input() phoneActionTitle: string | null = null;
  @Output() emailAction = new EventEmitter<void>();
  @Output() phoneAction = new EventEmitter<void>();

  get phoneDisplay(): string { return formatPhoneDisplay(this.phone); }
}
