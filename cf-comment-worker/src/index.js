// TenZora comment service — native WebSocket hibernation port (2026-12-25).
// Same events/shapes as comment-service/server.js. This DO holds NO Mongo
// connection and NO timers, so it hibernates between messages. All data ops
// go to backend-core internal endpoints (INTERNAL_SERVICE_SECRET), which
// already owns mongoose + realtimecomments collection. REST reads proxy too.
//
// Two wire protocols, one event core:
//  - native JSON {event,data,ackId} on /ws (future adapter)
//  - engine.io v4 + socket.io v4 subset on /socket.io/ so the CURRENT
//    frontend (socket.io-client) works with zero frontend/Pages change.
//    Server ping via alarm every 50s (handshake pingInterval 60s).
const WRITE_EVENTS = ['post_comment', 'post_reply', 'vote_comment', 'vote_reply',
  'delete_comment', 'edit_comment', 'pin_comment', 'delete_reply', 'edit_reply',
  'report_comment', 'admin_ban_user'];
const PING_MS = 50000;
const SESSION_TTL_MS = 60000;
const CORS = { 'Access-Control-Allow-Origin': '*' };
const sid = () => [...crypto.getRandomValues(new Uint8Array(12))]
  .map((b) => b.toString(16).padStart(2, '0')).join('');

