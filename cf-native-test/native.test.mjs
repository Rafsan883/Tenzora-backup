import { test } from 'node:test';
import assert from 'node:assert';
import { WatchRooms } from '../cf-watch-worker/src/index.js';
import { CommentRooms } from '../cf-comment-worker/src/index.js';

class MockWS {
  constructor() { this.sent = []; this.att = null; }
  send(s) { this.sent.push(JSON.parse(s)); }
  serializeAttachment(a) { this.att = a; }
  deserializeAttachment() { return this.att; }
  events(name) { return this.sent.filter((m) => m.event === name); }
}
class MockState {
  constructor() { this.sockets = []; this.store = new Map(); this.alarmAt = null;
    this.storage = {
      get: async (k) => this.store.get(k),
      put: async (k, v) => this.store.set(k, v),
      delete: async (k) => this.store.delete(k),
      list: async ({ prefix }) => new Map([...this.store].filter(([k]) => k.startsWith(prefix))),
      setAlarm: async (t) => { this.alarmAt = t; },
      getAlarm: async () => this.alarmAt,
    }; }
  acceptWebSocket(ws) { this.sockets.push(ws); }
  getWebSockets() { return this.sockets; }
}
const msg = (event, data, ackId) => JSON.stringify({ event, data, ackId });
async function loggedInWatch() {
  const st = new MockState();
  const w = new WatchRooms(st, {});
  const host = new MockWS(), guest = new MockWS();
  st.sockets.push(host, guest);
  for (const [ws, id, name] of [[host, 'u1', 'Host'], [guest, 'u2', 'Guest']]) {
    ws.att = { user: { id, displayName: name, avatar: null } };
  }
  await w.webSocketMessage(host, msg('create_wt_room', { animeId: '21', animeTitle: 'One Piece', episode: 5 }, 'a1'));
  const ack = host.events('__ack')[0];
  return { st, w, host, guest, roomId: ack.data.roomId, ack: ack.data };
}

test('watch: create room ack + state', async () => {
  const { ack } = await loggedInWatch();
  assert.equal(ack.success, true); assert.equal(ack.isHost, true);
  assert.equal(ack.state.episode, 5); assert.match(ack.roomId, /^[0-9A-F]{6}$/);
});
test('watch: guest create rejected', async () => {
  const st = new MockState(); const w = new WatchRooms(st, {});
  const ws = new MockWS(); ws.att = { user: null }; st.sockets.push(ws);
  await w.webSocketMessage(ws, msg('create_wt_room', { animeId: '1', animeTitle: 'X' }, 'a1'));
  assert.match(ws.events('__ack')[0].data.error, /logged in/);
});
test('watch: join broadcasts update+history, ack shapes', async () => {
  const { w, host, guest, roomId } = await loggedInWatch();
  await w.webSocketMessage(guest, msg('join_wt_room', roomId, 'a2'));
  const ack = guest.events('__ack').at(-1).data;
  assert.equal(ack.success, true); assert.equal(ack.isHost, false);
  assert.equal(ack.members.length, 2);
  assert.ok(host.events('wt_room_update').length >= 1);
  assert.ok(guest.events('wt_chat_history').length === 1);
  assert.ok(host.events('wt_new_message').some((m) => /joined/.test(m.data.text)));
});
test('watch: host sync broadcasts to others only; guest sync ignored', async () => {
  const { w, host, guest, roomId } = await loggedInWatch();
  await w.webSocketMessage(guest, msg('join_wt_room', roomId, 'a2'));
  await w.webSocketMessage(host, msg('wt_sync_state', { time: 42, playing: true }));
  assert.equal(guest.events('wt_sync_state').at(-1).data.time, 42);
  assert.equal(host.events('wt_sync_state').length, 0);
  await w.webSocketMessage(guest, msg('wt_sync_state', { time: 99, playing: false }));
  assert.equal(host.events('wt_sync_state').length, 0);
});
test('watch: chat + typing + episode change', async () => {
  const { w, host, guest, roomId } = await loggedInWatch();
  await w.webSocketMessage(guest, msg('join_wt_room', roomId, 'a2'));
  await w.webSocketMessage(guest, msg('wt_chat_message', 'hello'));
  assert.ok(host.events('wt_new_message').some((m) => m.data.text === 'hello'));
  await w.webSocketMessage(guest, msg('wt_typing'));
  assert.equal(host.events('wt_user_typing').at(-1).data.displayName, 'Guest');
  await w.webSocketMessage(host, msg('wt_change_episode', 6));
  assert.equal(guest.events('wt_change_episode').at(-1).data, 6);
});
test('watch: hibernate/restore — new instance, same storage+attachments', async () => {
  const { st, w, host, guest, roomId } = await loggedInWatch();
  await w.webSocketMessage(guest, msg('join_wt_room', roomId, 'a2'));
  const w2 = new WatchRooms(st, {}); // simulated wake after hibernation
  await w2.webSocketMessage(host, msg('get_room_state', undefined, 'a9'));
  assert.equal(host.events('__ack').at(-1).data.state.episode, 5);
  await w2.webSocketMessage(guest, msg('wt_chat_message', 'after wake'));
  assert.ok(host.events('wt_new_message').some((m) => m.data.text === 'after wake'));
});
test('watch: leave + alarm deletes empty room after grace', async () => {
  const { st, w, host, roomId } = await loggedInWatch();
  await w.webSocketClose(host);
  const room = st.store.get(`room:${roomId}`);
  assert.ok(room.deleteAt > Date.now());
  room.deleteAt = Date.now() - 1;
  await w.alarm();
  assert.equal(st.store.has(`room:${roomId}`), false);
});
test('watch: end room host-only', async () => {
  const { w, host, guest, roomId } = await loggedInWatch();
  await w.webSocketMessage(guest, msg('join_wt_room', roomId, 'a2'));
  await w.webSocketMessage(guest, msg('end_wt_room'));
  assert.equal(host.events('wt_room_ended').length, 0);
  await w.webSocketMessage(host, msg('end_wt_room'));
  assert.equal(guest.events('wt_room_ended').length, 1);
});

