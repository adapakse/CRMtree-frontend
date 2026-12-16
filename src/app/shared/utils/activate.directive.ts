import { Directive, HostListener } from '@angular/core';

/**
 * Element klikany myszką (wiersz listy, karta) dostaje rolę przycisku, fokus z Tab
 * i aktywację klawiszami Enter i Spacja. Reaguje tylko na klawisz wciśnięty na samym
 * elemencie, więc pola i przyciski w środku działają jak dotąd.
 */
@Directive({
  selector: '[wtActivate]',
  standalone: true,
  host: { role: 'button', tabindex: '0' },
})
export class ActivateDirective {
  @HostListener('keydown', ['$event'])
  onKey(event: KeyboardEvent): void {
    if (event.target !== event.currentTarget) return;
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    (event.currentTarget as HTMLElement).click();
  }
}
