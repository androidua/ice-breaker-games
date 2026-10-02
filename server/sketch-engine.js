const DRAW_DURATION = 45;
const REVEAL_DURATION = 6;
// Canvas geometry must match CANVAS_SIZE in src/games/SketchGame.jsx.
const CANVAS_SIZE = 400;
// The client sends a piece every STROKE_CHUNK_POINTS (120) points, plus the
// tail when the finger lifts, so 200 leaves room without allowing a giant one.
const MAX_STROKE_POINTS = 200;
// Whole-round point budget: ~20k points is far more than anyone draws by hand
// in 45s, and bounds the serialised canvas to a few hundred KB.
const MAX_ROUND_POINTS = 20000;
const MAX_STROKES = 1000;
const MAX_GUESSES_PER_PLAYER = 20;
// The guess feed only ever shows the recent lines; sending every guess of the
// round to every player on every tick is pure amplification.
const FEED_GUESSES = 25;
const DEFAULT_COLOR = "#2a2a2a";
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

const WORDS_RAW = [
  // Animals
  "cat", "dog", "fish", "penguin", "dragon", "dinosaur", "butterfly",
  "elephant", "giraffe", "octopus", "shark", "whale", "spider", "turtle",
  "parrot", "jellyfish", "flamingo", "kangaroo", "gorilla", "snail",
  "crocodile", "eagle", "owl", "fox", "wolf", "bear", "panda", "koala",
  "dolphin", "seal", "crab", "lobster", "squid", "frog", "chameleon",
  "peacock", "toucan", "hummingbird", "sloth", "platypus", "armadillo",
  "hedgehog", "zebra", "hippo", "rhino", "camel", "llama", "alpaca",
  "raccoon", "skunk", "otter", "walrus", "narwhal", "axolotl",
  // Food & Drink
  "pizza", "hamburger", "ice cream", "sushi", "taco", "popcorn",
  "birthday cake", "donut", "pancake", "watermelon", "banana", "cupcake",
  "hot dog", "cookie", "lollipop", "coffee",
  "french fries", "burrito", "ramen", "waffle", "croissant", "pretzel",
  "cotton candy", "macaroni", "spaghetti", "dumpling", "sushi roll",
  "milkshake", "smoothie", "boba tea", "cocktail", "lemon", "pineapple",
  "avocado", "broccoli", "carrot", "mushroom", "corn on the cob",
  "grilled cheese", "nachos", "spring roll", "kebab", "fried egg",
  // Nature & Weather
  "tree", "flower", "mountain", "volcano", "waterfall", "cactus",
  "rainbow", "tornado", "lightning", "sunrise", "snowflake", "island",
  "campfire", "mushroom", "palm tree", "coral reef",
  "glacier", "desert", "cave", "swamp", "cliff", "hot spring",
  "tsunami", "avalanche", "blizzard", "hailstorm", "fog", "aurora",
  "tidal wave", "sand dune", "mangrove", "geyser", "oasis", "crater",
  "bamboo", "fern", "bonsai", "seaweed", "tumbleweed", "vine",
  // Transport & Machines
  "car", "airplane", "bicycle", "submarine", "rocket", "helicopter",
  "train", "sailboat", "skateboard", "hot air balloon", "tractor",
  "spaceship", "motorcycle", "fire truck",
  "tank", "canoe", "kayak", "gondola", "blimp", "jet ski",
  "bulldozer", "crane", "forklift", "ambulance", "police car",
  "hovercraft", "monorail", "cable car", "food truck", "rickshaw",
  // Buildings & Places
  "house", "castle", "lighthouse", "igloo", "pyramid", "skyscraper",
  "bridge", "windmill", "tent", "treehouse", "church", "stadium",
  "library", "museum", "aquarium", "zoo", "carnival", "harbour",
  "airport", "train station", "shopping mall", "hospital", "school",
  "prison", "barn", "cabin", "bunker", "spaceship hangar",
  "colosseum", "eiffel tower", "great wall", "taj mahal",
  // Objects
  "guitar", "robot", "umbrella", "camera", "telescope", "anchor",
  "treasure chest", "key", "clock", "crown", "sword", "diamond",
  "microphone", "backpack", "laptop", "candle", "ladder", "magnifying glass",
  "drum", "trophy",
  "compass", "lantern", "hourglass", "binoculars", "walkie talkie",
  "yo-yo", "kite", "boomerang", "catapult", "crystal ball",
  "safe", "zipline", "jackhammer", "periscope", "megaphone",
  "parachute", "slingshot", "grappling hook", "lock and chain",
  "fire extinguisher", "toolbox", "globe", "dartboard",
  "magic wand", "spell book", "potion", "shield",
  // People & Characters
  "astronaut", "pirate", "wizard", "ninja", "mermaid", "clown",
  "cowboy", "superhero", "ghost", "scarecrow", "angel",
  "vampire", "zombie", "fairy", "knight", "samurai", "viking",
  "detective", "chef", "firefighter", "surgeon", "scientist",
  "ballerina", "boxer", "surfer", "skier", "marathon runner",
  "circus performer", "street artist", "lifeguard",
  // Activities & Scenes
  "fireworks", "snowman", "fishing", "surfing", "roller coaster",
  "parachute", "bowling", "diving", "trampoline", "wrestling",
  "rock climbing", "bungee jumping", "kayaking", "ice skating",
  "water skiing", "hang gliding", "archery", "fencing", "gymnastics",
  "tug of war", "pillow fight", "treasure hunt", "campfire stories",
  "sand castle", "kite flying", "stargazing", "mud run",
  // Sports & Games
  "tennis", "football", "basketball", "baseball", "golf",
  "volleyball", "cricket", "rugby", "polo", "fencing",
  "chess", "poker", "darts", "ping pong", "billiards",
  "arm wrestling", "limbo", "tug of war", "relay race", "marathon",
  // Emotions & Abstract
  "surprise", "boredom", "excitement", "jealousy", "confusion",
  "daydream", "panic", "laughter", "loneliness", "pride",
  "friendship", "courage", "patience", "curiosity",
  // Pop Culture & Modern
  "selfie", "podcast", "streaming", "unboxing", "food truck",
  "influencer", "meme", "viral video", "drive-through",
  "flash mob", "escape room", "virtual reality",
  "photo bomb", "live stream", "crowdfunding",
];

