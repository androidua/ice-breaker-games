// A client that floods pings and never reads used to make ws queue pongs without
// limit (GHSA-37g9-w4hg-h9qr, fixed in ws 8.23.0): one socket, no room needed,
// took the server from 64 MB to 6 GB in seconds and killed it. Pings never reach
// our message rate limit, so only the library can stop this.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createClient, startServer, sleep } from "../helpers/ws-client.js";

const PORT = 9918;

test("a ping flood from a client that stops reading does not grow memory", async () => {
  const server = await startServer(PORT);
  try {
    const health = async () => (await fetch(`http://localhost:${PORT}/health`)).json();
    const before = (await health()).rssMB;

    const attacker = await createClient(`ws://localhost:${PORT}`, "attacker");
    attacker.ws.on("error", () => {}); // the server is expected to drop it
    attacker.ws.pause();
    const payload = Buffer.alloc(125);
    let flooding = true;
    let pings = 0;
    const ping = () => {
      if (!flooding) return;
      attacker.ws.ping(payload, (err) => {
        if (err) return;
        pings++;
        ping();
      });
    };
    for (let i = 0; i < 20; i++) ping();
    await sleep(1500);
    flooding = false;

    const after = (await health()).rssMB;
    assert.ok(pings > 50, `the flood must really run (sent ${pings})`);
    assert.ok(after - before < 200, `RSS grew from ${before} to ${after} MB`);

    // Positive control: the server still serves a normal player.
    const player = await createClient(`ws://localhost:${PORT}`, "player");
    player.send({ type: "host", name: "Player" });
    assert.equal((await player.waitFor("room")).room.players.length, 1);
    player.close();
    attacker.ws.terminate();
  } finally {
    await server.stop();
  }
});
