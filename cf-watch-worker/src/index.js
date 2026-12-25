// TenZora watch2gether — native WebSocket hibernation port (2026-12-25).
// Same events/shapes as watch2gether-service/server.js (socket.io).
// Rooms live in DO storage (survive hibernation); membership in socket
// attachments. No Mongo, no timers: auth via backend /auth/me (online pattern).
// Host-transfer/delete grace via DO alarm, not setTimeout.
//
// Two wire protocols, one event core:
//  - native JSON {event,data,ackId} on /ws (adapter, future frontend)
//  - engine.io v4 + socket.io v4 subset on /socket.io/ so the CURRENT
//    frontend (socket.io-client, polling->websocket upgrade) works with
//    zero frontend/Pages change. Polling phase is short-lived session
//    storage; after upgrade all packets ride the hibernating WebSocket.
//    Server ping via alarm every 50s (handshake pingInterval 60s).
import { verifyJwt } from '../../cf-online-worker/src/index.js';

const GRACE_MS = 60000;
const HOST_TRANSFER_MS = 30000;
const PING_MS = 50000;
const SESSION_TTL_MS = 60000;
const rid = () => [...crypto.getRandomValues(new Uint8Array(4))]
  .map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 6).toUpperCase();
const sid = () => [...crypto.getRandomValues(new Uint8Array(12))]
  .map((b) => b.toString(16).padStart(2, '0')).join('');
const CORS = { 'Access-Control-Allow-Origin': '*' };

