import { useCallback, useEffect, useRef, useState } from "react";
import GameInstructions from "../components/GameInstructions";

const RULES = [
  "Drawer sketches a secret word",
  "First player to guess correctly wins the round",
  "One point per round win",
];

const CANVAS_SIZE = 400;
const LINE_WIDTH = 3;
// Long strokes are sent in pieces while drawing. One whole-stroke message could
// pass the server's 16 KB frame limit (~900 points, a few seconds on a 120 Hz
// screen) and get the drawer disconnected; pieces also let guessers see the
// drawing grow instead of waiting for the finger to lift.
const STROKE_CHUNK_POINTS = 120;
const COLORS = ["#2a2a2a", "#3d5a80", "#c04b3a", "#e8b800", "#3a8c4b"];

export default function SketchGame({ game, room, me, send }) {
  const canvasRef = useRef(null);
  const drawingRef = useRef(false);
  const pointsRef = useRef([]);
  const lastStrokeCountRef = useRef(0);
  const [penColor, setPenColor] = useState(COLORS[0]);
  const [guessInput, setGuessInput] = useState("");

  const isDrawer = me.id === game?.drawerId;
  const isHost = room?.hostId === me.id;
  const drawerName = room?.players.find((p) => p.id === game?.drawerId)?.name || "Someone";
  const roundWinnerName = game?.roundWinnerId
    ? room?.players.find((p) => p.id === game.roundWinnerId)?.name
    : null;

  const replayStrokes = useCallback((strokes) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
    ctx.lineWidth = LINE_WIDTH;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    strokes.forEach((stroke) => {
      if (stroke.points.length < 2) return;
      ctx.strokeStyle = stroke.color || "#2a2a2a";
      ctx.beginPath();
      ctx.moveTo(stroke.points[0].x, stroke.points[0].y);
      for (let i = 1; i < stroke.points.length; i++) {
        ctx.lineTo(stroke.points[i].x, stroke.points[i].y);
      }
      ctx.stroke();
    });
  }, []);

  // The unsent tail of the stroke the drawer is making right now.
  const drawPendingStroke = useCallback(() => {
    const pts = pointsRef.current;
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx || !drawingRef.current || pts.length < 2) return;
    ctx.strokeStyle = penColor;
    ctx.lineWidth = LINE_WIDTH;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.stroke();
  }, [penColor]);

  useEffect(() => {
    if (!game?.strokes) return;
    if (game.strokes.length !== lastStrokeCountRef.current) {
      replayStrokes(game.strokes);
      // A replay wipes the canvas; put back what the drawer has drawn since
      // the last piece was sent so the line under their finger doesn't blink.
      drawPendingStroke();
      lastStrokeCountRef.current = game.strokes.length;
    }
  }, [game?.strokes, replayStrokes, drawPendingStroke]);

  const sendStrokePiece = (points) => {
    send({
      type: "gameAction",
      action: { kind: "draw", points, color: penColor },
    });
  };

  const getCanvasPoint = (e) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const scaleX = CANVAS_SIZE / rect.width;
    const scaleY = CANVAS_SIZE / rect.height;
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    const clientY = e.touches ? e.touches[0].clientY : e.clientY;
    return {
      x: Math.round((clientX - rect.left) * scaleX),
      y: Math.round((clientY - rect.top) * scaleY),
    };
  };

  const handlePointerDown = (e) => {
    if (!isDrawer || game?.status !== "drawing") return;
    e.preventDefault();
    drawingRef.current = true;
    const point = getCanvasPoint(e);
    if (point) pointsRef.current = [point];
  };

  const handlePointerMove = (e) => {
    if (!drawingRef.current) return;
    e.preventDefault();
    const point = getCanvasPoint(e);
    if (!point) return;
    pointsRef.current.push(point);

    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    const pts = pointsRef.current;
    if (pts.length < 2) return;
    ctx.strokeStyle = penColor;
    ctx.lineWidth = LINE_WIDTH;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(pts[pts.length - 2].x, pts[pts.length - 2].y);
    ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
    ctx.stroke();

    if (pts.length >= STROKE_CHUNK_POINTS) {
      sendStrokePiece(pts);
      // The next piece starts where this one ended so the line stays joined.
      pointsRef.current = [pts[pts.length - 1]];
    }
  };

  const handlePointerUp = () => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    if (pointsRef.current.length > 1) {
      sendStrokePiece(pointsRef.current);
    }
    pointsRef.current = [];
  };

  const handleClear = () => {
    send({ type: "gameAction", action: { kind: "clear" } });
    const ctx = canvasRef.current?.getContext("2d");
    if (ctx) ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
  };

  const handleGuess = () => {
    if (guessInput.trim().length === 0) return;
    send({ type: "gameAction", action: { kind: "guess", text: guessInput } });
    setGuessInput("");
  };

  const playerName = (id) => room?.players.find((p) => p.id === id)?.name || "?";
  const canSkip = isHost && game?.status === "drawing";

  if (!game) return null;

  return (
    <main className="game-stage">
      <div className="game-header">
        <span>{`Round ${game.round}`}</span>
        <div className="game-header-right">
          <GameInstructions title="Sketch & Guess" rules={RULES} />
          {game.timer != null && (
            <span translate="no" className={`voting-timer${game.timer <= 15 ? " timer-urgent" : ""}`}>{game.timer}s</span>
          )}
        </div>
      </div>

      {/* Status line — above the grid, full width */}
      {/* The word stays in English: guesses are checked against it. */}
      {isDrawer && game.status === "drawing" && (
        <div className="status">Draw: <strong translate="no">{game.word}</strong></div>
      )}
      {!isDrawer && game.status === "drawing" && (
        <div className="status">{`${drawerName} is drawing (${game.wordLength} letters)`}</div>
      )}
      {game.status === "reveal" && (
        <div className="status">
          The word was: <strong translate="no">{game.word}</strong>
          {roundWinnerName && <span className="round-winner">{` — Round winner: ${roundWinnerName}`}</span>}
        </div>
      )}

      {/* Countdown after first correct guess */}
      {game.status === "drawing" && game.revealIn != null && (
        <div className="status">
          Next round in <strong>{`${game.revealIn}s`}</strong>
        </div>
      )}

      {/* Grid — only canvas + sidebar so both are exactly the same height */}
      <div className="sketch-layout">
        <canvas
          ref={canvasRef}
          width={CANVAS_SIZE}
          height={CANVAS_SIZE}
          className="sketch-canvas"
          onMouseDown={handlePointerDown}
          onMouseMove={handlePointerMove}
          onMouseUp={handlePointerUp}
          onMouseLeave={handlePointerUp}
          onTouchStart={handlePointerDown}
          onTouchMove={handlePointerMove}
          onTouchEnd={handlePointerUp}
        />

        <div className="panel sketch-sidebar">
          {!isDrawer && game.status === "drawing" && (
            <div className="guess-row">
              <input
                value={guessInput}
                onChange={(e) => setGuessInput(e.target.value)}
                placeholder="Type your guess..."
                maxLength={200}
                disabled={game.roundWinnerId != null}
                onKeyDown={(e) => e.key === "Enter" && handleGuess()}
              />
              <button type="button" onClick={handleGuess} disabled={game.roundWinnerId != null}>Guess</button>
            </div>
          )}
          {/* Names and attempts at the English word: translating them would
              show players guesses nobody typed. */}
          <div className="guess-feed" translate="no">
            {game.guesses.map((g, i) => (
              <div key={i} className={`guess-item ${g.correct ? "guess-correct" : ""}`}>
                {g.correct ? (
                  <><strong>{playerName(g.playerId)}</strong> guessed it! ✓</>
                ) : (
                  <><strong>{playerName(g.playerId)}:</strong> {g.text}</>
                )}
              </div>
            ))}
          </div>
          <Scoreboard game={game} room={room} />
        </div>
      </div>

      {/* Drawing tools — below the grid, aligned under the canvas */}
      {isDrawer && game.status === "drawing" && (
        <div className="actions sketch-tools">
          {COLORS.map((c) => (
            <button
              key={c}
              type="button"
              className={`color-btn ${penColor === c ? "color-active" : ""}`}
              style={{ background: c }}
              onClick={() => setPenColor(c)}
            />
          ))}
          <button type="button" onClick={handleClear}>Clear</button>
        </div>
      )}

      {canSkip && (
        <div className="actions">
          <button type="button" className="skip-btn" onClick={() => send({ type: "skipPhase" })}>
            Skip
          </button>
        </div>
      )}

    </main>
  );
}

function Scoreboard({ game, room }) {
  if (!game?.scores || !room) return null;
  const sorted = room.players
    .map((p) => ({
      ...p,
      score: game.scores[p.id] || 0,
      roundWins: room.roundWins?.[p.id] || 0,
    }))
    .sort((a, b) => b.roundWins - a.roundWins || b.score - a.score);

  return (
    <div className="players">
      {sorted.map((p) => (
        <div key={p.id} className="player">
          <span className="swatch" style={{ background: p.color }} />
          <span translate="no">{p.name}</span>
          <span>{`${p.score} pts`}</span>
          <span>{`${p.roundWins} ${p.roundWins === 1 ? "round" : "rounds"} won`}</span>
        </div>
      ))}
    </div>
  );
}
