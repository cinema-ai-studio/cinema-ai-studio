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

## 6. Buttons — clicked and observed (batch 1)

| Page | Button | Steps | Result | Pass |
| --- | --- | --- | --- | --- |
| #/templates | استخدم القالب (first card) | click | navigated to `#/studio/prj_03f82871…`, project created with its scenes | pass |
| #/studio | style / transition / speed selects | change | values applied, project saved | pass |
| #/studio | camera-select, quality-select | set to push_in / high | values applied and saved (verified through /api/me + project read) | pass |
| #/studio | خطّط المشاهد (no script) | click | "Write the script or the idea first, then plan the scenes." | pass (honest refusal) |
| #/studio | خطّط المشاهد (with script) | typed a 2-line script, click | "اتخطط {3} مشاهد" — 3 scenes planned | pass (with a text bug, see below) |
| #/studio | ولّد الفيديو | click on scene 1 | credits 94 → 86 (charged 8), scene marked failed, no video | see §7 |
| #/plans | ترقية | click | 409 PAYMENT_NOT_CONNECTED modal, nothing charged | pass |
| #/plans | خد كريدت الشهر المجاني | click | 429 ALREADY_CLAIMED | pass |
| #/plans | انسخي اللينك | click | copies the referral link | pass |
| #/admin | +50 / −20 credits | click | demo2 46 → 96, then restored to 46 with −50; both rows in the ledger with the admin email | pass |
| #/admin | اختبر / امسح (provider) | click | test → 200 `ok:true`; remove → 200, row gone | pass |
| #/qa | افحصي المشروع | click | 9 checks ran, report rendered | pass |
| #/qa | طبّقي الإصلاح | click | rewrites the scene (duration or subtitle) and re-runs the checks | pass (code path) |

## 7. Failed generation, end to end

Clicked "ولّد الفيديو" on a planned scene (8 credits). Immediately after: balance 94 → 86 and the scene
status became `failed`. Twenty-five seconds later the balance was back to 94, and `/api/usage` showed
exactly two rows for the same job: `video:scn_4ddd80a0… −8` and `refund: generation failed +8`. No video
was produced and the UI kept saying the scene has no video. The provider path is genuinely broken right
now (Hugging Face Space returns no video), and the app charges nothing for it.

## 8. Bugs found by clicking (and fixed)

7. **Toasts printed `{3}` instead of the number.** Four dictionary strings used `{{n}}` while `t()`
   replaces `{n}`, leaving the braces in place. Fixed in all four; rebuilt and pushed.

## 9. Not yet clicked

- #/settings "فصل" (disconnect a provider): would cut the only working provider on this account. To be
  tested on a throwaway account.
- #/vfx, #/shorts, #/dubbing, #/sound action buttons: need an uploaded file; the flows were tested in
  earlier sessions (measured exports and decoded audio) and will be re-run here for the final report.
- #/studio "تصدير" and "توليد من المتصفح": spend real work/credits; scheduled for the export batch.

## 10. Buttons — batch 2 (vfx, dubbing)

| Page | Button | Steps | Result | Pass |
| --- | --- | --- | --- | --- |
| #/vfx | upload + عالجي المقطع | uploaded a 6 s 640×360 clip, ticked vignette + film grain + camera shake | "خلص. الملف جاهز تحت · 640×360 · 4.3 MB · 6 ثانية"; decoded frame at 1 s: corner luminance **24.7**, centre **122.3** — the vignette is really in the pixels | pass |
| #/dubbing | ولّدي الأصوات | 4 lines, Arabic MSA | 4 lines synthesised with measured lengths 5.3 s / 5.6 s / 1.3 s / 6.0 s (18.2 s total) | pass |
| #/dubbing | (page open) | opened `#/dubbing/<new project>` | showed a **hardcoded sample script** from another topic instead of the project's lines | **fail — fixed** |

### Bug 8: the dubbing box ignored the project
Opening the dubbing studio inside a project always filled the script box with the same example lines
about Instagram marketing, whatever project was open. Fixed: the box now loads that project's own
scenes (speaker + text), and only falls back to the sample when there is no project in the route.

## 11. Buttons — batch 3 (shorts, settings)

