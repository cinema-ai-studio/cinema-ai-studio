# Technical audit — measured evidence (26 Dec 2026)

Every line here is a call made against the deployed app (`cinema-ai-studio.github.io` + Supabase edge
function `app`), signed in as `shaimaa@cinema.test` (admin), with `cache: no-store` and a random query
parameter on every request so a cached answer cannot pass for a live one.

## 1. Pages — every sidebar route loaded and read

| Route | Renders | Error text | Content length |
| --- | --- | --- | --- |
| #/dashboard | yes | no | 2300 chars |
| #/templates | yes | no | 580 |
| #/vfx | yes | no | 439 |
| #/timeline | yes | no | 1039 |
| #/dubbing | yes | no | 931 |
| #/sound | yes, asks to open a project first | no | 295 |
| #/shorts | yes | no | 468 |
| #/ads | yes | no | 1097 |
| #/plans | yes | no | 2658 |
| #/settings | yes | no | 2500 |
| #/admin | yes | no | 3835 |
| #/qa | yes, asks to open a project first | no | 294 |

## 2. Endpoints — status and latency (edge function, cold-ish)

| Endpoint | Status | ms |
| --- | --- | --- |
| GET /api/health | 200 | 404 |
| GET /api/templates | 200 | 381 |
| GET /api/voices | 200 | 354 |
| GET /api/formats | 200 | 373 |
| GET /api/providers | 200 | 431 |
| GET /api/plans | 200 | 410 |
| GET /api/me | 200 | 437 |
| GET /api/usage | 200 | 432 |
| GET /api/invoices | 200 | 477 |
| GET /api/referrals | 200 | 440 |
| GET /api/projects | 200 | 453 |
| POST /api/projects | 200 | 599 |
| PUT /api/projects/:id | 200 | 740 |
| GET /api/projects/:id | 200 | 485 |
| DELETE /api/projects/:id | 200 | 554 |
| POST /api/generate/quote | 200 | 492 |
| GET /api/admin/overview | 200 | 424 |
| GET /api/admin/users | 200 | 401 |
| GET /api/admin/jobs | 200 | 446 |
| GET /api/admin/providers | 200 | 415 |
| GET /api/admin/logs | 200 | 479 |
| GET /api/admin/audit | 200 | 659 |

Negative paths, each returning the intended refusal:

| Call | Status | Code |
| --- | --- | --- |
| POST /api/plans/starter/upgrade | 409 | PAYMENT_NOT_CONNECTED |
| POST /api/credits/claim (already claimed) | 429 | ALREADY_CLAIMED |
| POST /api/voiceover (unknown project) | 404 | NOT_FOUND |
| POST /api/auth/register (existing email) | 409 | EMAIL_TAKEN |
| GET another user's project | 404 | NOT_FOUND |
| GET /api/projects without a session | 401 | UNAUTHENTICATED |
| GET /api/admin/overview without a session | 403 | FORBIDDEN |
| GET /api/admin/providers without a session | 403 | FORBIDDEN |

## 3. Tables — real row counts (from /api/admin/audit)

users 5 · sessions 22 · projects 12 · jobs 20 · credit_ledger 69 · plans 4 · referrals 1 · invoices 0 ·
provider_configs 2 · media 36 · assets 29 · characters 3. Each count query 8-20 ms.

## 4. Bugs found by this audit and fixed

1. **Admin auth bypass (critical).** `requireAdmin` returned the error `Response` object instead of
   `null`; a Response is truthy, so handlers served data to anonymous callers. Six admin endpoints
   answered 200 with no session. Fixed: `requireAdmin` returns null and the handler writes the 403.
   Verified after deploy: all six return 403 anonymously, 200 as admin.
2. **Subtitle downloads could not be read by the app.** The SRT/VTT responses carried no CORS headers,
   so `fetch` failed with `TypeError: Failed to fetch`. Fixed by adding the same CORS headers the media
   route uses. Verified: SRT 200, 91 bytes, correct cues; VTT 200, 99 bytes, `WEBVTT` header.
3. **Media CORS + Range.** `/media/:id` sent `Access-Control-Allow-Origin: *` together with
   `Allow-Credentials: true`, which browsers reject, and ignored `Range` so video could not seek.
   Fixed: echo the caller origin, honour Range with 206.
4. **Referral signup returned 500.** The referrals table did not exist in a warm isolate; the insert
   threw and took the whole registration down. Fixed: tables created on first use, and a referral
   failure can no longer fail the signup.
5. **Cancel did not record its refund.** The balance was restored without a ledger row. Fixed: cancel
   goes through the same `refund()` that writes the row.
6. **`plans` table was never created**, so the four plans came from a list in the code while the report
   claimed database rows. Fixed: `ensurePlans` creates the table; audit now shows `plans: 4 rows`.

## 5. Still open

- Provider management for a user from the admin panel is now possible through the API (save, test,
  remove, all recorded in the ledger) and through test/remove buttons in the panel. Adding a provider
  for another account from the UI still needs a form.
- Payment (Stripe): needs an account and a secret key. Upgrade answers PAYMENT_NOT_CONNECTED and
  charges nothing.
- Lip sync, realistic Egyptian voices, real score music, professional background removal: need paid
  providers, and the UI says so.
- Server monitoring is limited to what the edge runtime exposes (database round trip); CPU/memory are
  not available there and are not shown as figures.
