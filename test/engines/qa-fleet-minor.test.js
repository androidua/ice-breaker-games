// QA fleet 2026-09-20 · the nine findings that were left open (docs/qa-fleet-2026-09.md,
// "Still open" #1-#3 and #5-#9; #4, the Bomber round-end timer, needs a live server
// and lives in test/integration/bomber-roundend-timer.test.js).
//
// Every "the engine refuses X" assertion is paired with a positive control that
// shows the same action shape DOES work when it should. A silently ignored
// action is indistinguishable from a passing test (see the methodology note in
// that doc), so the controls are not optional.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTriviaState, handleTriviaAction } from "../../server/trivia-engine.js";
import { createEmojiState, handleEmojiAction } from "../../server/emoji-engine.js";
import { createGameState, setSnakeDirection, DIRECTIONS } from "../../server/engine.js";
import {
  handleWordChainAction,
  eliminateCurrentPlayer,
  removeWordChainPlayer,
} from "../../server/wordchain-engine.js";
import { createSketchState, handleSketchAction, serializeSketch } from "../../server/sketch-engine.js";
import { identityRng } from "../helpers/rng.js";

// ── #1 Trivia: a non-integer answer index ─────────────────────────────────

test("Trivia: a non-integer answer index is refused and does not lock the player out", () => {
  const s = createTriviaState({ players: [{ id: "a" }, { id: "b" }], rng: identityRng });

  const fractional = handleTriviaAction(s, "a", { kind: "answer", index: 1.5 });
  assert.equal(fractional.answers.has("a"), false, "1.5 must not be stored as an answer");
  const notANumber = handleTriviaAction(s, "a", { kind: "answer", index: NaN });
  assert.equal(notANumber.answers.has("a"), false, "NaN must not be stored as an answer");

  // Positive control: the same player can still answer properly afterwards. Before
  // the fix the stored 1.5 tripped the duplicate guard and this answer was ignored.
  const corrected = handleTriviaAction(fractional, "a", { kind: "answer", index: 2 });
  assert.equal(corrected.answers.get("a")?.index, 2, "a valid index is accepted after a refused one");
});

// ── #2 #3 Emoji: clue clamping and type check ────────────────────────────

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const codePoints = (str) => Array.from(str).length;

function composing() {
  const s = createEmojiState({ players: [{ id: "a" }, { id: "b" }], rng: identityRng });
  return { s, teller: s.storytellerId };
}
const submitClue = (emojis) => {
  const { s, teller } = composing();
  return handleEmojiAction(s, teller, { kind: "submitEmojis", emojis });
};

test("Emoji: a clue is never cut inside a surrogate pair", () => {
  // One BMP symbol then 20 two-unit emoji: unit 30 falls in the middle of an emoji.
  const clue = "❤" + "😀".repeat(20);
  const after = submitClue(clue);

  assert.equal(after.status, "guessing", "positive control: a normal clue is accepted");
  assert.equal(LONE_SURROGATE.test(after.emojis), false, "no lone surrogate may reach guessers");
  assert.equal(after.emojis, clue, "21 characters is under the cap, so nothing is cut");
});

test("Emoji: the 30-character cap counts characters, not UTF-16 units", () => {
  const after = submitClue("😀".repeat(40));

  assert.equal(codePoints(after.emojis), 30, "40 emoji are cut to exactly 30");
  assert.equal(LONE_SURROGATE.test(after.emojis), false);
});

test("Emoji: a composite emoji at the cap is kept whole, not split into parts", () => {
  // The picker lets a player add an emoji at 29 units, so this is reachable.
  const family = "👨‍👩‍👧‍👦";
  const clue = "x".repeat(29) + family;
  const after = submitClue(clue);

  assert.equal(after.emojis, clue, "30 characters, so the family emoji survives intact");
});

test("Emoji: one absurdly long 'character' cannot bypass the length cap", () => {
  const after = submitClue("a" + "́".repeat(500)); // a single grapheme of 501 code points

  assert.equal(after.status, "guessing", "positive control: it is still accepted");
  assert.ok(codePoints(after.emojis) <= 60, "the backstop keeps the clue small");
});

test("Emoji: a non-string clue is refused rather than stringified", () => {
  const { s, teller } = composing();

  for (const bad of [null, undefined, 42, true, ["🎬", "🦖"], {}]) {
    const after = handleEmojiAction(s, teller, { kind: "submitEmojis", emojis: bad });
    assert.equal(after.status, "composing", `${JSON.stringify(bad)} must not become the round's clue`);
  }
  const ok = handleEmojiAction(s, teller, { kind: "submitEmojis", emojis: "🎬🦖" });
  assert.equal(ok.status, "guessing", "positive control: a real string is accepted");
});

// ── #6 Snake: direction names ────────────────────────────────────────────

