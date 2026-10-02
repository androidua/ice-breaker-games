import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const WORDS = new Set(
  readFileSync(join(__dirname, "words-en.txt"), "utf8")
    .split("\n")
    .map((w) => w.trim().toLowerCase())
    .filter(Boolean)
);

const TURN_DURATION = 15;
const REVEAL_DURATION = 4;

export function createWordChainState({ players, rng }) {
  const playerIds = players.map((p) => p.id);
  const scores = new Map();
  playerIds.forEach((id) => scores.set(id, 0));

  // Shuffle player order for fair turn assignment
  const order = fisherYates(playerIds, rng);

  return {
    gameType: "wordchain",
    status: "playing",
    playerIds,
    turnOrder: order,
    currentIndex: 0,
    currentPlayerId: order[0],
    currentWord: null,       // The last valid word played
    usedWords: new Set(),
    eliminated: new Set(),
    timer: TURN_DURATION,
    round: 1,
    roundWinnerId: null,
    lastEliminatedId: null,
    scores,
  };
}

function fisherYates(arr, rng) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function handleWordChainAction(state, playerId, action) {
  if (action.kind === "submit") {
    return submitWord(state, playerId, action.word);
  }
  return state;
}

function submitWord(state, playerId, word) {
  if (state.status !== "playing") return state;
  if (playerId !== state.currentPlayerId) return state;

  // String(null) is "null", which is a real dictionary word: refuse, don't coerce.
  if (typeof word !== "string") return state;

  const w = word.trim().toLowerCase().replace(/[^a-z]/g, "");
  // Digits or symbols only. Say so, rather than leaving the screen as it was
  // (and a stale reason from an earlier attempt on it).
  if (w.length === 0) return { ...state, invalidReason: "not_a_word" };

  // Must start with last letter of current word (if there is one)
  if (state.currentWord !== null) {
    const lastLetter = state.currentWord[state.currentWord.length - 1];
    if (w[0] !== lastLetter) return { ...state, invalidReason: "wrong_letter" };
  }

  // Can't reuse a word
  if (state.usedWords.has(w)) return { ...state, invalidReason: "already_used" };

  // Must be a real word
  if (!WORDS.has(w)) return { ...state, invalidReason: "not_a_word" };

  // Valid word — award points, advance turn
  const usedWords = new Set(state.usedWords);
  usedWords.add(w);

  const scores = new Map(state.scores);
  scores.set(playerId, (scores.get(playerId) || 0) + 1);

  const { nextIndex, nextPlayerId } = advanceTurn(state);

  return {
    ...state,
    status: "playing",
    currentWord: w,
    usedWords,
    scores,
    currentIndex: nextIndex,
    currentPlayerId: nextPlayerId,
    timer: TURN_DURATION,
    invalidReason: null,
  };
}

function advanceTurn(state) {
  const active = state.turnOrder.filter((id) => !state.eliminated.has(id));
  const currentPos = active.indexOf(state.currentPlayerId);
  const nextPos = (currentPos + 1) % active.length;
  return { nextIndex: nextPos, nextPlayerId: active[nextPos] };
}

// Called when timer runs out on the current player's turn
export function eliminateCurrentPlayer(state) {
  // Position of the eliminated player in the active list BEFORE removal.
  const activeBefore = state.turnOrder.filter((id) => !state.eliminated.has(id));
  const pos = activeBefore.indexOf(state.currentPlayerId);

  const eliminated = new Set(state.eliminated);
  eliminated.add(state.currentPlayerId);
  const lastEliminatedId = state.currentPlayerId;

  const active = state.turnOrder.filter((id) => !eliminated.has(id));

  if (active.length <= 1) {
    const winnerId = active.length === 1 ? active[0] : null;
    const scores = new Map(state.scores);
    if (winnerId) scores.set(winnerId, (scores.get(winnerId) || 0) + 3); // bonus for winning
    return {
      ...state,
      status: "round_end",
      eliminated,
      lastEliminatedId,
      roundWinnerId: winnerId,
      scores,
      timer: REVEAL_DURATION,
      invalidReason: null,
    };
  }

  // Removing the current player shifts everyone after them down one slot, so the
  // next player now sits at the eliminated player's old position (wrapping to 0
  // if they were last). Derive from that position — never a stale currentIndex.
  const nextIndex = pos % active.length;
  const nextPlayerId = active[nextIndex];
  return {
    ...state,
    status: "playing",
    eliminated,
    lastEliminatedId,
    currentIndex: nextIndex,
    currentPlayerId: nextPlayerId,
    timer: TURN_DURATION,
    invalidReason: null,
  };
}