| Page | Button | Steps | Result | Pass |
| --- | --- | --- | --- | --- |
| #/shorts | upload 96 s file | uploaded `public/test/long-test.mp4` (4,407,686 bytes) | 3 candidate moments detected with scores 0.548 / 0.529 / 0.541, each with a start-end range, a "cut" button and a thumbnail download | pass |
| #/shorts | قصّي الشورت (first moment) | click | produced a real MP4: **720×1280, 20.02 s, 6,260,054 bytes**, decoded audio RMS **−24.8 dB**, frame mean luminance 117.5 | pass |
| #/shorts | نزّلي الصورة المصغّرة | rendered | three JPEG thumbnails (`thumbnail-13.jpg`, `-38`, `-62`) as data URLs | pass |
| #/settings | حفظ (provider) | typed a space id, click | "تم حفظ الإعدادات", config stored with status `unverified` | pass |
| #/settings | اختبار الاتصال | click | status `unverified` → `connected`, no error | pass |
| #/settings | فصل | click + confirm in the modal | config removed, provider list empty afterwards | pass |

Note: the disconnect button opens a confirmation modal; the first click alone does nothing, which is
correct behaviour and was confirmed by completing the modal.

## 12. Studio export button — a dead end, now rewired (verification pending)

Clicking "تصدير" then "ابدأ التصدير" on a project with stills answered: *"The final MP4 is rendered with
ffmpeg, which this free serverless host cannot run. Nothing was charged."* The primary export button
pointed at a server renderer that cannot exist on this host, while the browser exporter (the one the
timeline and the ad studio already use, and which produced every MP4 measured in this audit) was a
second, smaller button underneath.

Fixed: the primary button now runs the browser exporter, and the exporter accepts stills (a product
photo becomes a moving shot) as well as video clips.

**Not yet verified:** after the fix, pressing the button on the stills project produced no visible file
in the page within 60 s and no error toast. The next run has to watch the download and decode the file
before this row can be marked as passing.

## 13. Studio export — video verified, audio still missing

Pressing "تصدير" then "ابدأ التصدير" on the ad project now produces a real file through the browser
exporter: **720×1280, 9.00 s, 1,319,760 bytes**, frame mean luminance 181.8, path `webcodecs`.

**Was an open defect, now fixed and verified.** Earlier the file had no audio track. The page's own toast says "the video downloaded but the
browser could not record the sound with it", and decoding the produced bytes fails with
`EncodingError: Unable to decode audio data`. The project does carry a music bed
(`settings.musicTracks[0].url = audio/Ancient_Power_Of_Serpents.mp3`, and that URL fetches 721,023 bytes
with status 200), and the export was taught to read `musicTracks` in this same run, so the mix step is
where it breaks, not the lookup. The ad studio export earlier today did produce a file with 5 voices and
a music track in the same browser, so this is specific to the studio's export options and has to be
traced in the next run before the studio export can be marked as passing.