test("Snake: direction names are accepted in either case", () => {
  const s = createGameState({ rows: 30, cols: 30, players: [{ id: "a" }, { id: "b" }], rng: identityRng });
  const pending = (state) => state.snakes.get("a").pendingDirection;

  // Player "a" spawns heading RIGHT, so LEFT is a refused reversal; UP, DOWN and
  // RIGHT are real changes.
  for (const name of ["UP", "DOWN", "RIGHT"]) {
    const upper = setSnakeDirection(s, "a", name);
    assert.deepEqual(pending(upper), DIRECTIONS[name], `positive control: "${name}" works`);

    const lower = setSnakeDirection(s, "a", name.toLowerCase());
    assert.deepEqual(pending(lower), DIRECTIONS[name], `"${name.toLowerCase()}" must work too, not be dropped silently`);
  }

  assert.equal(pending(setSnakeDirection(s, "a", "left")), null, "a reversal is still refused in lower case");
  assert.equal(pending(setSnakeDirection(s, "a", 5)), null, "a non-string is still ignored");
});

// ── #7 #8 #9 Word Chain ─────────────────────────────────────────────────

function chain(ids, extra = {}) {
  return {
    status: "playing",
    playerIds: [...ids],
    turnOrder: [...ids],
    eliminated: new Set(),
    currentIndex: 0,
    currentPlayerId: ids[0],
    currentWord: null,
    usedWords: new Set(),
    timer: 15,
    round: 1,
    roundWinnerId: null,
    lastEliminatedId: null,
    invalidReason: null,
    scores: new Map(ids.map((id) => [id, 0])),
    ...extra,
  };
}
const submit = (state, word) => handleWordChainAction(state, "a", { kind: "submit", word });

test("Word Chain: a non-string word is refused instead of coerced", () => {
  const s = chain(["a", "b"]);

  // "null" is a real ENABLE2k word, so String(null) used to be a legal first move.
  for (const bad of [null, undefined, 42, ["apple"], {}]) {
    assert.strictEqual(submit(s, bad), s, `${JSON.stringify(bad)} must leave the state untouched`);
  }
  const ok = submit(s, "apple");
  assert.equal(ok.currentWord, "apple", "positive control: a real word is accepted");
  assert.equal(ok.currentPlayerId, "b", "...and the turn advances");
});

test("Word Chain: a submit that normalises to nothing gets feedback and clears a stale reason", () => {
  const stale = chain(["a", "b"], { currentWord: "apple", invalidReason: "wrong_letter" });

  const after = submit(stale, "1234");
  assert.equal(after.invalidReason, "not_a_word", "the player is told it did not count");
  assert.equal(after.currentPlayerId, "a", "still their turn");

  const real = submit(stale, "eagle");
  assert.equal(real.invalidReason, null, "positive control: a valid word still clears the reason");
});

test("Word Chain: a stale invalid reason does not survive into round_end", () => {
  const stale = chain(["a", "b"], { invalidReason: "wrong_letter" });

  const timedOut = eliminateCurrentPlayer(stale);
  assert.equal(timedOut.status, "round_end", "positive control: eliminating one of two ends the round");
  assert.equal(timedOut.invalidReason, null, "timeout path");

  const left = removeWordChainPlayer(stale, "b");
  assert.equal(left.status, "round_end", "positive control: a leaver ends a two-player round");
  assert.equal(left.invalidReason, null, "disconnect path");
});

// ── #5 Sketch: a correct guess is not broadcast verbatim ─────────────────

test("Sketch: a correct guess is announced, not shown, to players who have not guessed yet", () => {
  const state = createSketchState({
    players: [{ id: "p1" }, { id: "p2" }, { id: "p3" }],
    rng: identityRng,
  });
  const drawer = state.drawerId;
  const [winner, bystander] = state.playerIds.filter((id) => id !== drawer);

  const wrong = "zzz-not-the-word";
  let s = handleSketchAction(state, winner, { kind: "guess", text: wrong });
  s = handleSketchAction(s, winner, { kind: "guess", text: s.word });

  // Positive control: the correct guess really registered (not silently ignored).
  assert.equal(s.roundWinnerId, winner, "the correct guess won the round");
  assert.equal(s.scores.get(winner), 1);

  const view = serializeSketch(s, bystander);
  assert.equal(
    JSON.stringify(view).toLowerCase().includes(s.word.toLowerCase()),
    false,
    "the secret word must not appear anywhere in a bystander's view",
  );

  const feedWrong = view.guesses.find((g) => !g.correct);
  assert.equal(feedWrong?.text, wrong, "positive control: ordinary guesses still show verbatim");
  const feedRight = view.guesses.find((g) => g.correct);
  assert.equal(feedRight?.playerId, winner, "the correct guess is still in the feed, attributed to its player");

  assert.equal(serializeSketch(s, drawer).word, s.word, "the drawer still sees their own word");
});
