import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TranslocoPipe } from '@jsverse/transloco';
import { ToastService } from '../../../core/services/toast.service';

@Component({
  selector: 'wt-toast-container',
  standalone: true,
  imports: [CommonModule, TranslocoPipe],
  template: `
    <div class="toast-container" aria-live="polite">
      @for (t of toast.toasts(); track t.id) {
        <div class="toast" [class]="'toast-' + t.type" [attr.role]="t.type === 'error' ? 'alert' : 'status'"
             (click)="toast.remove(t.id)" (mouseenter)="t.type === 'error' && toast.pause(t.id)" (mouseleave)="t.type === 'error' && toast.resume(t.id)"
             (focusin)="t.type === 'error' && toast.pause(t.id)" (focusout)="t.type === 'error' && toast.resume(t.id)">
          <span class="toast-text">{{ t.message }}</span>
          <button type="button" class="toast-close" [attr.aria-label]="'actions.close' | transloco" (click)="toast.remove(t.id); $event.stopPropagation()">✕</button>
        </div>
      }
    </div>
  `,
})
export class ToastContainerComponent {
  toast = inject(ToastService);
}
