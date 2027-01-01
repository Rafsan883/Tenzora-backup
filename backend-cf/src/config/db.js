import mongoose from 'mongoose';
import process from 'node:process';

// Mongo split (2027-01-01): users/progress/mana stay on the main cluster
// (MONGO_URI / Cluster0). SEO catalog moves to MONGO_SEO_URI
// (tenzora-seo cluster) and episode comments to MONGO_COMMENTS_URI
// (tenzora-comments cluster) when those secrets are set. When a split URI
// is absent the named connection falls back to the main connection, so
// deploying this code before the secrets exist changes nothing, and
// removing a secret is an instant rollback to the main cluster copy.
const SPLIT_ENV = { seo: 'MONGO_SEO_URI', comments: 'MONGO_COMMENTS_URI' };

let cachedConnection = null;
let connecting = null;
let disconnecting = null;
const splitConnections = { seo: null, comments: null };
const splitConnecting = { seo: null, comments: null };

const MONGO_OPTIONS = {
  bufferCommands: false,
  maxPoolSize: 10,
  serverSelectionTimeoutMS: 5000,
  socketTimeoutMS: 30000,
  family: 4,
  heartbeatFrequencyMS: 60000,
  maxIdleTimeMS: 120000,
};

async function connectSplit(name, env) {
  const uri = env[SPLIT_ENV[name]] || process.env[SPLIT_ENV[name]];
  // Activation gate: secrets may be set (for migration) before data is
  // copied; reads/writes stay on main until MONGO_SPLIT_ACTIVE=true.
  const active = String(env.MONGO_SPLIT_ACTIVE || process.env.MONGO_SPLIT_ACTIVE || '') === 'true';
  if (!uri || !active) return null; // fallback: main connection
  const existing = splitConnections[name];
  if (existing && existing.readyState === 1) return existing;
  if (splitConnecting[name]) return splitConnecting[name];
  splitConnecting[name] = (async () => {
    const conn = existing && existing.readyState !== 0
      ? existing
      : mongoose.createConnection();
    await conn.openUri(uri, MONGO_OPTIONS);
    splitConnections[name] = conn;
    console.log(`MongoDB ${name} connected: ${conn.host}`);
    return conn;
  })();
  try {
    return await splitConnecting[name];
  } catch (error) {
    console.error(`MongoDB ${name} connection error: ${error.message}`);
    splitConnections[name] = null;
    throw error;
  } finally {
    splitConnecting[name] = null;
  }
}

// Resolve a named connection ('seo' | 'comments'); falls back to the main
// mongoose connection until the split secret is set and connected.
export function getSplitConnection(name) {
  const conn = splitConnections[name];
  if (conn && conn.readyState === 1) return conn;
  return mongoose.connection;
}

export function getSplitCollection(name, collection) {
  return getSplitConnection(name).collection(collection);
}

export function isSplitActive(name) {
  const conn = splitConnections[name];
  return Boolean(conn && conn.readyState === 1);
}

// Model proxy bound to a split connection. Call sites keep using the
// default-exported model exactly as before (find/create/new Model/...);
// each access resolves to the model registered on the currently active
// connection (split cluster when its secret is set, main otherwise).
export function splitModel(name, schema, connectionName) {
  const resolve = () => {
    const conn = getSplitConnection(connectionName);
    return conn.models[name] || conn.model(name, schema);
  };
  return new Proxy(function SplitModelProxy() {}, {
    get(_target, prop) {
      const model = resolve();
      const value = model[prop];
      return typeof value === 'function' ? value.bind(model) : value;
    },
    set(_target, prop, value) {
      resolve()[prop] = value;
      return true;
    },
    construct(_target, args) {
      const Model = resolve();
      return new Model(...args);
    },
    apply(_target, _thisArg, args) {
      const Model = resolve();
      return Model(...args);
    },
    has(_target, prop) {
      return prop in resolve();
    },
  });
}

const connectDB = async (env = process.env) => {
  if (disconnecting) {
    try { await disconnecting; } catch { /* disconnect errors are logged there */ }
  }
  if (cachedConnection && mongoose.connection.readyState === 1) {
    // Main is up; still make sure split connections are up (secrets may
    // have been added after the main connection was cached).
    await Promise.all([connectSplit('seo', env), connectSplit('comments', env)]);
    return cachedConnection;
  }
  if (connecting) return connecting;

  try {
    const uri = env.MONGO_URI || process.env.MONGO_URI;
    if (!uri) {
      throw new Error('MONGO_URI is required');
    }

    console.log("Creating new MongoDB connection...");
    connecting = (async () => {
      const conn = await mongoose.connect(uri, MONGO_OPTIONS);
      await Promise.all([connectSplit('seo', env), connectSplit('comments', env)]);
      return conn;
    })();
    const conn = await connecting;

    cachedConnection = conn;
    console.log(`MongoDB Connected: ${conn.connection.host}`);
    return cachedConnection;
  } catch (error) {
    console.error(`❌ MongoDB Connection Error: ${error.message}`);
    cachedConnection = null;
    throw error;
  } finally {
    connecting = null;
  }
};

// Idle disconnect: close main + split pools so no heartbeat holds the DO
// awake. Next request reconnects all three through connectDB.
export const disconnectDB = async () => {
  if (disconnecting) return disconnecting;
  disconnecting = (async () => {
    if (connecting) {
      try { await connecting; } catch { /* connect error already surfaced */ }
    }
    for (const name of Object.keys(splitConnecting)) {
      if (splitConnecting[name]) {
        try { await splitConnecting[name]; } catch { /* surfaced to caller */ }
      }
    }
    cachedConnection = null;
    await Promise.all(Object.values(splitConnections).map(async (conn) => {
      if (conn && conn.readyState !== 0) await conn.close();
    }));
    splitConnections.seo = null;
    splitConnections.comments = null;
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
  })();
  try {
    await disconnecting;
  } finally {
    disconnecting = null;
  }
};

export const isDBConnected = () => mongoose.connection.readyState === 1;

export default connectDB;