const EXTRA_WORDS = [
  "scooter", "roller skates", "fountain", "picnic basket", "suitcase", "camping stove",
  "headphones", "smart watch", "bookmark", "notebook", "shopping cart", "mailbox",
  "traffic light", "stop sign", "laptop stand", "headlamp", "sleeping bag", "tent pole",
  "paint brush", "paint palette", "film camera", "drone", "tripod", "megaphone",
  "watering can", "sunflower", "rose", "oak tree", "palm leaf", "coconut",
  "sandcastle", "lifeboat", "surfboard", "wetsuit", "diving mask", "snorkel",
  "skate park", "arcade machine", "pinball", "ticket booth", "ferris wheel", "carousel",
  "treasure map", "compass rose", "pirate ship", "captain hat", "spyglass", "message in a bottle",
  "birthday candles", "party hat", "gift box", "confetti", "balloon bouquet", "streamers",
  "snow globe", "igloo village", "sled", "ski lift", "ice cave", "penguin colony",
  "jungle temple", "volcano island", "desert caravan", "oasis palm", "canyon bridge", "waterfall cave",
  "space station", "astronaut helmet", "moon rover", "satellite", "alien", "laser beam",
  "robot dog", "flying car", "hoverboard", "time machine", "portal", "hologram",
  "chef hat", "mixing bowl", "rolling pin", "cutting board", "frying pan", "toaster",
  "bento box", "bubble tea", "cupcake tower", "waffle cone", "pretzel stand", "taco truck",
  "soccer goal", "basketball hoop", "baseball glove", "tennis racket", "bow and arrow", "hockey stick",
  "race track", "finish line", "gold medal", "scoreboard", "whistle", "referee",
  "detective hat", "magnifying glass", "fingerprint", "crime scene", "secret code", "locked door",
  "wizard tower", "spell scroll", "dragon egg", "enchanted forest", "magic portal", "crystal cave",
  "haunted mansion", "ghost train", "pumpkin lantern", "spider web", "bat cave", "graveyard",
  "library card", "book shelf", "reading lamp", "study desk", "school bus", "playground",
  "music note", "piano", "violin", "drum set", "microphone stand", "concert stage",
  "movie camera", "director chair", "clapperboard", "red carpet", "award trophy", "spotlight",
  "city skyline", "subway train", "crosswalk", "coffee shop", "food stall", "street mural",
  "farm tractor", "barn door", "hay bale", "chicken coop", "wind turbine", "solar panel",
  "doctor bag", "stethoscope", "ambulance siren", "hospital bed", "x ray", "first aid kit",
  "firefighter helmet", "fire hydrant", "ladder truck", "smoke alarm", "rescue rope", "safety cone",
  "campfire guitar", "marshmallow", "hiking boots", "trail sign", "binoculars", "map pin",
  "cloud", "rain cloud", "sun", "moon", "thunderbolt", "rain puddle",
  "paper airplane", "origami crane", "kite string", "yo yo trick", "chess board", "puzzle piece",
  "treasure chest room", "secret tunnel", "hidden key", "escape plan", "trap door", "laser maze",
  "pizza slice", "burger combo", "sushi platter", "ramen bowl", "pancake stack", "ice cream cart",
  "parade float", "marching band", "street dancer", "fireworks show", "festival gate", "food court",
  "beach umbrella", "lifeguard chair", "seashell", "sand dune", "wave", "boat dock",
  "mountain cabin", "snow peak", "pine forest", "river raft", "rock cliff", "camp trail",
  "game controller", "joystick", "virtual headset", "pixel heart", "high score", "loading bar",
];