export class CommentRooms {
  constructor(state, env, fetchFn) {
    this.state = state; this.env = env;
    this.fetchFn = fetchFn || ((...a) => fetch(...a)); // injectable for tests
  }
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
  emitRoom(room, event, data) {
    for (const ws of this.state.getWebSockets()) {
      if ((ws.deserializeAttachment()?.rooms || []).includes(room)) this.send(ws, event, data);
    }
  }
  emitAll(event, data) {
    for (const ws of this.state.getWebSockets()) this.send(ws, event, data);
  }
  async backend(path, init = {}) {
    const base = (this.env.BACKEND_API_URL || '').replace(/\/$/, '');
    const res = await this.fetchFn(`${base}${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json',
        Authorization: `Bearer ${this.env.INTERNAL_SERVICE_SECRET || ''}`, ...(init.headers || {}) },
      signal: AbortSignal.timeout(15000),
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  }
  async ensureAlarm(at) {
    const cur = await this.state.storage.getAlarm();
    if (!cur || at < cur) await this.state.storage.setAlarm(at);
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/api/comments' || url.pathname === '/api/recent-comments') {
      const { status, body } = await this.backend(`/internal/comments${url.pathname.slice(4)}${url.search}`);
      return Response.json(body, { status, headers: CORS });
    }
    if (url.pathname === '/socket.io' || url.pathname === '/socket.io/') {
      return this.engineIo(request, url);
    }
    if (url.pathname !== '/ws') return new Response('Not found', { status: 404 });
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected websocket', { status: 426 });
    const pair = new WebSocketPair(); const [client, server] = Object.values(pair);
    this.state.acceptWebSocket(server);
    server.serializeAttachment({ rooms: [], token: null, windowStart: Date.now(), count: 0 });
    return new Response(null, { status: 101, webSocket: client });
  }

  // --- engine.io v4 / socket.io v4 subset (same as cf-watch-worker) ---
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
        token: session?.token || null,
        rooms: session?.rooms || [],
        queue: session?.queue || [],
        upgraded: !sessionId,
        lastSeen: Date.now(), windowStart: Date.now(), count: 0,
      });
      if (!sessionId) {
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
        { created: Date.now(), token: null, rooms: [], queue: [], polls: 0 });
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
        return text('1');
      }
      await this.state.storage.put(`sio:${sessionId}`, session);
      return text('6');
    }
    if (request.method === 'POST') {
      const body = await request.text();
      if (session.upgraded) {
        const ws = this.state.getWebSockets().find(
          (w) => w.deserializeAttachment()?.sid === sessionId);
        for (const packet of body.split('\x1e')) {
          if (!packet || !ws) continue;
          const att = ws.deserializeAttachment();
          if (packet.startsWith('40')) {
            let auth = {};
            try { auth = JSON.parse(packet.slice(2) || '{}'); } catch {}
            att.token = auth.token || null;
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
          session.token = auth.token || null;
          session.queue.push('40' + JSON.stringify({ sid: sessionId }));
        } else if (packet.startsWith('42')) {
          const parsed = parseEventPacket(packet);
          if (parsed) {
            const fake = {
              att: { proto: 'sio', sid: sessionId, token: session.token,
                rooms: session.rooms || [], windowStart: Date.now(), count: 0 },
              send: (pkt) => session.queue.push(pkt),
              serializeAttachment(a) { this.att = a;
                session.token = a.token; session.rooms = a.rooms; },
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

  async webSocketMessage(ws, message) {
    if (typeof message !== 'string' || message.length > 65536) return;
    const att = ws.deserializeAttachment() || { rooms: [] };
    if (att.proto === 'sio') return this.sioMessage(ws, att, message);
    let msg; try { msg = JSON.parse(message); } catch { return; }
    return this.handleEvent(ws, att, msg.event, msg.data, msg.ackId);
  }

  async sioMessage(ws, att, packet) {
    att.lastSeen = Date.now();
    if (packet === '2probe') { try { ws.send('3probe'); } catch {} return; }
    if (packet === '5') {
      const session = await this.state.storage.get(`sio:${att.sid}`);
      if (session) {
        if (!att.token && session.token) att.token = session.token;
        if (!(att.rooms || []).length && (session.rooms || []).length) att.rooms = session.rooms;
        att.queue = [...(att.queue || []), ...(session.queue || [])];
        session.upgraded = true; session.queue = [];
        await this.state.storage.put(`sio:${att.sid}`, session);
      }
      att.upgraded = true;
      const { queue = [] } = att;
      att.queue = [];
      ws.serializeAttachment(att);
      for (const p of queue) { try { ws.send(p); } catch {} }
      return;
    }
    if (packet === '3' || packet === '6') { ws.serializeAttachment(att); return; }
    if (packet === '2') { try { ws.send('3'); } catch {} return; }
    if (packet === '1' || packet === '41') {
      try { ws.close(1000, 'disconnect'); } catch {}
      return;
    }
    if (packet.startsWith('40')) {
      let auth = {};
      try { auth = JSON.parse(packet.slice(2) || '{}'); } catch {}
      att.token = auth.token || null;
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
    const ack = (d) => {
      if (ackId !== undefined && ackId !== null && ackId !== '') this.sendAck(ws, ackId, d);
    };
    // rate limit parity: 100 events / 60s per socket (in attachment, hibernate-safe)
    if (Date.now() - (att.windowStart || 0) > 60000) { att.windowStart = Date.now(); att.count = 0; }
    if (++att.count > 100) { ws.serializeAttachment(att); return ack({ error: 'Too many requests. Try again in a minute.' }); }

    if (event === 'identify-user') { // adapter sends token once, like handshake.auth
      att.token = data?.token || null; ws.serializeAttachment(att);
      return ack({ ok: !!att.token });
    }
    if (event === 'join_episode' || event === 'leave_episode') {
      if (!data || typeof data !== 'object') return ack({ error: 'Invalid event payload' });
      const room = `${data.animeId}:${data.episodeNumber}`;
      att.rooms = event === 'join_episode'
        ? [...new Set([...(att.rooms || []), room])]
        : (att.rooms || []).filter((r) => r !== room);
      ws.serializeAttachment(att); return;
    }
    if (!WRITE_EVENTS.includes(event)) return ack({ error: 'Invalid event payload' });
    if (!data || typeof data !== 'object' || Array.isArray(data)) return ack({ error: 'Invalid event payload' });
    ws.serializeAttachment(att);
    try {
      // Backend re-checks JWT/tokenVersion/ban per event (parity with socket.use)
      const { body } = await this.backend('/internal/comments/event', {
        method: 'POST', body: JSON.stringify({ event, data, token: att.token }),
      });
      if (body.error) return ack({ error: body.error });
      // body: { ack, broadcasts: [{room|null(global), event, data}] }
      for (const b of body.broadcasts || []) {
        if (b.room) this.emitRoom(b.room, b.event, b.data);
        else this.emitAll(b.event, b.data);
      }
      ack(body.ack ?? { success: true });
    } catch { ack({ error: 'Authentication unavailable' }); }
  }

  async alarm() {
    const now = Date.now();
    let next = null;
    const consider = (t) => { if (t && t > now) next = Math.min(next ?? Infinity, t); };
    let sioAlive = false;
    for (const ws of this.state.getWebSockets()) {
      const att = ws.deserializeAttachment() || {};
      if (att.proto !== 'sio') continue;
      if (att.lastSeen && now - att.lastSeen > 120000) {
        try { ws.close(1001, 'ping timeout'); } catch {}
      } else {
        sioAlive = true;
        try { ws.send('2'); } catch {}
      }
    }
    if (sioAlive) consider(now + PING_MS);
    const sessions = await this.state.storage.list({ prefix: 'sio:' });
    for (const [key, s] of sessions) {
      if (now - s.created > SESSION_TTL_MS) await this.state.storage.delete(key);
      else consider(s.created + SESSION_TTL_MS);
    }
    if (next) await this.state.storage.setAlarm(next);
  }
  webSocketClose(ws) { try { ws.serializeAttachment(null); } catch {} }
  webSocketError(ws) { try { ws.serializeAttachment(null); } catch {} }
}

// Reuse existing live DO class/binding name as alias so deploy preserves
// every binding; traffic routes to the new CommentRooms namespace.
export class CommentService extends CommentRooms {}

function parseEventPacket(packet) {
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
    if (request.method === 'OPTIONS') return new Response(null, { headers: { ...CORS, 'Access-Control-Allow-Methods': 'GET,POST', 'Access-Control-Allow-Headers': 'Authorization,Content-Type' } });
    const url = new URL(request.url);
    if (url.pathname === '/health') return Response.json({ status: 'ok', service: 'comment-service' }, { headers: CORS });
    if (url.pathname === '/') return Response.json({ status: 'ok', message: 'Anigo Comments Service is running successfully!' }, { headers: CORS });
    const ns = env.COMMENT_ROOMS || env.COMMENT;
    return ns.get(ns.idFromName('global')).fetch(request);
  },
};
