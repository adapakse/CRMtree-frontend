# Styl interfejsu (CRMtree i WorkTrips)

Zasady wyglądu ustalone przez Kacpra przy redesignie (listopad 2026). Ten sam plik leży w
obu repozytoriach frontendu (`CRMtree-frontend/docs/ui-style.md` i
`worktripsdoc_front/docs/ui-style.md`) — zmieniając go w jednym, zmień też w drugim.
Obie aplikacje mają ten sam kod stylów; różnią się kolorem marki i tłumaczeniami.

| | CRMtree | WorkTrips |
|---|---|---|
| Kolor marki | zielony `#3BAA5D` | pomarańczowy `#F26522` |
| Teksty w UI | i18n, 10 języków (`docs/i18n.md`) | po polsku na sztywno |
| Logowanie klienta | hasło + Google SSO | tylko SAML |

## Kolory

- **Tylko tokeny z `src/styles/global.scss`**, nigdy kolory wpisane na sztywno w komponencie.
  Zmienne marki nazywają się historycznie `--orange*` także w CRMtree (tam są zielone).
- **Także przy „odśwież” i „ładniej”** kolory, cienie, odstępy i fonty bierz z tokenów. Brakuje
  tokenu — dodaj go w `global.scss` (z wersją dla ciemnego motywu). Animacje i efekty, o które
  nikt nie prosił, najpierw zaproponuj.
- **Kolor marki wszędzie jednakowy**: przyciski primary, linki, ikony, zaznaczona pozycja
  menu — `--orange` = `--orange-text` = `--orange-strong`. To świadoma decyzja (13.11.2026):
  mały tekst w kolorze marki ma ok. 3:1 kontrastu, poniżej WCAG AA — nie przyciemniaj go
  „dla kontrastu” bez pytania Kacpra.
- **Liczniki (menu, nieprzeczytane wiadomości czatu)** — decyzja Kacpra z 26.11.2026: jedna
  delikatna pastylka wszędzie: jasnozielone tło (`--count-badge-bg` = `--orange-pale`) i cyfra
  w `--count-badge-text` (`#257A40` — na tym tle 4,7:1, czyli WCAG AA; pełne ciemne kółko
  gryzło się z sąsiednimi pastylkami). W menu `.nbadge`, w Projektach
  `wt-project-unread-badge`; na kafelku projektu i w wierszu zadania z ikonką dymka, żeby było
  wiadomo, co liczy. Ten sam kolor w aplikacji mobilnej (`CrmtreeColors.countBadgeText` na `lightGreen`).
- **Najciemniejszy tekst to `#333333`** (`--gray-800`, `--gray-900`, `--ink-strong`). Nigdy
  `#000`.
- **Znaczenie kolorów**: zielony = podpisane / sukces, mocny czerwony `#DC2626` = po terminie /
  ostrzeżenie, żółty = czeka, niebieski = w toku. Akcja usuwania zawsze czerwona.
- **Pastelowe tła** przez `color-mix(in srgb, <kolor> var(--tint-mix), var(--surface))`,
  **kolorowy tekst** przez `oklch(from <kolor> max(l, var(--text-min-l)) c h)` — dzięki temu
  działa też w ciemnym motywie.

## Tryb jasny i ciemny

- Przełącznik w „Moje ustawienia” → „Wygląd” (`ThemeService`, `theme-picker`), tylko Jasny /
  Ciemny. Ciemny motyw to blok `:root[data-theme="dark"]` w `global.scss` (szarości jak
  w trybie incognito Chrome).
- Każdy nowy element ma działać w obu motywach: tła `var(--surface)` / `var(--page-bg)`,
  pola `var(--control-bg)` + `var(--control-border)`, chipy `var(--chip-bg)` /
  `var(--chip-text)`. Żadnego `#fff` ani jasnych teł na sztywno.
- Ekran logowania jest **zawsze jasny** (sam deklaruje jasne tokeny w swoim `:host`).

## Wymiary i układ

- **Siatka 2px**: wszystkie wymiary parzyste — 2, 4, 6, 8, 10, 12, 14, 16… (font, padding,
  ikony, odstępy). Nie 11, 13, 15.
- **Karty z cieniem w przewijanym kontenerze** (`overflow: auto/hidden`) dostają klasę
  `.shadow-room` — inaczej przeglądarka ucina cień z boków.

- **Progi szerokości** z `global.scss`, nie nowe: do 767px telefon (także `pointer: coarse`), do
  1279px tablet i mały laptop, powyżej pełny układ.
- **Telefon**: przyciski jeden pod drugim na pełną szerokość, nie małe obok siebie.
- Sprawdzaj najdłuższe realne treści: długa nazwa firmy, dwuwyrazowy etap, w CRMtree także
  niemiecki i węgierski.
- **Bliźniacze ekrany**: zmieniasz widok leada — sprawdź partnera, i odwrotnie.

