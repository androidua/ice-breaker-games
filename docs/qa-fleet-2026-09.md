# Parallel gameplay QA — 2026-09-20 (v1.22.2 → v1.22.3)

Ten QA agents drove real WebSocket clients through the production protocol
(`host` / `join` / `vote` / `gameAction` / `input`) against a live server — one
agent per game, 2–8 players each — plus an Opus-run room-layer suite and
targeted probes for anything an agent reported.

**Scale:** 186 games across 147 rooms; peak 17 concurrent rooms / 117 seats.
**Outcome:** 3 major bugs, all fixed in v1.22.3. 9 minor/cosmetic findings, all
fixed in v1.22.5 (listed below). One product question is still open. The server
itself was clean.

Harness and repro scripts live in [`tools/qa-bots/`](../tools/qa-bots/README.md).

---

## Server health: clean

| Metric | Result |
|---|---|
| Server error events (`"level":"error"`) | **0** |
| Game-loop aborts (`game_loop_error`) | **0** |
| Uncaught exceptions / unhandled rejections | **0** |
| RSS | avg 32 MB, peak 53 MB, no drift over 45 min |
| Event-loop lag p99 | peak **1.9 ms** under full fleet load |
| Room/seat reclaim | 17 rooms → 0, no leak |
| 16 malformed/non-JSON messages | server stayed healthy |

**Production** (`huddleplayroom.com`): action→broadcast round-trip **166–175 ms**
to Singapore via Cloudflare (matches the documented ~177 ms), and rooms reclaimed
~40 s after the last socket closed, exactly as the 45 s grace intends.

**Room layer — 19/19 passed.** Capacity (9th player refused), bad room code,
double-host on one socket, 16-char name clamping, mid-game join refusal, host-star
migration (**0 ms**), promoted host can actually start, resume restores player id
*and* host role, bogus resume token rejected with `resume_failed`, non-host
`endGame`/`skipPhase` ignored, tied game-vote resolution, leaderboard tiers.

---

## Fixed in v1.22.3

### 1. Tied round winners were silently dropped — MAJOR
Hot Take, Two Truths and Type Racer picked one round winner from a genuine tie
(strict `>` scan over a Map, or element `[0]`), so the credit in `room.roundWins`
— which the leaderboard shows and which `topWinners()` reads to decide the End
Game winner — went to whoever's packet landed first. Confirmed on production:
four Hot Take voters each scored +1 and exactly one was credited.

Fixed by giving all three engines the plural `roundWinnerIds` that Trivia and
Bomber already had, and looping at the award site via `awardRoundWins()`
(`server/index.js`). The singular `roundWinnerId` stays for the frontend, and the
Hot Take / Two Truths reveal banners now name every co-winner.

### 2. Type Racer's anti-cheat fell to an ordinary copy-paste — MAJOR
The existing gate only sets a **floor** on elapsed time, so waiting
`paragraph.length / MAX_CPS` seconds and then pasting finished with zero mistakes
at the fastest legal time. Measured live: the pasting racer scored **931 and won
the round** against honest typists on 901 / 876 / 851 / 811. The paragraph is
selectable text with no `onPaste` guard, so no modified client was needed.

Fixed with a token-bucket **rate** cap in `updateProgress` (MAX_CPS refill,
40-char burst for IME/autocorrect). Deliberately still content-blind — see the
open item below.

### 3. The 45 s resume grace left a stale engine roster — MAJOR
`reconcileDisconnect` already knew to prune a leaver (its Bomber branch exists so
`checkRoundEnd` resolves "instead of counting a phantom"), but it runs from
`handleDisconnect`, which the grace defers — and a round is far shorter than 45 s.
A disconnected Bomber player could stand still and win the round; Sketch could
hand the pencil to an empty chair.

Fixed by benching Bomber players on socket close, rolling role rotations forward
to someone present (`rotateToPresent`), and excluding absent seats from the Snake
round-win award. Snake itself is deliberately **not** benched — `resume.test.js`
#14 pins that an away snake keeps drifting so a quick reconnect resumes a living
snake.

---

## Minor findings: fixed in v1.22.5

All nine were fixed test-first. The engine-level tests are in
`test/engines/qa-fleet-minor.test.js`; #4 needs a live server and is in
`test/integration/bomber-roundend-timer.test.js`. Each "refused" assertion has a
positive control showing the same action shape works when valid.