export class WatchRooms {
  constructor(state, env) { this.state = state; this.env = env; }
  send(ws, event, data) {
    try {
      if (ws.deserializeAttachment()?.proto === 'sio') {
        ws.send('42' + JSON.stringify(data === undefined ? [event] : [event, data]));
      } else {
        ws.send(JSON.stringify({ event, data }));
      }
    } catch {}
  }
  sendAck(ws, ackId, data) {
    try {
      if (ws.deserializeAttachment()?.proto === 'sio') {
        ws.send(`43${ackId}` + JSON.stringify([data]));
      } else {
        ws.send(JSON.stringify({ event: '__ack', data, ackId }));
      }
    } catch {}
  }
  peers(roomId, except) {
    return this.state.getWebSockets().filter((ws) => ws !== except
      && ws.deserializeAttachment()?.roomId === roomId);
  }
  emitRoom(roomId, event, data, except) {
    for (const ws of this.peers(roomId, except)) this.send(ws, event, data);
  }
  async getRoom(id) { return id ? this.state.storage.get(`room:${id}`) : undefined; }
  async putRoom(room) { await this.state.storage.put(`room:${room.roomId}`, room); }
  members(roomId) {
    return this.peers(roomId).map((ws) => ws.deserializeAttachment().member).filter(Boolean);
  }
  roomUpdate(room) {
    this.emitRoom(room.roomId, 'wt_room_update',
      { members: this.members(room.roomId), hostId: room.hostUserId });
  }
  sysMsg(room, text) {
    const m = { _id: `sys_${Date.now()}_${Math.random()}`, type: 'system', text, createdAt: new Date().toISOString() };
    room.messages.push(m); if (room.messages.length > 100) room.messages.shift();
    return m;
  }
  async ensureAlarm(at) {
    const cur = await this.state.storage.getAlarm();
    if (!cur || at < cur) await this.state.storage.setAlarm(at);
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/api/rooms') {
      const all = await this.state.storage.list({ prefix: 'room:' });
      const rooms = [...all.values()]
        .filter((r) => this.members(r.roomId).length > 0 || r.status === 'scheduled' || r.status === 'ended')
        .map((r) => ({
          roomId: r.roomId, animeId: r.animeId, animeTitle: r.animeTitle, animeCover: r.animeCover,
          host: this.members(r.roomId)[0] || { displayName: r.hostName || 'Unknown Host', avatar: r.hostAvatar },
          membersCount: this.members(r.roomId).length, episode: r.state.episode,
          createdAt: r.createdAt, status: r.status || 'live', scheduledFor: r.scheduledFor || null,
        })).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      return Response.json(rooms, { headers: CORS });
    }
    if (url.pathname === '/socket.io' || url.pathname === '/socket.io/') {
      return this.engineIo(request, url);
    }
    if (url.pathname !== '/ws') return new Response('Not found', { status: 404 });
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected websocket', { status: 426 });
    const pair = new WebSocketPair(); const [client, server] = Object.values(pair);
    this.state.acceptWebSocket(server);
    server.serializeAttachment({ user: null });
    return new Response(null, { status: 101, webSocket: client });
  }

  // --- engine.io v4 / socket.io v4 subset ---
  async engineIo(request, url) {
    const transport = url.searchParams.get('transport');
    const sessionId = url.searchParams.get('sid');
    const text = (body, status = 200) => new Response(body, {
      status, headers: { ...CORS, 'Content-Type': 'text/plain; charset=UTF-8' },
    });
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: { ...CORS,
        'Access-Control-Allow-Methods': 'GET,POST',
        'Access-Control-Allow-Headers': 'Content-Type' } });
    }
    if (transport === 'websocket') {
      if (request.headers.get('Upgrade') !== 'websocket') return text('Expected websocket', 426);
      let session = null;
      if (sessionId) {
        session = await this.state.storage.get(`sio:${sessionId}`);
        if (!session) return text('Unknown sid', 400);
      }
      const pair = new WebSocketPair(); const [client, server] = Object.values(pair);
      this.state.acceptWebSocket(server);
      server.serializeAttachment({
        proto: 'sio', sid: sessionId || sid(),
        user: session?.user || null,
        pending: session?.pending || [],
        queue: session?.queue || [],
        upgraded: !sessionId, // direct WS: no probe phase
        lastSeen: Date.now(),
      });
      if (!sessionId) {
        // Direct websocket handshake: open packet first, CONNECT next.
        const att = server.deserializeAttachment();
        server.send('0' + JSON.stringify({ sid: att.sid, upgrades: [],
          pingInterval: 60000, pingTimeout: 30000, maxPayload: 1000000 }));
      }
      await this.ensureAlarm(Date.now() + PING_MS);
      return new Response(null, { status: 101, webSocket: client });
    }
    if (transport !== 'polling') return text('Unknown transport', 400);
    if (request.method === 'GET' && !sessionId) {
      const id = sid();
      await this.state.storage.put(`sio:${id}`,
        { created: Date.now(), user: null, queue: [], pending: [], polls: 0 });
      await this.ensureAlarm(Date.now() + SESSION_TTL_MS);
      return text('0' + JSON.stringify({ sid: id, upgrades: ['websocket'],
        pingInterval: 60000, pingTimeout: 30000, maxPayload: 1000000 }));
    }
    const session = sessionId && await this.state.storage.get(`sio:${sessionId}`);
    if (!session) return text('Unknown sid', 400);
    if (request.method === 'GET') {
      session.polls = (session.polls || 0) + 1;
      if (session.queue.length) {
        const body = session.queue.join('\x1e');
        session.queue = [];
        await this.state.storage.put(`sio:${sessionId}`, session);
        return text(body);
      }
      if (session.polls > 300 || Date.now() - session.created > SESSION_TTL_MS) {
        await this.state.storage.delete(`sio:${sessionId}`);
        return text('1'); // close: client reconnects with backoff
      }
      await this.state.storage.put(`sio:${sessionId}`, session);
      return text('6'); // noop; upgrade completes in parallel
    }
    if (request.method === 'POST') {
      const body = await request.text();
      if (session.upgraded) {
        // Late polling packets after upgrade: apply to the live socket.
        const ws = this.state.getWebSockets().find(
          (w) => w.deserializeAttachment()?.sid === sessionId);
        for (const packet of body.split('\x1e')) {
          if (!packet || !ws) continue;
          const att = ws.deserializeAttachment();
          if (packet.startsWith('40')) {
            let auth = {};
            try { auth = JSON.parse(packet.slice(2) || '{}'); } catch {}
            att.user = await this.identify(auth.token, auth.avatar).catch(() => null);
            ws.serializeAttachment(att);
            try { ws.send('40' + JSON.stringify({ sid: sessionId })); } catch {}
          } else if (packet.startsWith('42')) {
            const parsed = parseEventPacket(packet);
            if (parsed) await this.handleEvent(ws, att, parsed.event, parsed.data, parsed.ackId);
          }
        }
        return text('ok');
      }
      for (const packet of body.split('\x1e')) {
        if (!packet) continue;
        if (packet.startsWith('40')) {
          let auth = {};
          try { auth = JSON.parse(packet.slice(2) || '{}'); } catch {}
          session.user = await this.identify(auth.token, auth.avatar).catch(() => null);
          session.queue.push('40' + JSON.stringify({ sid: sessionId }));
        } else if (packet.startsWith('42')) {
          const parsed = parseEventPacket(packet);
          if (parsed) {
            // Process now (polling-only fallback); ack/broadcasts queue
            // into session and flush on poll or WS upgrade.
            const fake = {
              att: { proto: 'sio', sid: sessionId, user: session.user,
                roomId: session.roomId || null, member: session.member || null },
              send: (pkt) => session.queue.push(pkt),
              serializeAttachment(a) { this.att = a;
                session.user = a.user; session.roomId = a.roomId; session.member = a.member; },
              deserializeAttachment() { return this.att; },
            };
            await this.handleEvent(fake, fake.att, parsed.event, parsed.data, parsed.ackId);
          }
        } else if (packet === '41' || packet === '1') {
          await this.state.storage.delete(`sio:${sessionId}`);
          return text('ok');
        }
      }
      await this.state.storage.put(`sio:${sessionId}`, session);
      return text('ok');
    }
    return text('Method not allowed', 405);
  }

  async identify(token, avatar) {
    if (!token || token === 'null' || token === 'undefined') return null;
    await verifyJwt(token, this.env.JWT_SECRET);
    const base = (this.env.BACKEND_API_URL || '').replace(/\/$/, '');
    const res = await fetch(`${base}/auth/me`, {
      headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error('Session expired');
    const body = await res.json(); const a = body?.user || body;
    if (!a || a.isBot) throw new Error('Session expired');
    const user = { id: String(a._id || a.id), username: a.username,
      displayName: a.displayName || a.username, avatar: a.avatar || avatar || null, role: a.role };
    return user;
  }

  async webSocketMessage(ws, message) {
    if (typeof message !== 'string' || message.length > 65536) return;
    const att = ws.deserializeAttachment() || {};
    if (att.proto === 'sio') return this.sioMessage(ws, att, message);
    let msg; try { msg = JSON.parse(message); } catch { return; }
    return this.handleEvent(ws, att, msg.event, msg.data, msg.ackId);
  }

  async sioMessage(ws, att, packet) {
    att.lastSeen = Date.now();
    if (packet === '2probe') { try { ws.send('3probe'); } catch {} return; }
    if (packet === '5') { // upgrade complete: flush queue + replay pending
      // CONNECT POST may have raced the upgrade: re-read session and merge.
      const session = await this.state.storage.get(`sio:${att.sid}`);
      if (session) {
        if (!att.user && session.user) att.user = session.user;
        if (!att.roomId && session.roomId) { att.roomId = session.roomId; att.member = session.member; }
        att.queue = [...(att.queue || []), ...(session.queue || [])];
        att.pending = [...(att.pending || []), ...(session.pending || [])];
        session.upgraded = true; session.queue = []; session.pending = [];
        await this.state.storage.put(`sio:${att.sid}`, session);
      }
      att.upgraded = true;
      const { queue = [], pending = [] } = att;
      att.queue = []; att.pending = [];
      ws.serializeAttachment(att);
      for (const p of queue) { try { ws.send(p); } catch {} }
      for (const p of pending) await this.handleEvent(ws, att, p.event, p.data, p.ackId);
      return;
    }
    if (packet === '3' || packet === '6') { ws.serializeAttachment(att); return; }
    if (packet === '2') { try { ws.send('3'); } catch {} return; }
    if (packet === '1' || packet === '41') {
      await this.leave(ws, att);
      try { ws.close(1000, 'disconnect'); } catch {}
      return;
    }
    if (packet.startsWith('40')) {
      let auth = {};
      try { auth = JSON.parse(packet.slice(2) || '{}'); } catch {}
      att.user = await this.identify(auth.token, auth.avatar).catch(() => null);
      ws.serializeAttachment(att);
      try { ws.send('40' + JSON.stringify({ sid: att.sid })); } catch {}
      return;
    }
    if (packet.startsWith('42')) {
      const parsed = parseEventPacket(packet);
      if (parsed) await this.handleEvent(ws, att, parsed.event, parsed.data, parsed.ackId);
    }
  }

  async handleEvent(ws, att, event, data, ackId) {
    const ack = (d) => { if (ackId !== undefined && ackId !== null && ackId !== '') this.sendAck(ws, ackId, d); };
    // Old server rate limit: 120 events / 60s per socket.
    const now = Date.now();
    if (!att.winStart || now - att.winStart > 60000) { att.winStart = now; att.winCount = 0; }
    if (++att.winCount > 120) { ws.serializeAttachment(att); return ack({ error: 'Too many requests.' }); }
    try {
      if (event === 'identify-user') {
        att.user = await this.identify(data?.token, data?.avatar).catch(() => null);
        ws.serializeAttachment(att);
        return ack({ ok: !!att.user });
      }
      if (event === 'create_wt_room') {
        if (!att.user) return ack({ error: 'Must be logged in to create a room.' });
        if (!data || !/^\d+$/.test(String(data.animeId)) || typeof data.animeTitle !== 'string'
          || data.animeTitle.length > 300) return ack({ error: 'Invalid room details' });
        await this.leave(ws, att);
        let roomId; do { roomId = rid(); } while (await this.getRoom(roomId));
        const room = { roomId, hostUserId: att.user.id, animeId: data.animeId,
          animeTitle: data.animeTitle, animeCover: data.animeCover, createdAt: Date.now(),
          status: data.scheduledFor ? 'scheduled' : 'live', scheduledFor: data.scheduledFor || null,
          hostName: att.user.displayName, hostAvatar: att.user.avatar,
          state: { episode: data.episode || 1, time: 0, playing: false,
            ...(data.source && typeof data.source === 'object' ? { source: data.source } : {}) },
          messages: [] };
        await this.putRoom(room);
        att.roomId = roomId;
        att.member = { id: att.user.id, displayName: att.user.displayName, avatar: att.user.avatar };
        ws.serializeAttachment(att);
        return ack({ success: true, roomId, state: room.state, isHost: true });
      }
      if (event === 'join_wt_room') {
        if (!att.user) return ack({ error: 'Must be logged in to join a room.' });
        const room = await this.getRoom(data);
        if (!room) return ack({ error: 'Room not found or expired.' });
        if (room.status === 'ended') return ack({ error: 'This room has ended.' });
        if (att.roomId && att.roomId !== data) await this.leave(ws, att);
        if (room.status === 'scheduled' && new Date(room.scheduledFor) <= new Date()) room.status = 'live';
        delete room.deleteAt;
        if (room.hostUserId === att.user.id) delete room.hostTransferAt;
        att.roomId = data;
        att.member = { id: att.user.id, displayName: att.user.displayName, avatar: att.user.avatar };
        ws.serializeAttachment(att);
        const m = this.sysMsg(room, `${att.user.displayName} joined the room`);
        await this.putRoom(room);
        this.roomUpdate(room);
        this.emitRoom(data, 'wt_new_message', m, ws);
        this.send(ws, 'wt_chat_history', room.messages);
        return ack({ success: true, animeId: room.animeId, state: room.state,
          isHost: room.hostUserId === att.user.id, members: this.members(data), hostId: room.hostUserId });
      }
      const room = await this.getRoom(att.roomId);
      if (event === 'get_room_state') {
        if (!room) return ack({ error: 'Not in a room' });
        const s = { ...room.state };
        if (s.playing && s.lastUpdate) s.time += (Date.now() - s.lastUpdate) / 1000;
        return ack({ state: s });
      }
      if (!room || !att.user) return;
      const isHost = room.hostUserId === att.user.id;
      if (event === 'wt_sync_state' && isHost && data && typeof data.playing === 'boolean'
        && Number.isFinite(data.time) && data.time >= 0) {
        room.state = { ...room.state, time: data.time, playing: data.playing, lastUpdate: Date.now(),
          ...(data.source && typeof data.source === 'object' ? { source: data.source } : {}) };
        await this.putRoom(room);
        this.emitRoom(room.roomId, 'wt_sync_state', room.state, ws);
      } else if (event === 'wt_change_episode' && isHost && Number.isInteger(data) && data >= 1) {
        room.state = { ...room.state, episode: data, time: 0, playing: false };
        await this.putRoom(room);
        this.emitRoom(room.roomId, 'wt_change_episode', data);
      } else if (event === 'wt_chat_message' && typeof data === 'string' && data.trim() && data.length <= 500) {
        const m = { _id: `wtmsg_${Date.now()}_${Math.random()}`, userId: att.user.id,
          displayName: att.user.displayName, avatar: att.user.avatar, text: data.trim(),
          createdAt: new Date().toISOString(), isHost };
        room.messages.push(m); if (room.messages.length > 100) room.messages.shift();
        await this.putRoom(room);
        this.emitRoom(room.roomId, 'wt_new_message', m);
      } else if (event === 'wt_typing') {
        this.emitRoom(room.roomId, 'wt_user_typing',
          { userId: att.user.id, displayName: att.user.displayName }, ws);
      } else if (event === 'wt_stop_typing') {
        this.emitRoom(room.roomId, 'wt_user_stop_typing', att.user.id, ws);
      } else if (event === 'leave_wt_room') {
        await this.leave(ws, att);
      } else if (event === 'end_wt_room' && isHost) {
        room.status = 'ended'; await this.putRoom(room);
        this.emitRoom(room.roomId, 'wt_room_ended');
      } else if (event === 'start_scheduled_room' && isHost) {
        room.status = 'live'; await this.putRoom(room);
        this.emitRoom(room.roomId, 'wt_room_started');
      }
    } catch (e) { ack({ error: e.message || 'Error' }); }
  }

  async leave(ws, att) {
    if (!att.roomId) return;
    const roomId = att.roomId; att.roomId = null; att.member = null;
    ws.serializeAttachment(att);
    const room = await this.getRoom(roomId); if (!room) return;
    const m = this.sysMsg(room, `${att.user?.displayName || 'User'} left the room`);
    const remaining = this.members(roomId).length;
    if (remaining === 0) room.deleteAt = Date.now() + GRACE_MS;
    else if (room.hostUserId === att.user?.id) room.hostTransferAt = Date.now() + HOST_TRANSFER_MS;
    await this.putRoom(room);
    this.emitRoom(roomId, 'wt_new_message', m);
    this.roomUpdate(room);
    await this.ensureAlarm(Date.now() + Math.min(GRACE_MS, HOST_TRANSFER_MS));
  }
  async webSocketClose(ws) { const a = ws.deserializeAttachment() || {}; await this.leave(ws, a); }
  async webSocketError(ws) { const a = ws.deserializeAttachment() || {}; await this.leave(ws, a); }
  async alarm() {
    const now = Date.now();
    let next = null;
    const consider = (t) => { if (t && t > now) next = Math.min(next ?? Infinity, t); };
    // Engine.io ping + stale socket cleanup.
    let sioAlive = false;
    for (const ws of this.state.getWebSockets()) {
      const att = ws.deserializeAttachment() || {};
      if (att.proto !== 'sio') continue;
      if (att.lastSeen && now - att.lastSeen > 120000) {
        await this.leave(ws, att);
        try { ws.close(1001, 'ping timeout'); } catch {}
      } else {
        sioAlive = true;
        try { ws.send('2'); } catch {}
      }
    }
    if (sioAlive) consider(now + PING_MS);
    const all = await this.state.storage.list({ prefix: 'room:' });
    for (const [key, room] of all) {
      if (room.deleteAt && room.deleteAt <= now && this.members(room.roomId).length === 0) {
        await this.state.storage.delete(key);
        continue;
      }
      consider(room.deleteAt);
      if (room.hostTransferAt && room.hostTransferAt <= now) {
        const peers = this.peers(room.roomId);
        const hostPresent = peers.some((ws) => ws.deserializeAttachment()?.user?.id === room.hostUserId);
        if (!hostPresent && peers.length) {
          const newHost = peers[0].deserializeAttachment();
          room.hostUserId = newHost.user.id;
          delete room.hostTransferAt;
          await this.putRoom(room);
          this.send(peers[0], 'wt_host_transferred');
          this.roomUpdate(room);
        } else {
          delete room.hostTransferAt;
          await this.putRoom(room);
        }
      }
      consider(room.hostTransferAt);
      if (room.status === 'scheduled' && room.scheduledFor
        && new Date(room.scheduledFor) <= new Date()) {
        room.status = 'live'; await this.putRoom(room);
        this.emitRoom(room.roomId, 'wt_room_started');
      }
    }
    const sessions = await this.state.storage.list({ prefix: 'sio:' });
    for (const [key, s] of sessions) {
      if (now - s.created > SESSION_TTL_MS) await this.state.storage.delete(key);
      else consider(s.created + SESSION_TTL_MS);
    }
    if (next) await this.state.storage.setAlarm(next);
  }
}

// Reuse the existing live DO class/binding (WATCH2GETHER -> Watch2Gether)
// so deploy needs no migration and preserves every binding exactly.
export class Watch2Gether extends WatchRooms {}

function parseEventPacket(packet) {
  // 42[ackId]["event", data?] — default namespace only.
  let i = 2;
  let ackId = '';
  while (i < packet.length && packet[i] >= '0' && packet[i] <= '9') ackId += packet[i++];
  try {
    const arr = JSON.parse(packet.slice(i));
    if (!Array.isArray(arr) || typeof arr[0] !== 'string') return null;
    return { event: arr[0], data: arr[1], ackId: ackId === '' ? undefined : ackId };
  } catch { return null; }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { headers: { ...CORS, 'Access-Control-Allow-Methods': 'GET,POST', 'Access-Control-Allow-Headers': 'Authorization,Content-Type' } });
    if (url.pathname === '/health') return Response.json({ status: 'ok', service: 'watch2gether-service' }, { headers: CORS });
    const ns = env.WATCH_ROOMS || env.WATCH2GETHER;
    return ns.get(ns.idFromName('global')).fetch(request);
  },
};
