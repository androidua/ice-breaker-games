// Values a hand-written client can send that the real one never does. A refusal
// returns the same state object, which index.js reads as "nothing to broadcast".
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTruthsState, handleTruthsAction } from "../../server/truths-engine.js";
import { createTriviaState, handleTriviaAction } from "../../server/trivia-engine.js";
import { createEmojiState, handleEmojiAction } from "../../server/emoji-engine.js";
import { createSketchState, handleSketchAction } from "../../server/sketch-engine.js";
import { createWordChainState, handleWordChainAction } from "../../server/wordchain-engine.js";
import { createTyperacerState, handleTyperacerAction } from "../../server/typeracer-engine.js";
import { createBomberState, handleBomberAction } from "../../server/bomber-engine.js";
import { createVotingState, submitVote } from "../../server/voting-engine.js";

const players = [{ id: "a", name: "A", color: "#000" }, { id: "b", name: "B", color: "#111" }];
const make = (create) => create({ players, rng: () => 0.4 });
const NOT_TEXT = [null, undefined, 5, {}, ["x"], { toString: 1 }];

test("Two Truths: the lie and the votes must be whole numbers, statements text", () => {
  const s = make(createTruthsState);
  const submit = (statements, lieIndex) => handleTruthsAction(s, s.presenterId, { kind: "submitStatements", statements, lieIndex });
  // 0.5 used to be accepted: no vote could match it, so the presenter always won.
  for (const bad of [0.5, 1.5, -1, 3, "1", null, NaN]) assert.equal(submit(["x", "y", "z"], bad), s, String(bad));
  for (const bad of NOT_TEXT) assert.equal(submit([bad, "y", "z"], 1), s);
  const voting = submit(["x", "y", "z"], 1);
  assert.equal(voting.status, "voting");
  const voter = players.find((p) => p.id !== s.presenterId).id;
  for (const bad of [0.5, -1, 3, "1"]) assert.equal(handleTruthsAction(voting, voter, { kind: "vote", index: bad }), voting);
  assert.equal(handleTruthsAction(voting, voter, { kind: "vote", index: 1 }).votes.get(voter), 1);
});

test("Trivia: an answer must be a whole number, or the player is locked out of a real one", () => {
  const s = make(createTriviaState);
  for (const bad of [1.5, -1, 4, "1"]) assert.equal(handleTriviaAction(s, "a", { kind: "answer", index: bad }), s);
  assert.ok(handleTriviaAction(s, "a", { kind: "answer", index: 1 }).answers.has("a"));
});

test("typed games refuse anything that isn't text", () => {
  const emoji = make(createEmojiState);
  const sketch = make(createSketchState);
  const guesser = players.find((p) => p.id !== sketch.drawerId).id;
  const chain = make(createWordChainState);
  const race = make(createTyperacerState);
  for (const bad of NOT_TEXT) {
    assert.equal(handleEmojiAction(emoji, emoji.storytellerId, { kind: "submitEmojis", emojis: bad }), emoji);
    assert.equal(handleSketchAction(sketch, guesser, { kind: "guess", text: bad }), sketch);
    assert.equal(handleWordChainAction(chain, chain.currentPlayerId, { kind: "submit", word: bad }), chain);
    assert.equal(handleTyperacerAction(race, "a", { kind: "progress", typed: bad }), race);
  }
  assert.equal(handleEmojiAction(emoji, emoji.storytellerId, { kind: "submitEmojis", emojis: "🐍" }).status, "guessing");
  assert.equal(handleSketchAction(sketch, guesser, { kind: "guess", text: "x" }).guesses.length, 1);
  assert.notEqual(handleWordChainAction(chain, chain.currentPlayerId, { kind: "submit", word: "zzz" }), chain);
  assert.notEqual(handleTyperacerAction(race, "a", { kind: "progress", typed: "x" }), race);
});

test("repeating a vote or a key release changes nothing", () => {
  const voted = submitVote(createVotingState(), "a", "snake");
  assert.equal(submitVote(voted, "a", "snake"), voted);
  assert.equal(submitVote(voted, "a", "trivia").votes.get("a"), "trivia");

  const bomber = make(createBomberState);
  assert.equal(handleBomberAction(bomber, "a", { kind: "stop" }), bomber);
  const moving = handleBomberAction(bomber, "a", { kind: "move", dir: "down" });
  assert.equal(handleBomberAction(moving, "a", { kind: "stop" }).players.get("a").moving, false);
});
