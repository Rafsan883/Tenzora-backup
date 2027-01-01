import mongoose from 'mongoose';

// Single-use, short-lived login tokens stored hashed on the main (users)
// cluster:
//  - kind 'oauth_state': CSRF state for AniList/Discord/MyAnimeList sign-in
//    (codeVerifier carries the MAL PKCE plain verifier, which is also sent
//    as the authorize-URL code_challenge, so it is not a secret by itself).
//  - kind 'magic': email magic-link token for one email address.
// Documents are consumed atomically (findOneAndDelete) and also carry a TTL
// index so abandoned tokens clean themselves up.
const loginTokenSchema = new mongoose.Schema({
  kind: { type: String, enum: ['oauth_state', 'magic'], required: true, index: true },
  provider: { type: String, default: null },
  tokenHash: { type: String, required: true, unique: true },
  email: { type: String, default: null, lowercase: true, trim: true },
  // Set when an OAuth state is for linking a provider to this signed-in
  // account (Settings) instead of signing in.
  userId: { type: String, default: null },
  codeVerifier: { type: String, default: null },
  expiresAt: { type: Date, required: true },
}, { timestamps: true });

loginTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const LoginToken = mongoose.models.LoginToken || mongoose.model('LoginToken', loginTokenSchema);
export default LoginToken;
