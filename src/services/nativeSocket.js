// Native WebSocket adapter with socket.io-compatible surface.
// Same on/emit + ack-callback semantics; UI components unchanged apart from
// the import + URL env. Unset env = original socket.io path (rollback switch),
// exactly like onlineSocket.js.
//
// Supported socket.io shapes used by the app:
//   socket.on(event, fn)                      (incl. 'connect' / 'disconnect')
//   socket.emit(event, data?, callback?)      callback(res)
//   socket.timeout(ms).emit(event, data, cb)  cb(err, res); err on timeout
//   socket.connected, socket.disconnect()
// Auth: token sent as 'identify-user' on (re)connect; queued emits and the
// 'connect' handler wait for the server identify ack, so a join/create emit
// can never race ahead of authentication (socket.io handshake equivalent).
export function createNativeSocket(wsUrl, { auth } = {}) {
  const handlers = {};
  const acks = new Map();
  let ws = null, closed = false, timer = null, seq = 0, ready = false;
  const queued = [];

  const sendRaw = (payload) => {
    if (ready && ws && ws.readyState === WebSocket.OPEN) ws.send(payload);
    else queued.push(payload);
  };
  const emitImpl = (event, data, callback, timeoutMs) => {
    if (typeof data === 'function') { callback = data; data = undefined; }
    let ackId;
    if (typeof callback === 'function') {
      ackId = `a${++seq}`;
      let done = false;
      const finish = (err, res) => {
        if (done) return; done = true; acks.delete(ackId);
        if (timeoutMs != null) callback(err, res); else callback(res);
      };
      acks.set(ackId, (res) => finish(null, res));
      if (timeoutMs != null) {
        setTimeout(() => finish(new Error('operation has timed out')), timeoutMs);
      }
    }
    sendRaw(JSON.stringify({ event, data, ...(ackId ? { ackId } : {}) }));
  };

  const socket = {
    connected: false,
    on(event, fn) { handlers[event] = fn; },
    emit(event, data, callback) { emitImpl(event, data, callback, null); },
    timeout(ms) {
      return { emit(event, data, callback) { emitImpl(event, data, callback, ms); } };
    },
    disconnect() { closed = true; clearTimeout(timer); if (ws) ws.close(); },
  };

  const connect = () => {
    ready = false;
    ws = new WebSocket(wsUrl);
    ws.onopen = () => {
      socket.connected = true;
      const becomeReady = () => {
        if (ready) return; ready = true;
        while (queued.length) ws.send(queued.shift());
        handlers.connect?.();
      };
      if (auth?.token) {
        // Wait for identify ack (max 10s, then proceed unauthenticated —
        // server will reject authed events with an error ack, same as an
        // expired socket.io handshake user=null).
        const ackId = `a${++seq}`;
        const fallback = setTimeout(becomeReady, 10000);
        acks.set(ackId, () => { clearTimeout(fallback); becomeReady(); });
        ws.send(JSON.stringify({
          event: 'identify-user',
          data: { token: auth.token, ...(auth.avatar ? { avatar: auth.avatar } : {}) },
          ackId,
        }));
      } else becomeReady();
    };
    ws.onmessage = (e) => {
      try {
        const { event, data, ackId } = JSON.parse(e.data);
        if (event === '__ack' && ackId && acks.has(ackId)) { const fn = acks.get(ackId); acks.delete(ackId); fn(data); }
        else handlers[event]?.(data);
      } catch {}
    };
    ws.onclose = () => {
      socket.connected = false; ready = false; handlers.disconnect?.();
      if (!closed) timer = setTimeout(connect, 2000);
    };
    ws.onerror = () => { try { ws.close(); } catch {} };
  };
  connect();
  return socket;
}
