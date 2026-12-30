# Known gaps in the scene-save regression coverage

Written 30 Dec 2026. These are the parts of the scene save and the clip attach that no automated test
covers yet. They are listed here so a green run is never read as "everything is covered".

## 1. The clip is read back from our own storage before a scene says "completed"

`POST /api/projects/:id/scenes/:sceneId/attach` stores the bytes, then downloads them again and
requires the same length and a playable container before it writes `state: "completed"`. If the
read-back is short or unreadable it answers `502 STORE_VERIFY_FAILED` and leaves the scene untouched.

- **Not covered.** The success path is exercised by the live and browser suites (they attach a real
  clip and compare md5), but nothing tests the refusal.
- To cover it we need a way to make the read-back fail on purpose. The cheapest honest route is a test
  hook that is off in production: for example, an admin-only flag that makes `storeClipBytes` truncate
  the stored object for one request, or a stubbed `inspectClip`. Either needs a small code change plus
  a decision on how the hook is gated, because a hook that can corrupt a stored clip in production is
  itself a risk.

## 2. `clearImage` and `clearVoice`

The merge honours three explicit clear flags. Only `clearVideo` has a test (`test 3b`).

- **Not covered:** removing a still on purpose, removing a voice track on purpose.
- To cover it: two more unit tests in `tests/scene-merge.test.js` on the same pattern as `test 3b`.
  No infrastructure needed, a few minutes of work.

## 3. The `STORE_VERIFY_FAILED` answer itself

Same as gap 1, seen from the caller's side: the status code, the message and the fact that the scene
record is unchanged after a refused attach.

- **Not covered.** Needs the same injection point as gap 1 before it can be asserted end to end.

## 4. What the CI does not run at all

`tests/scene-save.live.test.js` and `tests/scene-preview.browser.test.js` need `TEST_EMAIL` and
`TEST_PASSWORD`. The owner decided there are no account secrets on GitHub, so in CI they report SKIP
and are counted as skipped, never as passed. They are run by hand:

    TEST_EMAIL=... TEST_PASSWORD=... npm test

## 5. Not covered anywhere

- Two clients saving the same project at the same moment (last write wins, untested).
- Authorization: another user's project id must answer 404.
- `clearImage` / `clearVoice` interactions with a scene that also has a clip.