// Called when a player leaves mid-game (disconnect). Unlike a timeout — which
// always eliminates the CURRENT player — a disconnect can target any player, so
// this generalises eliminateCurrentPlayer. The leaver is pruned from playerIds
// (the persistent roster nextWordChainRound reshuffles) so a future round can't
// resurrect them, added to `eliminated` (out of play this round), and the turn
// pointer is kept valid. When only one active player is left the round ends with
// them as the winner — same as a last-man-standing timeout.
export function removeWordChainPlayer(state, playerId) {
  if (!state.playerIds.includes(playerId)) return state;

  const playerIds = state.playerIds.filter((id) => id !== playerId);

  // Already out of play this round (e.g. timed out earlier): nothing to advance,
  // just keep them out of the next round's roster.
  if (state.eliminated.has(playerId)) {
    return { ...state, playerIds };
  }

  const wasCurrent = state.currentPlayerId === playerId;
  // Position of the leaver in the active list BEFORE removal — used to find the
  // next player only when they were the current one (mirrors eliminateCurrentPlayer).
  const activeBefore = state.turnOrder.filter((id) => !state.eliminated.has(id));
  const pos = activeBefore.indexOf(playerId);

  const eliminated = new Set(state.eliminated);
  eliminated.add(playerId);
  const active = state.turnOrder.filter((id) => !eliminated.has(id));

  if (active.length <= 1) {
    const winnerId = active.length === 1 ? active[0] : null;
    const scores = new Map(state.scores);
    if (winnerId) scores.set(winnerId, (scores.get(winnerId) || 0) + 3); // same bonus as a timeout win
    return {
      ...state,
      status: "round_end",
      playerIds,
      eliminated,
      lastEliminatedId: playerId,
      roundWinnerId: winnerId,
      scores,
      timer: REVEAL_DURATION,
      invalidReason: null,
    };
  }

  // Round continues. If the leaver was the active player, advance the turn to the
  // player now sitting at their old position (wrapping to 0). Otherwise the turn
  // is unchanged, but currentIndex must be re-derived since the active list shrank.
  let currentPlayerId = state.currentPlayerId;
  let timer = state.timer;
  if (wasCurrent) {
    currentPlayerId = active[pos % active.length];
    timer = TURN_DURATION;
  }

  return {
    ...state,
    status: "playing",
    playerIds,
    eliminated,
    lastEliminatedId: wasCurrent ? playerId : state.lastEliminatedId,
    currentIndex: active.indexOf(currentPlayerId),
    currentPlayerId,
    timer,
    invalidReason: null,
  };
}

export function nextWordChainRound(state, rng) {
  const order = fisherYates(state.playerIds, rng);
  const scores = new Map(state.scores);
  return {
    ...state,
    status: "playing",
    turnOrder: order,
    currentIndex: 0,
    currentPlayerId: order[0],
    currentWord: null,
    usedWords: new Set(),
    eliminated: new Set(),
    timer: TURN_DURATION,
    round: state.round + 1,
    roundWinnerId: null,
    lastEliminatedId: null,
    invalidReason: null,
    scores,
  };
}

export function tickWordChain(state) {
  if (state.timer == null || state.timer <= 0) return state;
  return { ...state, timer: state.timer - 1 };
}

export function serializeWordChain(state) {
  return {
    gameType: "wordchain",
    status: state.status,
    currentPlayerId: state.currentPlayerId,
    currentWord: state.currentWord,
    usedWords: [...state.usedWords],
    eliminated: [...state.eliminated],
    timer: state.timer,
    round: state.round,
    roundWinnerId: state.roundWinnerId,
    lastEliminatedId: state.lastEliminatedId,
    invalidReason: state.invalidReason || null,
    scores: Object.fromEntries(state.scores),
  };
}