| # | Game | Finding | Fix |
|---|---|---|---|
| 1 | Trivia | `submitAnswer` accepted `1.5` or `NaN`, which could never match, and the duplicate guard then locked the player out of correcting it. | Requires `Number.isInteger(index)`. |
| 2 | Emoji | `slice(0, 30)` counted UTF-16 units, so a multi-byte emoji could be cut in half and a lone surrogate reached guessers. | The clue is capped at 30 grapheme clusters (`Intl.Segmenter`), so no emoji, composite or not, is split. A 60 code-point backstop covers one "character" built from endless combining marks. |
| 3 | Emoji | `String(emojis)` turned `null`, arrays and objects into the round's clue. | Non-strings are refused. |
| 4 | Bomber | The round-end countdown froze: the loop was stopped on `round_end`, so `tickBomberTimer` (which already counts down there) never ran. | `round_end` gets its own 1 s display loop. It must start **before** `startPendingAdvance`, because `startLoop` clears pending advances. Test: the countdown ticks and round 2 still starts exactly once. Checked in a browser: `3S, 2S, 1S`, then round 2. |
| 5 | Sketch | A correct guess was broadcast verbatim in the shared feed. | `serializeSketch` sends `{ playerId, correct: true }` with no text; the client shows "X guessed it!". The drawer still sees the word, and reveal is unchanged. |
| 6 | Snake | `setSnakeDirection` accepted only upper case and dropped anything else silently. | Accepts either case, like Bomber. A reversal and a non-string are still refused. |
| 7 | Word Chain | `String(word)` made JSON `null` the real word "null". | Non-strings leave the state untouched. |
| 8 | Word Chain | A stale `invalidReason` survived into `round_end`. | Cleared in both round-ending branches (timeout and disconnect). |
| 9 | Word Chain | A submit that normalised to `""` gave no feedback and could leave a stale reason on screen. | Returns `invalidReason: "not_a_word"`. |

---

## Still open: one design question

**Type Racer still lets gibberish "finish."** `finished` is decided from length +
elapsed time, never content, so 118 characters of junk still counts as a finish
(floored at 50 points, which beats every honest non-finisher capped at 49) and
triggers the 20 s closing countdown that cuts everyone else's race short.

This was left alone on purpose: `test/engines/typeracer.test.js` records
**resolved decision #3** — fix the paste *"without inspecting content"*, because
"mistakes won't block you from finishing" is an intended rule. The v1.22.3 rate
cap closes the paste exploit without touching that. Closing the gibberish gap
means revisiting decision #3, which is a product call.

---

## Methodology note — two agent results did not survive verification

Worth recording, because both failure modes are easy to repeat:

1. **A whole Snake suite was invalid.** The agent sent lowercase directions;
   `setSnakeDirection` accepted only uppercase and discarded silently (it takes either case since v1.22.5). It was
   testing a game where *no input ever registered* and reported every check as
   passing — including "direction reversal correctly refused", when in truth
   everything was refused. Caught by noticing all 8 snakes died in ~1.6 s every
   run: the spawn layout (`server/engine.js`) puts snakes in four head-on pairs
   that collide simultaneously around tick 13 when nobody steers. Re-run
   correctly, Snake is healthy — 45 s / 374 ticks with 8 snakes, tick p50 131 ms
   / p99 134 ms against a 120 ms target, growth and food respawn verified, 0
   anomalies.
2. **A CRITICAL was really a LOW** (Sketch, minor finding #5 above) — corrected after
   testing exploitability directly rather than reasoning from the code.

**The rule both point at:** a silently-ignored action is indistinguishable from a
passing test. Every "the engine correctly refused X" claim needs a *positive
control* proving the same action shape does work when it should.

## Testing note — the grace blind spot

`test/integration/bomber-disconnect.test.js` already asserted "never credits the
ghost" and **passed**, because the shared `startServer()` helper defaults
`RESUME_GRACE_MS` to `0`. The suite was asserting the post-grace world while
production spends 45 s in the pre-grace one. `grace-stale-roster.test.js` now runs
with the grace explicitly set. **Write future disconnect tests both ways.**