function normalizeWord(word) {
  return String(word).trim().toLowerCase().replace(/\s+/g, " ");
}

function isValidWord(word) {
  const text = String(word).trim();
  if (!text || text.length < 2 || text.length > 40) return false;
  if (!/[a-z]/i.test(text)) return false;
  return true;
}

function buildWordBank() {
  const bank = [];
  const seen = new Set();

  const add = (word) => {
    if (!isValidWord(word)) return;
    const clean = String(word).trim();
    const key = normalizeWord(clean);
    if (seen.has(key)) return;
    seen.add(key);
    bank.push(clean);
  };

  WORDS_RAW.forEach(add);
  EXTRA_WORDS.forEach(add);
  return bank;
}

const WORDS = buildWordBank();

function fisherYates(arr, rng) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function createSketchState({ players, rng }) {
  const playerIds = players.map((p) => p.id);
  const scores = new Map();
  playerIds.forEach((id) => scores.set(id, 0));

  const shuffledWords = fisherYates(WORDS, rng);

  // Shuffle player order so the first drawer is random.
  const shuffledPlayers = fisherYates(playerIds, rng);
  const firstDrawer = shuffledPlayers[0];
  const turnQueue = shuffledPlayers.slice(1);

  return {
    gameType: "sketch",
    status: "drawing",
    playerIds,
    drawerId: firstDrawer,
    turnQueue,
    word: shuffledWords[0],
    strokes: [],
    pointCount: 0,
    guesses: [],
    guessCounts: new Map(),
    correctGuessers: [],
    scores,
    round: 1,
    timer: DRAW_DURATION,
    wordPool: shuffledWords,
    poolIndex: 1,
    roundWinnerId: null,
    revealIn: null,
  };
}

export function handleSketchAction(state, playerId, action) {
  switch (action.kind) {
    case "draw":
      return addStroke(state, playerId, action.points, action.color);
    case "clear":
      return clearCanvas(state, playerId);
    case "guess":
      return submitSketchGuess(state, playerId, action.text);
    default:
      return state;
  }
}

