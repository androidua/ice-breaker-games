// QA fleet 2026-09-20 · open finding #4: the Bomber round-end timer froze.
//
// startBomberLoop stopped its loop the moment the round entered round_end, so
// the 4 s "next round" countdown the client renders was broadcast once and
// never ticked: it read as a hang, although the advance still fired on time.
// The engine's tickBomberTimer already counts down during round_end; the server
// just never called it. This drives a real round to its end through a
// disconnect (the same trick as bomber-disconnect.test.js) and watches the
// broadcasts.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer, createClient, setupGameRoom } from "../helpers/ws-client.js";

const PORT = 9918;
const WS = `ws://localhost:${PORT}`;
let server;

before(async () => { server = await startServer(PORT); });
after(async () => { await server.stop(); });

async function connect(name) {
  const c = await createClient(WS, name);
  c.id = (await c.waitFor("welcome")).id;
  return c;
}

test("the round-end countdown ticks down, and the next round still starts exactly once", async () => {
  const host = await connect("host");
  const p2 = await connect("p2");
  await setupGameRoom([host, p2], "bomber");

  p2.close(); // the leaver is benched, so the host wins last-man-standing

  const ended = await host.waitForMatch("state", (m) => m.state.status === "round_end", 4000);
  const start = ended.state.timer;
  assert.ok(start >= 3, `positive control: round_end starts a multi-second countdown (got ${start})`);

  // RED: nothing more is broadcast, so this times out. GREEN: the timer ticks down.
  const later = await host.waitForMatch(
    "state",
    (m) => m.state.status === "round_end" && m.state.timer < start,
    3000,
  );
  assert.ok(later.state.timer < start, "the displayed timer must count down");

  // The new display ticker must not cancel the pending auto-advance: round 2 still starts.
  const next = await host.waitForMatch("state", (m) => m.state.status === "playing" && m.state.round === 2, 5000);
  assert.equal(next.state.round, 2);

  host.close();
});