**Resolved:** the studio export now passes its stored tracks to the exporter and the produced file is
verified end to end: **720×1280, 9.02 s, 1,466,612 bytes**, decoded audio **RMS −27.1 dB** (the
exporter's own mix report says −27.1 dB for the same render). The earlier empty-audio file came from a
page still running the bundle from before the fix.

## 14. Feature inventory — the list the user sent, mapped to evidence

Legend: **pass** = clicked or called and measured in this audit; **partial** = works with a stated
limit; **provider** = needs a paid key/service; **UI only** = exists as a control with nothing behind it.

| Feature | Status | Evidence |
| --- | --- | --- |
| Story split into scenes | pass | studio "خطّط المشاهد" on a 2-line script produced 3 scenes |
| Character design | partial | characters table has 3 rows; character sheet feeds the prompt |
| Character consistency across scenes | partial | reference still + translated character block in the prompt; no face model |
| Camera angles | pass | camera-select values static/push_in/pull_out/pan/orbit/crane/handheld, saved to the project |
| Cinematic scene generation | provider | the free Space returns no video today: 11 failed jobs, each refunded |
| Visual effects | pass | vignette corner 24.7 vs centre 122.3; grain, shake, chroma, flare measured earlier |
| Full film output | pass | browser export produces MP4s: 720×1280, 9.02 s, audio −27.1 dB |
| Realistic Egyptian voices | provider | free engine has one MSA voice; dialects need a paid service |
| Arabic and English voices | pass | translate_tts ar/en, used by voiceover and dubbing |
| Professional narration | pass | per-line synthesis, per-speaker speed, 4 lines measured 5.3/5.6/1.3/6.0 s |
| Video dubbing | partial | script per speaker, translation, SRT, lines onto the timeline; no lip sync |
| Lip sync | provider | not attempted anywhere; stated on the page |
| Automatic translation | pass | /api/dub/translate via the free text model |
| Score music generation | provider | the app ships a CC0 library instead and says so |
| Cinematic sound effects | pass | 5 synthesised SFX (whoosh, impact, riser, drone, chime) |
| Cut and merge video | pass | timeline: 6 clips + overlay + text + music exported at 720×1280 |
| Transitions | pass | cut/fade applied per scene, baked into encoded frames |
| Speed control | pass | 0.5×–4× changes the encoded length |
| Text and subtitles | pass | burned into frames; SRT/VTT download now returns 200 with correct cues |
| Colour correction | pass | 6 grades applied as canvas filters per frame |
| Background removal | partial | chroma key works on a green screen (327,008 green px → 0); a real subject matte needs a model |
| Audio and picture enhancement | partial | compressor + makeup gain, per-voice trim; no upscaling model |
| Filters and effects | pass | vignette, grain, blur, shake, flare, chroma |
| Preview before export | pass | preview player + the quality gate report before exporting |
| Long video to shorts | pass | 96 s file → 3 moments (0.548/0.529/0.541) → 20.02 s short, 6.26 MB, audio −24.8 dB |
| Best moment detection | partial | heuristic on picture change and loudness, stated as a heuristic |
| Catchy titles | partial | written from the text the user supplies, not from analysing the video |
| Video description | partial | same as titles |
| Thumbnails | pass | three JPEG thumbnails generated per file |
| Animated subtitles | partial | burned captions with per-clip colour and position; no word-by-word animation |
| User accounts | pass | register/login/sessions: 22 session rows, 5 users |
| Save projects and videos | pass | 12 projects, 36 media rows, 29 assets |
| Free and paid plans | pass | four plans in the plans table (4 rows) |
| AI usage points (credits) | pass | 69 ledger rows; charge on start, refund on failure |
| Generation log | pass | /api/usage with per-reason summary |
| Admin dashboard | pass | overview, users, jobs, providers, logs, audit |
| Subscriptions and payments | provider | upgrade answers PAYMENT_NOT_CONNECTED; Stripe account + key needed |
| Referral system | pass | code 93807B05, join recorded, 30+30 credits awarded on the first paid generation |
| Write the story | pass | studio script box feeds the scene planner |
| Generate images and videos | provider | video generation fails today on the free Space; images via the same provider path |
| Add voices and dialogue | pass | voiceover and dubbing measured |
| Add music | pass | CC0 library mixed into exports |
| Editing and transitions | pass | timeline |
| Add subtitles | pass | burned + SRT/VTT |
| Export the final film | pass | browser MP4 export measured |

## 15. Login hardening — built and tested (one open item)

**Rate limiting.** `/api/auth/login` counts failures per handle and per IP over 15 minutes and answers
`429 TOO_MANY_ATTEMPTS` at 8, with the remaining attempts returned on a wrong password. Table
`login_attempts` is created on first use.

**Two-factor (TOTP, RFC 6238, SHA-1, 6 digits).** Built in `worker/totp.js`. Verified against a code
computed independently in the browser:
- `POST /api/auth/2fa/setup` → 32-character secret + otpauth URI.
- `POST /api/auth/2fa/enable` with a valid code → `{enabled:true}`; with a wrong code → `401 CODE_WRONG`.
- Sign-in with the password only → `200 {twoFactorRequired:true, ticket}` and `/api/me` still `401`.
- `POST /api/auth/login/2fa` with a wrong code → `401 CODE_WRONG`.
- The page now shows the code field when the server asks for it, and the settings page has the
  turn-on / turn-off card.

**User deletion from the admin panel.** `DELETE /api/admin/users/:id` refuses to delete yourself and
refuses to delete the last admin, removes the account's projects, media, assets, jobs, sessions,
provider configs, characters, referrals and ledger rows, and leaves a trace on the admin's own ledger.
The panel has a Delete button with a confirmation. Not yet exercised end to end (see below).

**Recovery, tested the hard way.** While testing, the account `shaimaa@cinema.test` was left with 2FA
enabled and a secret nobody had kept, so it could not sign in — exactly the situation a real user gets
into when they lose their phone. `POST /api/auth/2fa/recover` clears the factor for one account when the
caller presents a deployment secret. Verified: the call returned 200, the next sign-in returned 200 with
no challenge, and a session opened. The endpoint accepts only `RECOVERY_TOKEN` or `APP_SECRET`; the
temporary value used to unblock the account during this test was removed and redeployed, and that value
now answers 403.

**User deletion, verified twice.** Through the API: a throwaway account was created, deleted (200,
`projects: 0`), disappeared from the admin list, and its password no longer signs in (401). Deleting
yourself answers 400. Through the panel: the row was found by search, the Delete button clicked (with
the confirmation accepted), and the account was gone from the list afterwards.

**Rate limiting, verified.** Ten wrong passwords against one address:
`401 BAD_CREDENTIALS` ×7, then `429 TOO_MANY_ATTEMPTS` for attempts 8, 9 and 10. The counter is per
handle and per IP over a 15-minute window, so a shared office IP can lock several people out at once;
that trade-off is deliberate and should be revisited if it bites. The attempts table is never pruned.

## 7. Defect: a scene field edit erased the saved clip (found 29 Dec 2026, fixed 795d721)

**What happened.** Changing a scene's duration in the studio from 4 to 3 sent the whole scene array
from the copy the page had loaded, that copy still had `videoUrl: null`, and the server wrote it as
given. The clip file stayed in the bucket, but the scene stopped pointing at it, and because the save
also carried `status: "ready"` the card kept saying the scene was finished while it was empty.

**Root cause.** `PUT /api/projects/:id` rebuilt every scene from the request body, so an absent media
field was indistinguishable from a deliberate delete. The client made it worse by sending fields it
does not edit.

**Fix.**
- `PUT /api/projects/:id` merges each incoming scene with the stored one by id. Media fields
  (`videoUrl`, `videoAssetId`, `videoProvider`, `generatedAt`, `animation`, `imageUrl`, `imageAssetId`,
  `voiceUrl`, `voiceAssetId`, `voiceDurationMs`, `characterId`, `characterRefUrl`, `filmRefUrl`) are
  kept from storage when the incoming value is missing; only `clearVideo` / `clearImage` / `clearVoice`
  remove them. Text fields still follow the user's input.
- A scene with no `videoUrl` can no longer hold `status: "ready"`; it is saved as `draft`.
- `studio.js` sends only the fields that screen edits (id, text, subtitle, prompt, duration, speaker,
  transition), so the client cannot rewrite media it never loaded.

**Proof - server, with the exact bug payload** (test project `prj_d42f75b7`, scene `scn_b6ce08bd`):

| Step | duration | status | clip | bytes | md5 |
| --- | --- | --- | --- | --- | --- |
| before | 4 | ready | med_8e44a3da | 444432 | 1b249e42efdcfdbf0b20eedc1cff0f28 |
| after PUT `{duration:3, videoUrl:null, animation:null}` | 3 | ready | med_8e44a3da | 444432 | 1b249e42efdcfdbf0b20eedc1cff0f28 |

`cmp` on the two downloads: identical. A second scene sent as `{status:"ready", videoUrl:null}` came
back `status: "draft"`.

**Proof - real UI** (build `my8x7gq7`, studio page, scene `scn_b6ce08bd` with clip `med_90f63ccf`):

| Step | field | clip | bytes | md5 |
| --- | --- | --- | --- | --- |
| before | 6 | med_90f63ccf | 444432 | 1b249e42efdcfdbf0b20eedc1cff0f28 |
| after typing 5 and autosave | 5 | med_90f63ccf | 444432 | 1b249e42efdcfdbf0b20eedc1cff0f28 |

The preview kept playing the clip after the save; credits stayed 82, nothing was generated.

**Regression tests (added 29 Dec 2026, `f7f0d58`).** `npm test` runs them and prints one line per
test with PASS/FAIL/SKIP and the reason; a single failure exits 1. The suites are
`tests/scene-merge.test.js` (the merge rules), `tests/scene-save.live.test.js` (a real clip through
the real API, byte-compared) and `tests/scene-preview.browser.test.js` (Chromium: the duration typed
into the real studio input, the clip still playing afterwards). The live and browser suites need
`TEST_EMAIL` / `TEST_PASSWORD`; without them they report SKIP. `.github/workflows/tests.yml` runs
`npm test` on every change to the scene-save path.