// --- comment ---
function commentSetup(backendBody) {
  const st = new MockState();
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push({ url, init });
    return { status: 200, json: async () => backendBody };
  };
  const c = new CommentRooms(st, { BACKEND_API_URL: 'https://backend.example', INTERNAL_SERVICE_SECRET: 'x' }, fetchFn);
  const a = new MockWS(), b = new MockWS(), other = new MockWS();
  st.sockets.push(a, b, other);
  for (const ws of [a, b, other]) ws.att = { rooms: [], token: null, windowStart: Date.now(), count: 0 };
  return { st, c, a, b, other, calls };
}
test('comment: join room + post broadcasts room+global, ack passthrough', async () => {
  const { c, a, b, other, calls } = commentSetup({
    ack: { success: true, comment: { _id: 'c1' } },
    broadcasts: [
      { room: '21:5', event: 'new_comment', data: { _id: 'c1' } },
      { room: null, event: 'global_new_comment', data: { _id: 'c1' } },
    ],
  });
  await c.webSocketMessage(a, msg('identify-user', { token: 'tok' }));
  await c.webSocketMessage(a, msg('join_episode', { animeId: '21', episodeNumber: '5' }));
  await c.webSocketMessage(b, msg('join_episode', { animeId: '21', episodeNumber: '5' }));
  await c.webSocketMessage(other, msg('join_episode', { animeId: '99', episodeNumber: '1' }));
  await c.webSocketMessage(a, msg('post_comment', { animeId: '21', episodeNumber: '5', content: 'hi' }, 'a1'));
  assert.equal(b.events('new_comment').length, 1);
  assert.equal(other.events('new_comment').length, 0);
  assert.equal(other.events('global_new_comment').length, 1);
  assert.equal(a.events('__ack')[0].data.comment._id, 'c1');
  const sent = JSON.parse(calls[0].init.body);
  assert.equal(sent.token, 'tok'); assert.equal(sent.event, 'post_comment');
});
test('comment: backend error ack, no broadcast', async () => {
  const { c, a, b } = commentSetup({ error: 'Auth Error: No token' });
  await c.webSocketMessage(b, msg('join_episode', { animeId: '21', episodeNumber: '5' }));
  await c.webSocketMessage(a, msg('post_comment', { animeId: '21', episodeNumber: '5', content: 'hi' }, 'a1'));
  assert.match(a.events('__ack')[0].data.error, /Auth Error/);
  assert.equal(b.events('new_comment').length, 0);
});
test('comment: invalid payload + unknown event rejected locally', async () => {
  const { c, a, calls } = commentSetup({});
  await c.webSocketMessage(a, msg('post_comment', 'nope', 'a1'));
  await c.webSocketMessage(a, msg('evil_event', {}, 'a2'));
  assert.equal(a.events('__ack').length, 2);
  assert.equal(calls.length, 0);
});
test('comment: rate limit 100/60s in attachment', async () => {
  const { c, a } = commentSetup({ ack: { success: true }, broadcasts: [] });
  a.att.count = 100;
  await c.webSocketMessage(a, msg('join_episode', { animeId: '1', episodeNumber: '1' }, 'a1'));
  assert.match(a.events('__ack')[0].data.error, /Too many/);
});
test('comment: leave room stops broadcasts; hibernate restore keeps rooms', async () => {
  const { st, c, a, b } = commentSetup({
    ack: { success: true },
    broadcasts: [{ room: '21:5', event: 'update_comment', data: { _id: 'c1' } }],
  });
  await c.webSocketMessage(b, msg('join_episode', { animeId: '21', episodeNumber: '5' }));
  const c2 = new CommentRooms(st, c.env, c.fetchFn); // wake
  await c2.webSocketMessage(a, msg('vote_comment', { commentId: 'c1' }, 'a1'));
  assert.equal(b.events('update_comment').length, 1);
  await c2.webSocketMessage(b, msg('leave_episode', { animeId: '21', episodeNumber: '5' }));
  await c2.webSocketMessage(a, msg('vote_comment', { commentId: 'c1' }, 'a2'));
  assert.equal(b.events('update_comment').length, 1);
});

