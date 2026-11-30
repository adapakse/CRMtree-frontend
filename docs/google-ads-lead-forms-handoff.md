# Leady z formularzy Google Ads — opis dla sesji AI (handoff)

Stan na 2026-11-30. Funkcja wdrożona na INT (backend PR #61, frontend PR #68), poprawki w PR
backend #65 i frontend #72. Na produkcję jeszcze nie trafiła. Decyzje biznesowe podjął Adam
29.11.2026 — **nie zmieniaj ich bez pytania** (lista niżej).

## Co robi funkcja

Google Ads wysyła każde zgłoszenie z formularza w reklamie (lead form asset) webhookiem do
CRMtree. CRMtree zakłada leada albo dopisuje zgłoszenie do istniejącego leada.

```
Google Ads ──POST JSON──▶ /api/webhooks/google-ads/:token ──▶ googleAdsLeadService.processSubmission
                                │ token → firma                     │
                                │ google_key == klucz z ustawień     ├─ is_test → tylko log
                                ▼                                    ├─ ten sam lead_id → pomiń
                         4xx = koniec, 5xx = Google ponawia          ├─ e-mail / telefon zna lead → zadanie u opiekuna (merged)
                                                                     └─ inaczej → nowy lead + zadanie (created)
```

## Decyzje Adama (2026-11-29)

1. Kanał: **tylko formularze w reklamach** (lead form asset). Formularze na stronach — później.
2. Opiekun: **stały, z parametru** (`default_owner_id`). Nieaktywny → pierwszy aktywny admin firmy.
3. Duplikat po e-mailu lub telefonie → **zadanie dla opiekuna istniejącego leada**, bez nowego leada.
4. Konfiguruje **admin firmy** (Ustawienia → „Google Ads”); moduł `google_ads_leads` włącza superadmin.
5. Nazwa firmy: odpowiedź `COMPANY_NAME` → **domena e-maila firmowego** (strona leada = `https://domena`) →
   imię i nazwisko dla darmowych skrzynek (`FREE_EMAIL_DOMAINS`) → „Lead Google Ads + telefon”.
6. Zgoda z formularza → **`crm_contact_consents`** (per e-mail, `source = 'google_ads_form'`).

## Pliki

| Warstwa | Plik | Rola |
|---|---|---|
| Backend | `src/services/googleAdsLeadService.js` | cała logika; reguły w nagłówku pliku |
| Backend | `src/routes/google-ads-webhook.js` | publiczny webhook, kody odpowiedzi |
| Backend | `src/routes/crm-google-ads.js` | API ustawień dla admina firmy (`/api/crm/google-ads`) |
| Backend | `src/db/migrations/0344_*.sql`, `0345_*.sql` | flaga modułu; `tenant_google_ads_config`, `google_ads_lead_events` |
| Backend | `src/i18n/crmTexts/*.json` → `googleAds` | teksty zapisywane do CRM (język firmy) |
| Backend | `src/__tests__/google-ads-leads.test.js` | 15 testów |
| Backend | `src/app.js`, `src/middleware/api-rate-limit.js`, `src/routes/admin-tenants.js` | montowanie, wyjątek limitu, flaga |
| Frontend | `src/app/pages/admin/settings/google-ads-settings.component.ts` | formularz ustawień + adres i klucz |
| Frontend | `src/app/pages/admin/settings/google-ads-events.component.ts` | log zgłoszeń (strony, filtry) |
| Frontend | `src/app/core/services/google-ads-leads.service.ts` | API |
| Frontend | `src/i18n/admin/*.json` → `settings.googleAds`, `settings.tabs.googleAds` | teksty UI (10 języków) |
| Frontend | `src/assets/manual/*.html` → `#p2-google-ads` | instrukcja (10 języków) |

## Kontrakt webhooka (Google)

Dokumentacja: https://developers.google.com/google-ads/webhook/docs/implementation

- Pola, z których korzystamy: `lead_id` (deduplikacja), `google_key`, `is_test`, `campaign_id`,
  `form_id`, `gcl_id`, `lead_submit_time`, `user_column_data[]` (`column_id`, `column_name`,
  `string_value`).
- Kolumny standardowe → pola leada: `FULL_NAME` / `FIRST_NAME`+`LAST_NAME` → `contact_name`,
  `EMAIL` / `WORK_EMAIL` → `email`, `PHONE_NUMBER` / `WORK_PHONE` → `phone`, `COMPANY_NAME` →
  `company`, `JOB_TITLE` → `contact_title`. Pozostałe (pytania własne) → opis zgłoszenia i
  opcjonalnie pole dodatkowe leada (`field_mappings`: `column` = `column_id` albo treść pytania).
- Odpowiedzi: `200 {}` (także duplikat i test), `404` nieznany token, `403` moduł / integracja
  wyłączone, `401` zły klucz, `400` brak `lead_id`, `500` nasz błąd (Google ponawia).

## Bezpieczeństwo

- Token adresu (48 hex) wskazuje firmę; klucz (48 hex) szyfrowany AES-256-GCM (`utils/encrypt.js`),
  porównywany `crypto.timingSafeEqual`. Klucz wraca tylko z `GET /settings/key` (admin firmy).
- Treść z formularza w opisie aktywności jest escapowana (opis to HTML).
- Webhook jest wyjątkiem w `api-rate-limit.js` (Google wysyła seriami).

## Znane ograniczenia / do zrobienia później

- Formularze na stronach (web-to-lead z `gclid`/UTM), zwrot konwersji do Google (offline
  conversion import), raport skuteczności kampanii, przydział po regionie.
- Kampania jest pokazywana jako ID (Google nie przysyła nazwy kampanii).
- Adres webhooka bierze się z `APP_URL` backendu — na INT to techniczny adres Container Appa
  (działa). Na PROD sprawdź, czy `APP_URL` = `https://api.crmtree.pl`.
- Log zgłoszeń: filtry nie są zapisywane w adresie strony (zakładki Ustawień też nie są).
- Pola dodatkowe nie mają flagi „wymagane”; zła wartość dla pola typu lista jest pomijana
  (zostaje w opisie zgłoszenia).

## Jak testować lokalnie

`npx jest src/__tests__/google-ads-leads.test.js` (lokalna baza z `.env.local`, po `npm run migrate`).
Ręcznie: włącz flagę w `tenant_features` dla swojej firmy, skonfiguruj w Ustawieniach i wyślij
POST z przykładowym JSON (szablon w instrukcji testów dla Kacpra — dokument „Leady z Google Ads —
jak działa i jak testować”).
