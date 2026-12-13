// Player names arrive straight off the wire and are shown to everyone in the
// room, so they are cleaned here. Pure: no imports, no side effects.
//
// What this stops: text-direction tricks ("‮gnp.exe" displays reversed),
// invisible names, stacks of accents that spill over the rows around them, a
// character cut in half by the length limit, and copying another player's name.
// It is not a swear filter: those are easy to dodge and block real names. The
// host can remove a player instead.

const MAX_NAME = 16;
const JOINERS = /[‌‍]/gu; // needed by emoji families and some scripts
// Characters that count as letters or symbols but draw nothing.
const BLANK = /[ᅟᅠ⠀ㅤﾠ]/gu;
const VISIBLE = /[\p{L}\p{N}\p{P}\p{S}]/u;

const clip = (s, max) => Array.from(s).slice(0, max).join("").replace(/[\s‌‍]+$/u, "");

export function cleanName(name) {
  if (typeof name !== "string") return "Player";
  const cleaned = name
    .slice(0, 200) // the rest can never matter; don't run regexes over 16 KB
    .normalize("NFC")
    .replace(/[^\S\uFEFF]+/gu, " ") // U+FEFF is invisible, yet \s matches it
    .replace(/\p{C}/gu, (c) => (c === "‌" || c === "‍" ? c : ""))
    .replace(BLANK, "")
    .replace(/(\p{M}{3})\p{M}+/gu, "$1")
    .trim();
  const clipped = clip(cleaned, MAX_NAME);
  return VISIBLE.test(clipped) ? clipped : "Player";
}

// Two names that look the same to a reader must compare equal.
const lookalike = (name) => name.normalize("NFKC").replace(JOINERS, "").toLowerCase();

// "Ana" joining a room that has an "Ana" becomes "Ana 2".
export function uniqueName(name, taken) {
  const used = new Set(Array.from(taken, lookalike));
  if (!used.has(lookalike(name))) return name;
  for (let n = 2; ; n++) {
    const suffix = ` ${n}`;
    const candidate = clip(name, MAX_NAME - suffix.length) + suffix;
    if (!used.has(lookalike(candidate))) return candidate;
  }
}