// --- nativeSocket adapter (socket.io surface used by Watch.jsx) ---
import { createNativeSocket } from '../src/services/nativeSocket.js';
class MockClientWS {
  static OPEN = 1;
  constructor(url) { this.url = url; this.readyState = 0; this.sent = []; MockClientWS.last = this; }
  send(s) { this.sent.push(JSON.parse(s)); }
  close() { this.readyState = 3; this.onclose?.(); }
  open() { this.readyState = 1; this.onopen?.(); }
  receive(obj) { this.onmessage?.({ data: JSON.stringify(obj) }); }
}
globalThis.WebSocket = MockClientWS;

test('adapter: identify ack gates connect + queued emits, order preserved', async () => {
  const s = createNativeSocket('wss://x/ws', { auth: { token: 'tok' } });
  const ws = MockClientWS.last;
  let connected = false;
  s.on('connect', () => { connected = true; });
  s.emit('join_wt_room', 'ABC123', () => {});
  ws.open();
  assert.equal(ws.sent[0].event, 'identify-user');
  assert.equal(ws.sent.length, 1); // join still queued behind identify
  assert.equal(connected, false);
  ws.receive({ event: '__ack', data: { ok: true }, ackId: ws.sent[0].ackId });
  assert.equal(connected, true);
  assert.equal(ws.sent[1].event, 'join_wt_room');
  s.disconnect();
});

test('adapter: timeout().emit cb(err,res) ack + timeout shapes; emit(event,cb)', async () => {
  const s = createNativeSocket('wss://x/ws', {});
  const ws = MockClientWS.last;
  ws.open();
  const acked = new Promise((r) => s.timeout(5000).emit('create_wt_room', { animeId: '21' }, (err, res) => r({ err, res })));
  const sent1 = ws.sent.at(-1);
  ws.receive({ event: '__ack', data: { success: true, roomId: 'ABC123' }, ackId: sent1.ackId });
  const a = await acked;
  assert.equal(a.err, null); assert.equal(a.res.roomId, 'ABC123');

  const timedOut = new Promise((r) => s.timeout(20).emit('join_wt_room', 'ZZZ', (err, res) => r({ err, res })));
  const b = await timedOut;
  assert.ok(b.err instanceof Error); assert.equal(b.res, undefined);

  const plain = new Promise((r) => s.emit('get_room_state', (res) => r(res)));
  const sent3 = ws.sent.at(-1);
  assert.equal(sent3.event, 'get_room_state'); assert.ok(sent3.ackId);
  ws.receive({ event: '__ack', data: { state: { episode: 5 } }, ackId: sent3.ackId });
  assert.equal((await plain).state.episode, 5);
  s.disconnect();
});

test('watch: identify acks ok:false without token; room source preserved', async () => {
  const st = new MockState(); const w = new WatchRooms(st, {});
  const ws = new MockWS(); ws.att = { user: null }; st.sockets.push(ws);
  await w.webSocketMessage(ws, msg('identify-user', { token: null }, 'a0'));
  assert.equal(ws.events('__ack')[0].data.ok, false);
  ws.att = { user: { id: 'u1', displayName: 'Host', avatar: null } };
  await w.webSocketMessage(ws, msg('create_wt_room',
    { animeId: '21', animeTitle: 'One Piece', episode: 5, source: { server: 'luffy', lang: 'sub' } }, 'a1'));
  assert.equal(ws.events('__ack').at(-1).data.state.source.server, 'luffy');
});
