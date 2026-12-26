import mongoose from 'mongoose';
import process from 'node:process';

let cachedConnection = null;
let connecting = null;
let disconnecting = null;

const connectDB = async (env = process.env) => {
  // If an idle disconnect is in progress, wait for it to finish before
  // reconnecting, so connect/disconnect can never interleave and leave a
  // half-closed pool serving requests.
  if (disconnecting) {
    try { await disconnecting; } catch { /* disconnect errors are logged there */ }
  }
  if (cachedConnection && mongoose.connection.readyState === 1) {
    return cachedConnection;
  }
  if (connecting) return connecting;

  try {
    const uri = env.MONGO_URI || process.env.MONGO_URI;
    if (!uri) {
      throw new Error('MONGO_URI is required');
    }

    console.log("Creating new MongoDB connection...");
    // In serverless/edge environments, minimize pool size and set strict timeouts
    connecting = mongoose.connect(uri, {
      bufferCommands: false,
      maxPoolSize: 10,
      serverSelectionTimeoutMS: 5000, // Fail fast if MongoDB is unreachable
      socketTimeoutMS: 30000,
      family: 4, // Force IPv4 to avoid DNS resolution delays on some Edge nodes
      // DO duration fix (2026-12-25): default 10s Mongo heartbeat monitor
      // keeps the backend Durable Object awake between requests. Slower
      // heartbeat + idle pool close let it evict when unused.
      heartbeatFrequencyMS: 60000,
      maxIdleTimeMS: 120000,
    });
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

// Idle disconnect (DO duration fix, 2026-12-26): close the pool and its
// heartbeat monitor so no outbound socket/timer holds the Durable Object
// awake between sessions. The next Mongo-backed request reconnects through
// the existing app.js middleware (connectDB above is idempotent and waits
// out an in-progress disconnect). Safe to call when already disconnected,
// while connecting, or concurrently: all callers share one disconnect.
export const disconnectDB = async () => {
  if (disconnecting) return disconnecting;
  disconnecting = (async () => {
    // Let an in-flight connect settle first; closing mid-connect can leave
    // mongoose in a state where the next connect reuses a dead client.
    if (connecting) {
      try { await connecting; } catch { /* connect error already surfaced to its caller */ }
    }
    cachedConnection = null;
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
