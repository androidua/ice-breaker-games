// The host can remove a player, and the room moves to a new code so they can't
// come straight back with the old one.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createClient, startServer, setupGameRoom, sleep } from "../helpers/ws-client.js";

const PORT = 9920;
const WS = `ws://localhost:${PORT}`;
let server;

before(async () => { server = await startServer(PORT, { RESUME_GRACE_MS: "3000", DEBUG_INTERNALS: "1" }); });
after(async () => { await server.stop(); });

const internals = async () => (await fetch(`http://localhost:${PORT}/__internals`)).json();

async function connect(name) {
  const c = await createClient(WS, name);
  const welcome = await c.waitFor("welcome");
  c.id = welcome.id;
  c.token = welcome.resumeToken;
  c.closed = new Promise((res) => c.ws.on("close", (code) => res(code)));
  return c;
}
async function lobby(...names) {
  const cs = [];
  for (const n of names) cs.push(await connect(n));
  cs[0].send({ type: "host", name: names[0] });
  const { code } = (await cs[0].waitFor("room")).room;
  for (const c of cs.slice(1)) {
    c.send({ type: "join", code, name: c.name });
    await c.waitForMatch("room", (m) => m.room.players.some((p) => p.id === c.id));
  }
  await cs[0].waitForMatch("room", (m) => m.room.players.length === cs.length);
  cs.forEach((c) => { c.messages.length = 0; });
  return { cs, code };
}
const closeAll = async (cs) => {
  cs.forEach((c) => c.ws.terminate());
  for (let i = 0; i < 250 && (await internals()).rooms > 0; i++) await sleep(20);
  const left = await internals();
  assert.deepEqual([left.rooms, left.sessions, left.graceTimers], [0, 0, 0], "nothing may leak");
};

test("the host removes a player: closed with 4003, old code and token dead, new code works", async () => {
  const { cs: [host, bad, friend], code } = await lobby("Host", "Bad", "Friend");
  host.send({ type: "kick", id: bad.id });
  assert.equal(await bad.closed, 4003);
  const { room } = await friend.waitFor("room");
  assert.deepEqual(room.players.map((p) => p.name), ["Host", "Friend"]);
  assert.notEqual(room.code, code);

  const back = await connect("Bad");
  back.send({ type: "resume", token: bad.token });
  await back.waitFor("resume_failed");
  back.send({ type: "join", code, name: "Bad" });
  assert.equal((await back.waitFor("error")).message, "Room not found.");

  const late = await connect("Late");
  late.send({ type: "join", code: room.code, name: "Late" });
  assert.equal((await late.waitFor("room")).room.players.length, 3);

  // A remaining player's seat must follow the room to its new code.
  friend.ws.terminate();
  await friend.closed;
  const friend2 = await connect("Friend");
  friend2.send({ type: "resume", token: friend.token });
  assert.equal((await friend2.waitForMatch("welcome", (m) => m.resumed)).id, friend.id);
  await closeAll([host, back, late, friend2]);
});

test("only the host can remove, and not themselves or a stranger to the room", async () => {
  const { cs, code } = await lobby("Host", "A", "B");
  const [host, a, b] = cs;
  a.send({ type: "kick", id: b.id });
  a.send({ type: "kick", id: host.id });
  host.send({ type: "kick", id: host.id });
  for (const id of ["p99999", null, undefined, {}, 5]) host.send({ type: "kick", id });
  await sleep(150);
  // Look at everyone: a removed player gets no room update themselves, so
  // watching only the target would pass with the host check deleted.
  for (const c of cs) {
    assert.equal(c.messages.filter((m) => m.type === "room").length, 0, `${c.name} saw a change`);
    assert.equal(c.ws.readyState, c.ws.OPEN, `${c.name} was disconnected`);
  }
  host.send({ type: "kick", id: b.id }); // positive control
  const { room } = await a.waitFor("room");
  assert.equal(room.players.length, 2);
  assert.notEqual(room.code, code);
  await closeAll(cs);
});

test("a stand-in host can't remove anyone while the real host is reconnecting", async () => {
  const { cs: [host, standIn, other] } = await lobby("Host", "StandIn", "Other");
  host.ws.terminate();
  await standIn.waitForMatch("room", (m) => m.room.hostId === standIn.id);
  standIn.send({ type: "kick", id: other.id });
  standIn.send({ type: "kick", id: host.id });
  assert.match((await standIn.waitFor("error")).message, /Only the original host/);
  const host2 = await connect("Host");
  host2.send({ type: "resume", token: host.token });
  const { room } = await host2.waitFor("room");
  assert.equal(room.players.length, 3);
  assert.equal(room.hostId, host.id);
  await closeAll([host2, standIn, other]);
});

test("removing a player mid-game keeps the game running for the rest", async () => {
  const cs = [await connect("Host"), await connect("A"), await connect("B")];
  await setupGameRoom(cs, "hottake");
  const [host, a, b] = cs;
  host.send({ type: "kick", id: b.id });
  assert.equal(await b.closed, 4003);
  a.messages.length = 0;
  host.send({ type: "gameAction", action: { kind: "hotTakeVote", vote: "agree" } });
  a.send({ type: "gameAction", action: { kind: "hotTakeVote", vote: "agree" } });
  await a.waitForMatch("state", (m) => m.state.status === "reveal");
  await closeAll(cs);
});

test("a second player with the host's name gets a number", async () => {
  const { cs } = await lobby("Host", "A");
  const copy = await connect("copy");
  cs[0].send({ type: "kick", id: cs[1].id });
  const { room } = await cs[0].waitForMatch("room", (m) => m.room.players.length === 1);
  copy.send({ type: "join", code: room.code, name: "‮host​" });
  const joined = await copy.waitFor("room");
  assert.deepEqual(joined.room.players.map((p) => p.name), ["Host", "host 2"]);
  await closeAll([...cs, copy]);
});