// A stroke arrives straight off the wire, so every point is rebuilt here: two
// finite numbers, rounded and clamped to the canvas. Anything else is dropped.
// Without this a drawer can put 16 KB of arbitrary JSON in one stroke, and the
// canvas is re-broadcast to every player — enough to exhaust the server's heap.
function cleanPoints(points) {
  if (!Array.isArray(points)) return null;
  const clean = [];
  for (const p of points) {
    if (clean.length >= MAX_STROKE_POINTS) break;
    if (!p || typeof p !== "object" || Array.isArray(p)) continue;
    const x = Number(p.x);
    const y = Number(p.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    clean.push({ x: clampToCanvas(x), y: clampToCanvas(y) });
  }
  // One point draws nothing (the client needs two to move the pen).
  return clean.length >= 2 ? clean : null;
}

function clampToCanvas(n) {
  return Math.min(CANVAS_SIZE, Math.max(0, Math.round(n)));
}

function addStroke(state, playerId, points, color) {
  if (state.status !== "drawing") return state;
  if (playerId !== state.drawerId) return state;
  if (state.strokes.length >= MAX_STROKES) return state;
  // Strokes are cheap individually; a whole round's worth is the real budget.
  if ((state.pointCount || 0) >= MAX_ROUND_POINTS) return state;

  const clean = cleanPoints(points);
  if (!clean) return state;

  const stroke = { points: clean, color: COLOR_RE.test(color) ? color : DEFAULT_COLOR };
  return {
    ...state,
    strokes: [...state.strokes, stroke],
    pointCount: (state.pointCount || 0) + clean.length,
  };
}

function clearCanvas(state, playerId) {
  if (state.status !== "drawing") return state;
  if (playerId !== state.drawerId) return state;
  // The point budget is not refunded: clearing must not reset the round's cost.
  return { ...state, strokes: [] };
}

function submitSketchGuess(state, playerId, text) {
  if (state.status !== "drawing") return state;
  if (playerId === state.drawerId) return state;
  if (state.correctGuessers.includes(playerId)) return state;
  // Round already won — ignore late guesses
  if (state.roundWinnerId !== null) return state;
  // Each guess is broadcast to the whole room, so a player gets a fixed budget
  // per round (Emoji has had one from the start; Sketch hadn't).
  if ((state.guessCounts.get(playerId) || 0) >= MAX_GUESSES_PER_PLAYER) return state;

  const guess = String(text).trim().slice(0, 200);
  if (guess.length === 0) return state;

  const correct = guess.toLowerCase() === state.word.toLowerCase();

  const guesses = [...state.guesses, { playerId, text: guess, correct }];
  const correctGuessers = correct
    ? [...state.correctGuessers, playerId]
    : state.correctGuessers;
  const guessCounts = new Map(state.guessCounts);
  guessCounts.set(playerId, (guessCounts.get(playerId) || 0) + 1);

  let scores = state.scores;
  let roundWinnerId = state.roundWinnerId;
  let revealIn = state.revealIn;

  if (correct) {
    // First correct guesser wins — award exactly 1 point and start countdown
    scores = new Map(state.scores);
    scores.set(playerId, (scores.get(playerId) || 0) + 1);
    roundWinnerId = playerId;
    revealIn = 3;
  }

  return { ...state, guesses, correctGuessers, guessCounts, scores, roundWinnerId, revealIn };
}

export function allSketchGuessersCorrect(state) {
  const guessers = state.playerIds.filter((id) => id !== state.drawerId);
  return guessers.length > 0 && guessers.every((id) => state.correctGuessers.includes(id));
}

export function tickSketch(state) {
  if (state.timer == null || state.timer <= 0) return state;
  const newTimer = state.timer - 1;
  // If revealIn countdown is active, decrement it too
  const newRevealIn = state.revealIn != null && state.revealIn > 0
    ? state.revealIn - 1
    : state.revealIn;
  return { ...state, timer: newTimer, revealIn: newRevealIn };
}

export function revealSketch(state) {
  // roundWinnerId is already set by submitSketchGuess (first correct guesser).
  // If time ran out with no correct guess, roundWinnerId remains null.
  return { ...state, status: "reveal", timer: REVEAL_DURATION, revealIn: null };
}

export function nextSketchRound(state, rng) {
  // Advance through the shuffled queue; reshuffle when it empties.
  let queue = state.turnQueue || [];
  let nextDrawer;
  if (queue.length > 0) {
    [nextDrawer, ...queue] = queue;
  } else {
    const shuffled = fisherYates(state.playerIds, rng);
    [nextDrawer, ...queue] = shuffled;
  }

  let wordPool = state.wordPool;
  let poolIndex = state.poolIndex ?? 1;
  if (poolIndex >= wordPool.length) {
    wordPool = fisherYates(WORDS, rng);
    poolIndex = 0;
  }
  const word = wordPool[poolIndex];

  return {
    ...state,
    status: "drawing",
    drawerId: nextDrawer,
    turnQueue: queue,
    word,
    wordPool,
    poolIndex: poolIndex + 1,
    strokes: [],
    pointCount: 0,
    guesses: [],
    guessCounts: new Map(),
    correctGuessers: [],
    round: state.round + 1,
    timer: DRAW_DURATION,
    roundWinnerId: null,
    revealIn: null,
  };
}

// `withStrokes: false` leaves the canvas out. The per-second timer broadcast
// uses it: the client already has every stroke (they arrive one at a time as
// they're drawn), so re-sending the whole canvas 8x per second is waste. Any
// broadcast that has to (re)build a client's view — phase change, resume —
// sends the strokes.
export function serializeSketch(state, forPlayerId, { withStrokes = true } = {}) {
  const result = {
    gameType: "sketch",
    status: state.status,
    drawerId: state.drawerId,
    // A correct guess is announced, never shown: this feed reaches players who
    // haven't guessed yet, and the word is theirs to find.
    guesses: state.guesses
      .slice(-FEED_GUESSES)
      .map((g) => (g.correct ? { playerId: g.playerId, correct: true } : g)),
    round: state.round,
    timer: state.timer,
    scores: Object.fromEntries(state.scores),
    wordLength: state.word.length,
    roundWinnerId: state.roundWinnerId,
    revealIn: state.revealIn,
  };

  if (withStrokes) result.strokes = state.strokes;

  if (forPlayerId === state.drawerId) {
    result.word = state.word;
  }

  if (state.status === "reveal") {
    result.word = state.word;
  }

  return result;
}
