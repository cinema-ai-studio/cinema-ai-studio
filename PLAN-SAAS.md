# SaaS monetization — plan and current state (26 Dec 2026)

Requested by the user (app chat, 26 Dec 22:27): free / starter / professional / business plans, credit-based
video generation, subscription management, usage tracking, payment integration, invoices, referral rewards,
admin controls, transparent generation costs before a job starts, and no charge for failed generations.
Honesty rule in force: anything that needs a real payment provider (Stripe or similar) must say plainly that it
needs an account and a key. No fake payment, no subscription claimed as working when it is not.

## What already exists in the app

- `users` has `plan` and `credits`. Register starts every account on `free` with a credit balance.
- `GET /api/plans` returns the current plan, the balance, `paymentConnected: false`, and three plan rows
  (free 60 / creator $12 / studio $39). It is a static list in `worker/app.js`, not a table.
- `POST /api/plans/:id/upgrade` always answers 409 `PAYMENT_NOT_CONNECTED` and charges nothing. Honest, but it
  also means there is no upgrade path at all today.
- Generation charges up front: `POST /api/generate` checks `user.credits < cost` (402 `INSUFFICIENT_CREDITS` with
  `needed`/`available`), writes a `jobs` row with `credits_cost`, then `UPDATE users SET credits = credits - cost`.
- Voiceover costs 2 credits, a dub line 1 credit; both deduct immediately.
- `POST /api/jobs/:id/cancel` refunds `credits_cost` back. A job that fails through the provider is refunded in the
  poll path (`UPDATE users SET credits = credits + ?` when the job did not succeed).
- There is no ledger: the only record of a charge is the `jobs` row, and a refund leaves no trace of itself.

## What is missing (the actual work)

1. **Plans as data, four tiers.** `plans` table: id, name ar/en, monthly price, credits per month, max resolution,
   watermark flag, concurrency, features ar/en. Rows: free, starter, professional, business. `GET /api/plans` reads
   the table. Keep the honest `paymentConnected: false` until a real key exists.
2. **Credit ledger (usage tracking).** `credit_events` table: id, user_id, delta, reason (`generation`, `voiceover`,
   `dub`, `refund`, `grant`, `referral`, `plan_reset`), job_id, project_id, balance_after, created_at. Every deduction
   and refund writes a row, in the same request as the balance change. `GET /api/usage` returns the recent events and
   a per-reason summary.
3. **Failed generations never charge.** Charge on accept is fine only if the refund is guaranteed and visible:
   every failure path (provider error, cancel, timeout in `tick`) must write a refund row with the job id. Add a
   reconciliation endpoint (`GET /api/admin/credits/audit`) that lists jobs whose status is failed and whose
   `credits_cost` has no matching refund row.
4. **Transparent cost before the job.** `POST /api/generate/quote` (or extend the existing plan endpoint) returns
   credits for a given scene count, duration and quality, and the exact balance after. The studio shows this before
   the generate button, not after.
5. **Invoices.** `invoices` table + `GET /api/invoices` and a printable invoice page. Real invoices only exist for
   real payments: with no payment provider the page shows the plan history and states that no payment was ever
   taken. Do not invent invoice numbers for money that was never charged.
6. **Referrals.** `referral_code` on users, `referrals` table (referrer, referred, status, reward credits, created_at).
   Both sides get credits only when the referred account completes its first real generation. `GET /api/referrals`
   returns the code, the invited accounts and the rewards.
7. **Admin controls.** An `admin` flag on users; `GET /api/admin/overview` (users, credits issued, jobs, failures,
   refunds), `POST /api/admin/users/:id/credits` (grant/deduct with a reason written to the ledger), and plan changes
   that write an invoice-less `plan_change` event. Admin routes must 403 for everyone else.
8. **Payment integration.** A real checkout needs a Stripe (or equivalent) account and secret key. Until then the
   upgrade button keeps answering `PAYMENT_NOT_CONNECTED` and the page says what is missing. When a key is saved, the
   upgrade path is: create a checkout session server-side, store the session id on the invoice, flip the plan on the
   provider's webhook only.

## Rules to keep

- Every balance change writes a ledger row in the same transaction as the balance update.
- A charge is only ever accepted against a job that exists; a job that does not succeed is refunded and the refund
  is visible in the ledger.
- The plans page never shows a plan as active or paid for unless the database says so.
- Free plan stays usable: the app must not require a card anywhere.