## Kafelki, nagłówki, pastylki

- **Kafelek odcina się od tła, ale spokojnie**: cienka obwódka (`1px solid var(--gray-200)`) i
  miękki cień albo lekko szare tło pod spodem. Cień tylko na głównych kafelkach, nie na
  elementach w środku. Nie zdejmuj istniejących cieni bez prośby.
- **Nagłówek nie krzyczy**: tytuł ekranu to tekst, nie ciężkie białe pole z cieniem; ramka pola
  pojawia się przy najechaniu i edycji. Waga fontu średnia.
- **Pastylki, znaczniki i liczniki** mają cienką obwódkę w odcieniu własnego tekstu
  (`--pill-border`). Dłuższy tekst zawija się w jednej ramce (`display: inline-block`).

## Ikony

- Każda ikona musi coś znaczyć; bez ozdobników „od siebie” — dodatki najpierw zaproponuj.
- Na przyciskach i w akcjach: **ikony linią (SVG `svg.ic`, kolor `currentColor`)**, nie emoji —
  emoji giną na kolorowym tle i wyglądają inaczej w każdym systemie.
- Emoji zostają tylko tam, gdzie są celowo (kafelki grup w „Grupy i role”).
- **Zamiast emoji: `<i class="ei ei-phone"></i>`** (globalna klasa, ikona 1em w kolorze tekstu, zestaw `ei-*` na końcu `global.scss`; nową ikonę dopisz tak samo). W nagłówkach sekcji/kart i w przyciskach — sama ikona przed tekstem. Tytuły stron — bez ikony (jest w menu).
- **Kafelek ikony (wariant A)**: `<span class="ico-tile"><i class="ei ei-file"></i></span>` — 36×36, radius 10, ikona 18px, kolor marki; `ico-tile--danger` (usuwanie), `ico-tile--warn` (ostrzeżenie), `ico-tile--lg` (48px, puste stany/ekrany wyniku).

## Gotowe elementy — używaj zamiast pisać od nowa

- Przyciski: `.btn .btn-p` (primary, biały tekst), `.btn .btn-g` (secondary), `.btn-d` (usuń).
- Znacznik nowości: `<span class="pill-new">…</span>`.
- Pusta lista: `.empty-state` + `.empty-tile` (kafelek z ikoną linią) + `.empty-title`.
- Pole wyszukiwania: `input type="search" class="srch"` (lupa w środku, ramka, obwódka przy
  pisaniu).
- **Listy rozwijane z grupami**:
  - nagłówki grup zamiast znaczków w tekście (`↳`, `📂`, `✦`, `🗄️`, `—`),
  - etapy z kolorową kropką (kolor jak kolumna kanbana),
  - osoby z kółkiem z inicjałami, zespoły z ikoną ludzi,
  - pozycja specjalna („Bez handlowca”, „Każda firma z rozmową AI”) oddzielona kreską,
  - dopiski (np. „3 próby”) szarym tekstem po prawej,
  - nagłówek grupy: 12px, `font-weight: 600`, `var(--gray-900)`.
  - WorkTrips: `wt-multi-select` (`shared/components/multi-select`) — pola opcji `group`,
    `tone` / `color`, `hint`, `indent`, `avatar`, `icon: 'team'`, `separatorAfter`,
    `buttonLabel`.
  - CRMtree: natywne `<select>` (styl `appearance: base-select`) z `<optgroup>`.
- CRMtree: listy z filtrami i stronicowaniem z `shared/list/` (zob. `CLAUDE.md`).

## Formularze

- **Przycisk wysyłania zostaje aktywny, gdy brakuje danych** — po kliknięciu pokaż, co poprawić:
  opis pod każdym polem, czerwona ramka, czerwona gwiazdka przy polach obowiązkowych.
- CRMtree ma do tego gotowe elementy: `.fi-err` (ramka), `.field-err` (opis pod polem), `.req`
  (gwiazdka), `wt-form-error-summary` i `scrollToFirstError` z `src/app/shared/forms/`.

## Teksty i numery

- Teksty krótkie. Nie mieszaj słów: prospekt, lead i partner to różne rzeczy.
- **Numery telefonów zawsze ze spacjami** (`+48 787 738 244`) wszędzie, gdzie są wyświetlane. W
  CRMtree: `formatPhoneDisplay` z `src/app/shared/utils/phone-format.util.ts`. Pól edycji, linków
  `tel:` i danych wysyłanych do API nie formatuj.

## Instrukcja użytkownika (CRMtree)

Zmiana wyglądu widoczna na ekranach = nowe zrzuty w instrukcji:
`scripts/manual-screenshots/` (web, z INT, tenant demo `crmtree`, jasny motyw). Układu ani
treści instrukcji nie zmieniaj przy samej podmianie zrzutów.
