// Limits on what one address, or one junk-sending client, can do to everyone
// else (December 2026 audit). Each was reproduced first: 500 sockets from one
// laptop took every room, room codes could be guessed without limit, and one
// oversized message was logged as an uncaught exception and sent to Sentry.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import WebSocket from "ws";
import { createClient, startServer, setupGameRoom, sleep } from "../helpers/ws-client.js";

const PORT = 9919;
const SECRET = "test-secret";
const WS = `ws://localhost:${PORT}`;
let server;

before(async () => {
  server = await startServer(PORT, { TRUSTED_PROXY_SECRET: SECRET, MAX_SOCKETS_PER_IP: "8", WRONG_CODE_MAX: "5" });
});
after(async () => { await server.stop(); });

const health = async () => (await fetch(`http://localhost:${PORT}/health`)).json();

// A socket as it arrives through Cloudflare, from the given visitor address.
function from(ip) {
  return new Promise((resolve) => {
    const ws = new WebSocket(WS, { headers: { "x-origin-secret": SECRET, "cf-connecting-ip": ip } });
    const c = { ws, messages: [], closed: null, send: (o) => ws.send(typeof o === "string" ? o : JSON.stringify(o)) };
    ws.on("message", (d) => c.messages.push(JSON.parse(d)));
    ws.on("close", (code) => { c.closed = code; });
    ws.on("open", () => resolve(c));
    ws.on("unexpected-response", (req, res) => { req.destroy(); resolve({ rejected: res.statusCode }); });
    ws.on("error", () => {});
  });
}
async function until(fn, what) {
  for (let i = 0; i < 100; i++) {
    const v = await fn();
    if (v) return v;
    await sleep(20);
  }
  assert.fail(`timed out: ${what}`);
}
const reply = (c, type) => until(() => {
  const i = c.messages.findIndex((m) => m.type === type);
  return i === -1 ? null : c.messages.splice(i, 1)[0];
}, type);

test("one address gets MAX_SOCKETS_PER_IP sockets; others are unaffected; closing frees a slot", async () => {
  const mine = [];
  for (let i = 0; i < 8; i++) mine.push(await from("198.51.100.1"));
  assert.ok(mine.every((c) => !c.rejected));
  assert.equal((await from("198.51.100.1")).rejected, 429);

  const other = await from("198.51.100.2");
  assert.equal(other.rejected, undefined, "a different address must still get in");

  mine[0].ws.close();
  await until(async () => (await health()).sockets === 8, "slot freed");
  const again = await from("198.51.100.1");
  assert.equal(again.rejected, undefined);
  [...mine, other, again].forEach((c) => c.ws.terminate());
  await until(async () => (await health()).sockets === 0, "all closed");
});

test("/health counts sockets that skipped Cloudflare, and only those", async () => {
  const viaEdge = await from("198.51.100.3");
  assert.equal((await health()).socketsUnproxied, 0);
  const direct = await createClient(WS);
  assert.equal((await health()).socketsUnproxied, 1);
  viaEdge.ws.terminate();
  direct.ws.terminate();
  await until(async () => (await health()).sockets === 0, "all closed");
});

test("wrong room codes are limited per address, even on a new socket; other players still join", async () => {
  const host = await from("198.51.100.10");
  host.send({ type: "host", name: "Host" });
  const { code } = (await reply(host, "room")).room;

  const guesser = await from("198.51.100.11");
  for (let i = 0; i < 5; i++) {
    guesser.send({ type: "join", code: "0000", name: "g" });
    assert.equal((await reply(guesser, "error")).message, "Room not found.");
  }
  const fresh = await from("198.51.100.11");
  fresh.send({ type: "join", code, name: "g" }); // the right code, too late
  assert.match((await reply(fresh, "error")).message, /Too many wrong room codes/);

  const friend = await from("198.51.100.12");
  friend.send({ type: "join", code, name: "Friend" });
  assert.equal((await reply(friend, "room")).room.players.length, 2);
  [host, guesser, fresh, friend].forEach((c) => c.ws.terminate());
  await until(async () => (await health()).rooms === 0, "room closed");
});

test("an oversized or malformed frame closes that socket and is not an uncaught exception", async () => {
  const big = await from("198.51.100.20");
  big.send("x".repeat(17 * 1024));
  await until(() => big.closed === 1009, "closed 1009");
  const junk = await from("198.51.100.20");
  junk.ws._socket.write(Buffer.from([0xff, 0xff, 0, 0]));
  await until(() => junk.closed === 1002, "closed 1002");
  await until(() => (server.stdout().match(/"socket_error"/g) || []).length === 2, "both logged as socket_error");
  assert.doesNotMatch(server.stdout(), /uncaught_exception/);
});

test("refused game actions are not broadcast; accepted ones are", async () => {
  const clients = [];
  for (let i = 0; i < 2; i++) {
    const c = await createClient(WS, `p${i}`);
    c.id = (await c.waitFor("welcome")).id;
    clients.push(c);
  }
  await setupGameRoom(clients, "hottake");
  const [a, b] = clients;
  await b.waitFor("state");
  const states = async (send) => {
    b.messages.length = 0;
    send();
    await sleep(60);
    return b.messages.filter((m) => m.type === "state").length;
  };
  // The 1s tick also broadcasts, so compare against a burst far above it.
  const junk = await states(() => { for (let i = 0; i < 40; i++) a.send({ type: "gameAction", action: { kind: "nothing" } }); });
  assert.ok(junk <= 1, `40 refused actions caused ${junk} broadcasts`);
  const real = await states(() => a.send({ type: "gameAction", action: { kind: "hotTakeVote", vote: "agree" } }));
  assert.ok(real >= 1, "an accepted vote must be broadcast");
  clients.forEach((c) => c.close());
});
