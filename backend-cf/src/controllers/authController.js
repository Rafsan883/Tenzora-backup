import User from '../models/User.js';
import LoginToken from '../models/LoginToken.js';
import mongoose from 'mongoose';
import Progress from '../models/Progress.js';
import jwt from 'jsonwebtoken';
import axios from 'axios';

import crypto from 'crypto';
import process from 'node:process';
import sendEmail from '../utils/sendEmail.js';
import { claimDailyMana } from '../services/manaService.js'; // MANA_SERVER_V2
import bcrypt from 'bcryptjs';
import { getSplitCollection } from '../config/db.js';
import { validateProfileBanner, validateAvatar } from '../utils/profileBanner.js';

// Data API Removed for Standard Mongoose Driver

// Helper function to update user in online server
const updateUserInOnlineServer = async (userData) => {
  try {
    const onlineServerUrl = process.env.ONLINE_SERVER_URL || 'http://localhost:7861';
    await axios.post(`${onlineServerUrl}/update-user`, userData, {
      timeout: 5000,
      headers: { Authorization: `Bearer ${process.env.INTERNAL_SERVICE_SECRET || ''}` }
    });
  } catch (error) {
    // Non-blocking error: just log it, don't fail the main request
    console.error('Failed to update user in online server:', error.message);
  }
};



// Demo-pool accounts must always carry the visible "(Demo)" label.
// A profile edit (or any displayName sync) must not strip it, otherwise
// automated comments would look like ordinary user activity.
export function ensureDemoLabel(user) {
  if (!user || user.isDemoAccount !== true) return false;
  const base = String(user.displayName || user.username || '').trim();
  if (/\(demo\)$/i.test(base)) {
    if (user.displayName !== base) { user.displayName = base; return true; }
    return false;
  }
  user.displayName = `${base} (Demo)`;
  return true;
}

// Username editing (Update Account). Usernames are stored lowercase
// (User model: unique + lowercase + trim), so normalising the input the
// same way makes the uniqueness check case-insensitive: "Rafsan" and
// "rafsan" are the same handle. Login is by email/Google and the JWT
// carries only the user id, so changing the handle never affects sign-in,
// and the old handle is freed for anyone else to claim.
export const USERNAME_PATTERN = /^[a-z0-9_-]{3,32}$/;
export function validateUsernameChange(raw, currentUsername = '') {
  if (typeof raw !== 'string') {
    return { ok: false, status: 400, code: 'USERNAME_INVALID', message: 'Username must be 3-32 characters: letters, numbers, underscore (_) or hyphen (-) only, no spaces.' };
  }
  const username = raw.trim().toLowerCase();
  if (!username) {
    return { ok: false, status: 400, code: 'USERNAME_REQUIRED', message: 'Please enter a username.' };
  }
  if (!USERNAME_PATTERN.test(username)) {
    return { ok: false, status: 400, code: 'USERNAME_INVALID', message: 'Username must be 3-32 characters: letters, numbers, underscore (_) or hyphen (-) only, no spaces.' };
  }
  // Exact comparison: a legacy/direct-edited stored value that differs only
  // by case still counts as changed so it gets normalised + snapshots sync.
  return { ok: true, username, changed: username !== currentUsername };
}

export async function resolveUsernameChange(raw, currentUsername, usernameExists) {
  const result = validateUsernameChange(raw, currentUsername);
  if (!result.ok || !result.changed) return result;
  if (await usernameExists(result.username)) {
    return { ok: false, status: 409, code: 'USERNAME_TAKEN', message: 'This username is already taken. Please choose a different username.' };
  }
  return result;
}

// Generate JWT Token
const generateToken = (id, env = {}, ver = 0) => {
  const secret = env.JWT_SECRET || process.env.JWT_SECRET;
  return jwt.sign({ id, ver }, secret, {
    expiresIn: '7d',
  });
};

const setSessionCookie = (res, token) => {
  const parts = [
    `tenzora_session=${encodeURIComponent(token)}`,
    'Path=/',
    'Max-Age=604800',
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (process.env.NODE_ENV === 'production') parts.push('Secure');
  if (process.env.AUTH_COOKIE_DOMAIN) parts.push(`Domain=${process.env.AUTH_COOKIE_DOMAIN}`);
  res.setHeader('Set-Cookie', parts.join('; '));
};

const getFrontendUrl = () => {
  const fallbackUrl = process.env.NODE_ENV === 'development' ? 'http://localhost:5173' : 'https://tenzoraonline.cv';
  const configuredUrl = (process.env.OAUTH_FRONTEND_URL || process.env.PUBLIC_FRONTEND_URL || process.env.FRONTEND_URL)?.trim();

  if (!configuredUrl) return fallbackUrl;

  let parsedUrl;
  try {
    parsedUrl = new URL(configuredUrl);
  } catch {
    return fallbackUrl;
  }

  if (!['http:', 'https:'].includes(parsedUrl.protocol)) return fallbackUrl;

  // OAuth must finish on the SPA origin. Redirecting to Render, a Worker API
  // origin, or another backend host sends /settings into auth-protected JSON
  // routes and exposes { message: "Not authorized, no token" } in the browser.
  const backendHosts = [
    process.env.RENDER_BACKEND_URL,
    process.env.BACKEND_API_URL,
    process.env.VITE_BACKEND_API,
  ]
    .filter(Boolean)
    .flatMap(value => {
      try { return [new URL(value).hostname.toLowerCase()]; } catch { return []; }
    });
  const looksLikeBackendHost = backendHosts.includes(parsedUrl.hostname.toLowerCase())
    || /(?:^|\.)onrender\.com$/i.test(parsedUrl.hostname)
    || /(?:^|\.)workers\.dev$/i.test(parsedUrl.hostname);
  if (looksLikeBackendHost) return fallbackUrl;

  // Never generate production recovery links to a local development server.
  if (process.env.NODE_ENV === 'production' && /^(localhost|127\.0\.0\.1)$/i.test(parsedUrl.hostname)) {
    return fallbackUrl;
  }

  return parsedUrl.toString().replace(/\/+$/, '');
};

// ---- Email verification helpers (new password signups) ----
// Grandfather rule: emailVerifiedAt === undefined means the account predates
// this feature and is treated as verified. Only === null means unverified.
const VERIFY_TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // link valid 24 hours
const VERIFY_RESEND_COOLDOWN_MS = 60 * 1000; // 1 email per minute per account
const VERIFY_MAX_SENDS_PER_DAY = 5;
const UNVERIFIED_ACCOUNT_TTL_MS = 7 * 24 * 60 * 60 * 1000; // stale unverified signup frees email/username

const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

const issueVerificationToken = (user) => {
  const token = crypto.randomBytes(32).toString('hex');
  user.emailVerifyTokenHash = hashToken(token);
  user.emailVerifyExpire = new Date(Date.now() + VERIFY_TOKEN_TTL_MS);
  user.emailVerifySentAt = new Date();
  const windowStart = user.emailVerifyWindowStart ? new Date(user.emailVerifyWindowStart).getTime() : 0;
  if (Date.now() - windowStart > 24 * 60 * 60 * 1000) {
    user.emailVerifyWindowStart = new Date();
    user.emailVerifySendCount = 1;
  } else {
    user.emailVerifySendCount = (user.emailVerifySendCount || 0) + 1;
  }
  return token;
};

const sendVerificationEmail = async (user, token) => {
  const link = `${getFrontendUrl()}/verify-account/${token}`;
  if (process.env.LOCAL_PREVIEW === 'true' && process.env.NODE_ENV === 'development') return link;
  await sendEmail({
    email: user.email,
    subject: 'TenZora - Verify your email',
    message: `Welcome to TenZora! Confirm your email address within 24 hours to activate your account:\n\n${link}\n\nIf you did not create this account, ignore this email.`,
    html: `<div style="font-family:sans-serif;max-width:520px;margin:auto;background:#0d0d0d;color:#fff;border-radius:16px;padding:32px"><h1 style="font-size:22px">Verify your email</h1><p style="color:#aaa">Welcome to TenZora! Confirm your email within 24 hours to activate your account.</p><p style="text-align:center;margin:28px 0"><a href="${link}" style="background:#E50914;color:#fff;padding:13px 30px;border-radius:10px;text-decoration:none;font-weight:700">Verify Email</a></p><p style="color:#666;font-size:12px">If you did not create this account, ignore this email. Never share this link.</p></div>`,
  });
  return null;
};

const publicUser = (user) => ({
  id: user._id,
  username: user.username,
  profileId: user.profileId,
  email: user.email,
  role: user.role,
  avatar: user.avatar,
  userFrame: user.userFrame || null,
  userTitle: user.userTitle || null,
  frame: user.userFrame || null,
  title: user.userTitle || null,
  displayName: user.displayName,
  emailVerified: user.emailVerifiedAt !== null,
  connections: connectionStatus(user),
});

// ---- Signup validation (new signups + password changes only; existing
// passwords keep working at login, nobody is locked out) ----
const COMMON_PASSWORDS = new Set(['password','password1','password123','12345678','123456789','qwerty123','iloveyou','admin123','tenzora','tenzora123','anime123','letmein123','welcome123','abc12345']);
const passwordProblem = (password, username = '', email = '') => {
  if (typeof password !== 'string' || !password) return 'Please enter a password.';
  if (password.length < 8) return 'Password must be at least 8 characters.';
  if (password.length > 128) return 'Password must be 128 characters or fewer.';
  if (!/[a-z]/.test(password)) return 'Password needs a lowercase letter (a-z).';
  if (!/[A-Z]/.test(password)) return 'Password needs an uppercase letter (A-Z).';
  if (!/[0-9]/.test(password)) return 'Password needs a number (0-9).';
  if (!/[^A-Za-z0-9]/.test(password)) return 'Password needs a symbol (for example ! @ # $).';
  const lower = password.toLowerCase();
  if (COMMON_PASSWORDS.has(lower)) return 'That password is too common. Please choose a stronger one.';
  const local = String(email).split('@')[0].toLowerCase();
  if ((username && lower.includes(String(username).toLowerCase())) || (local.length >= 3 && lower.includes(local))) {
    return 'Password must not contain your username or email name.';
  }
  return null;
};
const fieldError = (res, status, field, code, message) =>
  res.status(status).json({ success: false, field, code, message });

// @desc    Register user
export const register = async (req, res) => {
  try {
    let { username, email, password, confirmPassword } = req.body || {};
    email = typeof email === 'string' ? email.trim().toLowerCase() : '';
    username = typeof username === 'string' ? username.trim().toLowerCase() : '';

    if (!username) return fieldError(res, 400, 'username', 'USERNAME_REQUIRED', 'Please enter a username.');
    if (!/^[a-zA-Z0-9_-]{3,32}$/.test(username)) {
      return fieldError(res, 400, 'username', 'USERNAME_INVALID', 'Username must be 3-32 characters: letters, numbers, underscore (_) or hyphen (-) only, no spaces.');
    }
    if (!email) return fieldError(res, 400, 'email', 'EMAIL_REQUIRED', 'Please enter your email address.');
    // Enforce Gmail only (existing TenZora rule)
    if (!/^[^\s@]+@gmail\.com$/.test(email)) {
      return fieldError(res, 400, 'email', 'EMAIL_INVALID', 'Please enter a valid Gmail address (for example name@gmail.com). Only @gmail.com accounts can register.');
    }
    const pwProblem = passwordProblem(password, username, email);
    if (pwProblem) return fieldError(res, 400, 'password', 'PASSWORD_WEAK', pwProblem);
    if (confirmPassword !== undefined && confirmPassword !== password) {
      return fieldError(res, 400, 'confirmPassword', 'PASSWORD_MISMATCH', 'Passwords do not match. Please type the same password again.');
    }

    // Free email/username held by a stale, never-verified signup (>7 days),
    // so a fake-email registration cannot squat them forever.
    const staleCutoff = new Date(Date.now() - UNVERIFIED_ACCOUNT_TTL_MS);
    // NOTE: { emailVerifiedAt: null } in MongoDB also matches documents where
    // the field is MISSING - i.e. every pre-feature (grandfathered) account,
    // including Google sign-in accounts. $type:'null' matches only an
    // explicit null, which only unverified password signups have.
    await User.deleteMany({
      emailVerifiedAt: { $type: 'null' },
      createdAt: { $lt: staleCutoff },
      $or: [{ email }, { username }],
    });

    // Duplicate email/username: clear, helpful message (user asked for this).
    // Signup sits behind Turnstile + rate limiting; the resend and
    // forgot-password endpoints stay anti-enumeration (generic response).
    const existingUser = await User.findOne({ email });
    if (existingUser) {
      if (existingUser.emailVerifiedAt === null) {
        return res.status(409).json({ success: false, field: 'email', code: 'EMAIL_NOT_VERIFIED', message: 'An account with this email is waiting for verification. Check your inbox for the verification link, or resend it below.' });
      }
      return fieldError(res, 409, 'email', 'EMAIL_ALREADY_REGISTERED', 'This email is already registered. Please sign in, or continue with Google if you signed up with Google.');
    }

    if (await User.exists({ username })) {
      return fieldError(res, 409, 'username', 'USERNAME_TAKEN', 'This username is already taken. Please choose a different username.');
    }

    // Create new user
    const profileId = crypto.randomBytes(4).toString('hex');
    
    const newUser = {
      username,
      profileId,
      email,
      password,
      role: 'user',
      avatar: '',
      displayName: username,
      emailVerifiedAt: null,
      lastActive: new Date()
    };

    const createdUser = await User.create(newUser);
    if (createdUser) {
      const verifyToken = issueVerificationToken(createdUser);
      await createdUser.save();
      let verificationUrl = null;
      try {
        verificationUrl = await sendVerificationEmail(createdUser, verifyToken);
      } catch (mailError) {
        // Do not leave a half-created account if the email cannot be sent:
        // remove it so the user can simply try again (Google sign-in still works).
        console.error('VERIFICATION EMAIL ERROR:', mailError.message);
        await User.deleteOne({ _id: createdUser._id });
        return res.status(503).json({ success: false, code: 'EMAIL_SEND_FAILED', message: 'We could not send the verification email right now. Please try again in a few minutes, or sign in with Google.' });
      }
      // No session token until the email link is confirmed.
      res.status(201).json({
        success: true,
        code: 'EMAIL_VERIFICATION_SENT',
        message: 'Account created. We sent a verification link to your email — click it within 24 hours to activate your account.',
        ...(verificationUrl ? { verificationUrl } : {}),
      });
    } else {
      return fieldError(res, 400, null, 'INVALID_USER_DATA', 'Invalid user data. Please check the form and try again.');
    }
  } catch (error) {
    console.error("REGISTER ERROR:", error);
    if (error.code === 11000) {
      // Race: two signups at the same moment - still name the exact field.
      const field = error.keyPattern?.email ? 'email' : error.keyPattern?.username ? 'username' : null;
      return res.status(409).json({
        success: false, field,
        code: field === 'email' ? 'EMAIL_ALREADY_REGISTERED' : 'USERNAME_TAKEN',
        message: field === 'email'
          ? 'This email is already registered. Please sign in, or continue with Google if you signed up with Google.'
          : field === 'username'
            ? 'This username is already taken. Please choose a different username.'
            : 'An account with these details already exists.',
      });
    }
    return res.status(error.name === 'ValidationError' ? 400 : 500).json({ success: false, message: error.message });
  }
};

// @desc    Login user
export const login = async (req, res) => {
  try {
    const { password } = req.body;
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';

    if (!email || !password) {
      res.status(400);
      throw new Error('Please add email and password');
    }

    // Check for user email
    let user = await User.findOne({ email });

    if (user && !user.isBot && typeof password === 'string' && (await bcrypt.compare(password, user.password))) {
      if (user.emailVerifiedAt === null) {
        return res.status(403).json({ success: false, code: 'EMAIL_NOT_VERIFIED', message: 'Please verify your email first. Check your inbox for the verification link, or resend it below.' });
      }
      user.lastActive = new Date();

      // Generate profileId if it's missing
      if (!user.profileId) {
        let generatedId;
        let isUnique = false;
        while (!isUnique) {
          generatedId = crypto.randomBytes(4).toString('hex');
          const checkId = await User.findOne({ profileId: generatedId });
          isUnique = !checkId;
        }
        user.profileId = generatedId;
      }

      ensureDemoLabel(user);
      await user.save();
      // MANA_SERVER_V2: daily-login Mana, once per Dhaka day per account
      const manaClaim = await claimDailyMana(user._id).catch(() => null);
      if (manaClaim) user.mana = manaClaim.mana;

      res.json({
        success: true,
        message: 'Login successful',
        token: generateToken(user._id, req.env, user.tokenVersion),
        user: {
          id: user._id,
          username: user.username,
          profileId: user.profileId,
          email: user.email,
          role: user.role,
          avatar: user.avatar,
          userFrame: user.userFrame || null,
          userTitle: user.userTitle || null,
          frame: user.userFrame || null,
          title: user.userTitle || null,
          displayName: user.displayName,
          mana: user.mana ?? 0 // MANA_SERVER_V2
        },
      });
    } else {
      res.status(401);
      throw new Error('Invalid email or password');
    }
  } catch (error) {
    console.error("LOGIN ERROR:", error);
    // Preserve any status code already set (e.g., 401 for invalid credentials)
    const statusCode = res.statusCode && res.statusCode !== 200 ? res.statusCode : 500;
    res.status(statusCode).json({ success: false, message: error.message });
  }
};

// @desc    Login/Register with Google
export const googleLogin = async (req, res) => {
  try {
    const { token } = req.body;
    if (!token) {
      return res.status(400).json({ success: false, message: 'Google token is missing' });
    }

    const clientId = req.env?.GOOGLE_CLIENT_ID || process.env.GOOGLE_CLIENT_ID;
    if (!clientId) {
      return res.status(500).json({ success: false, message: 'Google Client ID not configured on server' });
    }

    const googleResponse = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(token)}`, { signal: AbortSignal.timeout(15000) });
    
    if (!googleResponse.ok) {
        return res.status(400).json({ success: false, message: 'Invalid Google token' });
    }

    const payload = await googleResponse.json();
    
    const validAuds = [req.env?.VITE_GOOGLE_CLIENT_ID, req.env?.GOOGLE_CLIENT_ID, process.env.VITE_GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_ID].filter(Boolean);
    if (!validAuds.includes(payload.aud)) {
        return res.status(401).json({ success: false, message: 'Token audience mismatch' });
    }

    if (payload.email_verified !== true && payload.email_verified !== 'true') {
      return res.status(401).json({ success: false, message: 'A verified Google email is required.' });
    }
    const { name, picture } = payload;
    const email = payload.email.trim().toLowerCase();
    // A Google account linked in Settings signs into that account even if
    // its email differs; otherwise match by email as before.
    let user = (payload.sub && await User.findOne({ 'google.id': String(payload.sub) }))
      || await User.findOne({ email });

    if (!user) {
      const generatedPassword = crypto.randomBytes(16).toString('hex');
      const profileId = crypto.randomBytes(4).toString('hex');

      const cleanedName = (name || email.split('@')[0]).replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
      const baseUsername = cleanedName.length >= 3 ? cleanedName.slice(0, 24) : `user${crypto.randomBytes(4).toString('hex')}`;
      let username = baseUsername;
      let counter = 1;

      while (true) {
        const checkUsername = await User.findOne({ username });
        if (checkUsername) {
          username = `${baseUsername}${counter}`;
          counter++;
        } else {
          break;
        }
      }

      user = await User.create({
        username,
        profileId,
        email,
        password: generatedPassword,
        displayName: name || username,
        avatar: picture || '',
        role: 'user',
        emailVerifiedAt: new Date(),
        lastActive: new Date(),
        google: { id: payload.sub ? String(payload.sub) : undefined, email }
      });
    } else {
      if (user.isBot) return res.status(403).json({ success: false, message: 'This account cannot sign in.' });
      if (payload.sub) user.google = { id: String(payload.sub), email };
      if (user.emailVerifiedAt === null) {
        // Google verified this email, so a pending password signup is now verified.
        user.emailVerifiedAt = new Date();
        user.emailVerifyTokenHash = undefined;
        user.emailVerifyExpire = undefined;
      }
      user.lastActive = new Date();
      
      if (!user.avatar && picture) {
        user.avatar = picture;
      }

      if (!user.profileId) {
        let generatedId;
        let isUnique = false;
        while (!isUnique) {
          generatedId = crypto.randomBytes(4).toString('hex');
          const checkId = await User.findOne({ profileId: generatedId });
          isUnique = !checkId;
        }
        user.profileId = generatedId;
      }

      ensureDemoLabel(user);
      await user.save();
    }

    // MANA_SERVER_V2: daily-login Mana, once per Dhaka day per account
    const manaClaim = await claimDailyMana(user._id).catch(() => null);
    if (manaClaim) user.mana = manaClaim.mana;
    res.json({
      success: true,
      message: 'Google Login successful',
      token: generateToken(user._id, req.env, user.tokenVersion),
      user: {
        id: user._id,
        username: user.username,
        profileId: user.profileId,
        email: user.email,
        role: user.role,
        avatar: user.avatar,
        userFrame: user.userFrame || null,
        userTitle: user.userTitle || null,
        frame: user.userFrame || null,
        title: user.userTitle || null,
        displayName: user.displayName,
        mana: user.mana ?? 0 // MANA_SERVER_V2
      }
    });

  } catch (error) {
    console.error("GOOGLE LOGIN ERROR:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Confirm signup email verification link (public, token in body so
// email link scanners that prefetch GET URLs cannot consume the token)
export const verifyEmail = async (req, res) => {
  try {
    const { token } = req.body || {};
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) {
      return res.status(400).json({ success: false, code: 'VERIFY_INVALID', message: 'This verification link is invalid. Please request a new one.' });
    }
    // Atomic single-use: only succeeds while token hash matches and is unexpired.
    const user = await User.findOneAndUpdate(
      { emailVerifiedAt: { $type: 'null' }, emailVerifyTokenHash: hashToken(token), emailVerifyExpire: { $gt: new Date() } },
      { $set: { emailVerifiedAt: new Date(), lastActive: new Date() }, $unset: { emailVerifyTokenHash: 1, emailVerifyExpire: 1, emailVerifySentAt: 1, emailVerifySendCount: 1, emailVerifyWindowStart: 1 } },
      { new: true }
    );
    if (!user) {
      return res.status(400).json({ success: false, code: 'VERIFY_EXPIRED_OR_USED', message: 'This verification link has expired or was already used. Sign in and resend a new link if needed.' });
    }
    return res.json({ success: true, message: 'Email verified. Welcome to TenZora!', token: generateToken(user._id, req.env, user.tokenVersion), user: publicUser(user) });
  } catch (error) {
    console.error('VERIFY EMAIL ERROR:', error);
    return res.status(500).json({ success: false, message: 'Email verification failed. Please try again.' });
  }
};

// @desc    Resend signup verification email (anti-enumeration: same response
// whether the email exists, is already verified, or is rate limited)
export const resendVerification = async (req, res) => {
  const generic = { success: true, message: 'If this email has an unverified TenZora account, a new verification link has been sent. Check your inbox and spam folder.' };
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!/^[^\s@]+@gmail\.com$/.test(email)) return res.json(generic);
    const user = await User.findOne({ email });
    if (!user || user.isBot || user.emailVerifiedAt !== null) return res.json(generic);
    const now = Date.now();
    if (user.emailVerifySentAt && now - new Date(user.emailVerifySentAt).getTime() < VERIFY_RESEND_COOLDOWN_MS) return res.json(generic);
    const windowStart = user.emailVerifyWindowStart ? new Date(user.emailVerifyWindowStart).getTime() : 0;
    if (now - windowStart <= 24 * 60 * 60 * 1000 && (user.emailVerifySendCount || 0) >= VERIFY_MAX_SENDS_PER_DAY) return res.json(generic);
    const token = issueVerificationToken(user);
    await user.save();
    const verificationUrl = await sendVerificationEmail(user, token);
    return res.json({ ...generic, ...(verificationUrl ? { verificationUrl } : {}) });
  } catch (error) {
    console.error('RESEND VERIFICATION ERROR:', error.message);
    return res.json(generic);
  }
};

// @desc    Get current user profile
export const getMe = async (req, res) => {
  try {
    let user = await User.findById(req.user.id).select('-password');
    if (!user) {
      res.status(404);
      throw new Error('User not found');
    }

    // Generate profileId if it's missing
    if (!user.profileId) {
      let generatedId;
      let isUnique = false;
      while (!isUnique) {
        generatedId = crypto.randomBytes(4).toString('hex');
        const existing = await User.findOne({ profileId: generatedId });
        isUnique = !existing;
      }
      user.profileId = generatedId;
      await user.save();
    }

    if (ensureDemoLabel(user)) await user.save();
    // MANA_SERVER_V2: existing sessions also claim the daily Mana here
    const manaClaim = await claimDailyMana(user._id).catch(() => null);
    if (manaClaim) { user.mana = manaClaim.mana; user.manaStreakDays = manaClaim.streakDays ?? user.manaStreakDays; }
    res.json({
      success: true,
      user: { ...user.toJSON(), connections: connectionStatus(user) }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Update current user profile and/or password
export const updateMe = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user) {
      res.status(404);
      throw new Error('User not found');
    }

    let usernameChanged = false;
    let avatarChanged = false;
    let displayNameChanged = false;
    let appearanceChanged = false;
    const oldUsername = user.username;
    let emailVerificationUrl;
    // Username change: validate + uniqueness-check before any other
    // mutation (e.g. sending an email-change verification mail), so a
    // rejected handle leaves the account untouched. Demo accounts may
    // change username freely; the "(Demo)" suffix lives only on
    // displayName (ensureDemoLabel below), never on the username.
    if (req.body?.username !== undefined) {
      const result = await resolveUsernameChange(
        req.body.username,
        user.username,
        (username) => User.exists({ username, _id: { $ne: user._id } }),
      );
      if (!result.ok) return fieldError(res, result.status, 'username', result.code, result.message);
      if (result.changed) {
        user.username = result.username;
        usernameChanged = true;
      }
    }

    if (req.body.email !== undefined && typeof req.body.email !== 'string') return res.status(400).json({ success: false, message: 'Invalid email address.' });
    if (req.body.currentPassword !== undefined && typeof req.body.currentPassword !== 'string') return res.status(400).json({ success: false, message: 'Invalid current password.' });
    if (req.body.email && req.body.email.trim().toLowerCase() !== user.email) {
      if (!req.body.currentPassword || !(await user.matchPassword(req.body.currentPassword))) {
        return res.status(401).json({ success: false, message: 'Current password is required to change your email.' });
      }
      const email = req.body.email.trim().toLowerCase();
      if (!/^[^\s@]+@gmail\.com$/.test(email)) return res.status(400).json({ success: false, message: 'A valid Gmail address is required.' });
      if (await User.exists({ email, _id: { $ne: user._id } })) return res.status(409).json({ success: false, message: 'This email is already registered.' });
      const verificationToken = crypto.randomBytes(32).toString('hex');
      user.pendingEmail = email;
      user.emailChangeToken = crypto.createHash('sha256').update(verificationToken).digest('hex');
      user.emailChangeExpire = new Date(Date.now() + 60 * 60 * 1000);
      const link = `${getFrontendUrl()}/verify-email/${verificationToken}`;
      if (process.env.LOCAL_PREVIEW === 'true' && process.env.NODE_ENV === 'development') emailVerificationUrl = link;
      else await sendEmail({ email, subject: 'TenZora - Verify your new email', message: `Confirm your new email address within one hour: ${link}` });
    }
    if (req.body.displayName && req.body.displayName !== user.displayName) {
      user.displayName = req.body.displayName;
      displayNameChanged = true;
    }
    // Demo label cannot be removed by a profile edit.
    if (ensureDemoLabel(user)) displayNameChanged = true;
    if (req.body.avatar !== undefined) {
      const result = validateAvatar(req.body.avatar);
      if (!result.ok) return res.status(400).json({ success: false, message: result.message });
      if (result.avatar !== user.avatar) {
        user.avatar = result.avatar;
        avatarChanged = true;
      }
    }
    if (req.body.userFrame !== undefined || req.body.frame !== undefined) {
      user.userFrame = req.body.userFrame || req.body.frame || null;
      user.markModified('userFrame');
      appearanceChanged = true;
    }
    if (req.body.userTitle !== undefined || req.body.title !== undefined) {
      user.userTitle = req.body.userTitle || req.body.title || null;
      user.markModified('userTitle');
      appearanceChanged = true;
    }
    if (req.body.profileBanner !== undefined) {
      const result = validateProfileBanner(req.body.profileBanner);
      if (!result.ok) return res.status(400).json({ success: false, message: result.message });
      user.profileBanner = result.banner;
      user.markModified('profileBanner');
      appearanceChanged = true;
    }
    if (req.body.bio !== undefined) {
      if (typeof req.body.bio !== 'string' || req.body.bio.length > 500) {
        return res.status(400).json({ success: false, message: 'Bio must be 500 characters or less.' });
      }
      user.bio = req.body.bio.trim();
    }
    if (req.body.hideWatching !== undefined) {
      if (typeof req.body.hideWatching !== 'boolean') return res.status(400).json({ success: false, message: 'Invalid hide setting.' });
      user.hideWatching = req.body.hideWatching;
    }

    if (req.body.password) {
      const pwProblem = passwordProblem(req.body.password, user.username, user.email);
      if (pwProblem) return fieldError(res, 400, 'password', 'PASSWORD_WEAK', pwProblem);
      if (!req.body.currentPassword) {
        return res.status(400).json({ success: false, message: 'Current password is required to change password' });
      }
      const isMatch = await user.matchPassword(req.body.currentPassword);
      if (!isMatch) {
        return res.status(401).json({ success: false, message: 'Current password is incorrect' });
      }
      user.password = req.body.password;
      user.tokenVersion = (user.tokenVersion || 0) + 1;
    }

    try {
      await user.save();
    } catch (saveError) {
      // Race: the handle was claimed between the check above and save.
      if (saveError?.code === 11000 && (saveError.keyPattern?.username || /username/i.test(saveError.message || ''))) {
        return fieldError(res, 409, 'username', 'USERNAME_TAKEN', 'This username is already taken. Please choose a different username.');
      }
      if (saveError?.name === 'ValidationError' && saveError.errors?.username) {
        return fieldError(res, 400, 'username', 'USERNAME_INVALID', 'Username must be 3-32 characters: letters, numbers, underscore (_) or hyphen (-) only, no spaces.');
      }
      throw saveError;
    }

    // Sync denormalized data in comments collection. Match snapshots by
    // user id as well as the old username, so snapshots left stale by a
    // direct database edit are healed by the next profile save too.
    // (Community posts/comments populate author by ObjectId, so they
    // always show the current username with no sync needed.)
    if (usernameChanged || avatarChanged || displayNameChanged || appearanceChanged) {
      try {
        const userId = String(user._id);
        const snapshot = { 'user.username': user.username, 'user.avatar': user.avatar, 'user.displayName': user.displayName, 'user.userFrame': user.userFrame, 'user.userTitle': user.userTitle };
        const comments = getSplitCollection('comments', 'realtimecomments');
        // Identified snapshots: match by user id (heals stale usernames).
        await comments.updateMany({ 'user.id': userId }, { $set: snapshot });
        // Legacy snapshots with no user id: match by the old username only,
        // so a recycled handle never rewrites another account's snapshots.
        await comments.updateMany(
          // ($in: [null, ''] also matches a missing user.id field)
          { 'user.username': oldUsername, 'user.id': { $in: [null, ''] } },
          { $set: snapshot }
        );

        const replySnapshot = { 'replies.$[elem].user.username': user.username, 'replies.$[elem].user.avatar': user.avatar, 'replies.$[elem].user.displayName': user.displayName, 'replies.$[elem].user.userFrame': user.userFrame, 'replies.$[elem].user.userTitle': user.userTitle };
        await comments.updateMany(
          { 'replies.user.id': userId },
          { $set: replySnapshot },
          { arrayFilters: [{ 'elem.user.id': userId }] }
        );
        await comments.updateMany(
          { 'replies.user.username': oldUsername },
          { $set: replySnapshot },
          { arrayFilters: [{ 'elem.user.username': oldUsername, 'elem.user.id': { $in: [null, ''] } }] }
        );

        await getSplitCollection('comments', 'realtimecomments').updateMany(
          { 'autoLikes.userId': userId },
          { $set: { 'autoLikes.$[elem].username': user.username } },
          { arrayFilters: [{ 'elem.userId': userId }] }
        );

        // Sync Global Live Chat messages
        await mongoose.connection.db.collection('globalchats').updateMany(
          { userId: String(user._id) },
          { $set: { username: user.username, avatar: user.avatar, displayName: user.displayName, userFrame: user.userFrame, userTitle: user.userTitle } }
        );
      } catch (updateErr) {
        console.error("Failed to sync profile updates to other collections:", updateErr);
      }
    }

    // Update user in online server (non-blocking)
    updateUserInOnlineServer({
      username: user.username,
      displayName: user.displayName,
      avatar: user.avatar,
      userFrame: user.userFrame,
      userTitle: user.userTitle,
      profileId: user.profileId
    });

    res.json({
      success: true,
      message: 'Profile updated successfully',
      user: user.toJSON(),
      ...(emailVerificationUrl ? { emailVerificationUrl } : {}),
      ...(req.body.password ? { token: generateToken(user._id, req.env, user.tokenVersion) } : {})
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Forgot Password - Generate Token
export const confirmEmailChange = async (req, res) => {
  if (typeof req.body.token !== 'string' || !/^[a-f0-9]{64}$/.test(req.body.token)) return res.status(400).json({ success: false, message: 'Invalid verification token.' });
  try {
    const token = crypto.createHash('sha256').update(req.body.token).digest('hex');
    const account = await User.findOne({ _id: req.user._id, emailChangeToken: token, emailChangeExpire: { $gt: new Date() } });
    if (!account?.pendingEmail) return res.status(400).json({ success: false, message: 'This link is invalid or expired.' });
    const user = await User.findOneAndUpdate({ _id: account._id, emailChangeToken: token, emailChangeExpire: { $gt: new Date() } }, { $set: { email: account.pendingEmail }, $unset: { pendingEmail: 1, emailChangeToken: 1, emailChangeExpire: 1 }, $inc: { tokenVersion: 1 } }, { new: true, runValidators: true });
    if (!user) return res.status(400).json({ success: false, message: 'This link has already been used.' });
    return res.json({ success: true, user: user.toJSON(), token: generateToken(user._id, req.env, user.tokenVersion) });
  } catch (error) { return res.status(error.code === 11000 ? 409 : 500).json({ success: false, message: error.code === 11000 ? 'This email is already registered.' : 'Email verification failed.' }); }
};

export const forgotPassword = async (req, res) => {
  try {
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const user = await User.findOne({ email });

    if (!user || user.isBot) {
      return res.json({ success: true, message: 'If this email is registered, a recovery link has been sent.' });
    }

    // Create reset token
    const resetToken = crypto.randomBytes(20).toString('hex');

    // Hash token and set to resetPasswordToken field
    user.resetPasswordToken = crypto
      .createHash('sha256')
      .update(resetToken)
      .digest('hex');

    // Set expire (1 hour)
    user.resetPasswordExpire = Date.now() + 3600000;

    await user.save();

    // Create reset URL
    // Strict frontend URL resolution to prevent Password Reset Poisoning (Host Header Injection)
    const frontendUrl = getFrontendUrl();
    const resetUrl = `${frontendUrl}/reset-password/${resetToken}`;
    if (process.env.LOCAL_PREVIEW === 'true' && process.env.NODE_ENV === 'development') return res.json({ success: true, message: 'Local preview recovery link generated.', resetUrl });

    const message = `You are receiving this email because you (or someone else) has requested the reset of a password. Please make a put request to: \n\n ${resetUrl}`;

    const htmlTemplate = `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <style>
          .email-container {
            max-width: 600px;
            margin: 0 auto;
            background-color: #0d0d0d;
            border: 1px solid #1a1a1a;
            border-radius: 24px;
            overflow: hidden;
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
            color: #ffffff;
          }
          .header {
            padding: 40px 20px;
            text-align: center;
            background: linear-gradient(to bottom, #1a1a1a, #0d0d0d);
          }
          .logo {
            font-size: 32px;
            font-weight: 900;
            letter-spacing: -1px;
            color: #ffffff;
            text-decoration: none;
          }
          .header {
            padding: 20px 20px 0 20px;
            text-align: center;
          }
          .content {
            padding: 20px 40px 40px 40px;
            text-align: center;
          }
          .title {
            font-size: 26px;
            font-weight: 700;
            color: #fff;
            margin: 0 0 15px 0;
            text-align: center;
          }
          .message {
            color: #888;
            font-size: 15px;
            margin-bottom: 25px;
            text-align: center;
          }
          .btn-container {
            text-align: center;
            margin: 40px 0;
          }
          .btn {
            background-color: #E50914;
            color: #ffffff !important;
            padding: 14px 32px;
            text-decoration: none;
            border-radius: 10px;
            font-weight: 500;
            font-size: 13px;
            letter-spacing: 0.5px;
            display: inline-block;
          }
          .footer {
            padding: 30px;
            background-color: #080808;
            text-align: center;
            border-top: 1px solid #1a1a1a;
          }
          .security-note {
            font-size: 12px;
            color: #444;
            margin-bottom: 20px;
            max-width: 400px;
            margin-left: auto;
            margin-right: auto;
          }
          .copyright {
            font-size: 11px;
            color: #333;
            text-transform: uppercase;
            letter-spacing: 2px;
          }
        </style>
      </head>
      <body style="background-color: #050505; padding: 40px 20px;">
        <div class="email-container">
          <div class="header">
            <img 
              src="${frontendUrl.includes('localhost') ? (process.env.SITE_URL || 'https://tenzora.top') : frontendUrl}/logo.png" 
              alt="TenZora" 
              height="150" 
              style="display: block; height: 150px; width: auto; margin: 0 auto;"
            >
          </div>
          <div class="content">
            <h1 class="title">Password Recovery</h1>
            <p class="message">
              We received a request to reset the password for your TenZora account. 
              If this was you, click the button below to choose a new password.
            </p>
            <div class="btn-container">
              <a href="REPLACE_WITH_RESET_URL" class="btn">Reset Password</a>
            </div>
            <p style="text-align: center; font-size: 13px; color: #555;">
              This link will expire in 60 minutes for security reasons.
            </p>
          </div>
          <div class="footer">
            <p class="security-note">
              If you did not request this email, please ignore it or contact support if you have concerns. 
              Never share this link with anyone.
            </p>
            <p class="copyright">&copy; 2026 TENZORA.ONLINE &bull; PREMIUM STREAMING</p>
          </div>
        </div>
      </body>
      </html>
    `;
    const html = htmlTemplate.replace('REPLACE_WITH_RESET_URL', encodeURI(resetUrl));

    try {
      await sendEmail({
        email: user.email,
        subject: 'TenZora - Password Reset Request',
        message,
        html
      });

      res.json({
        success: true,
        message: 'If this email is registered, a recovery link has been sent.'
      });
    } catch (err) {
      console.error("EMAIL SEND ERROR:", err);
      user.resetPasswordToken = undefined;
      user.resetPasswordExpire = undefined;
      await user.save();

      const notConfigured = err.code === 'EMAIL_NOT_CONFIGURED';
      return res.status(notConfigured ? 503 : 502).json({
        success: false,
        message: notConfigured
          ? 'Password recovery is temporarily unavailable. Resend email delivery is not configured.'
          : 'Password recovery email could not be sent. Check the Resend configuration and backend logs.'
      });
    }

  } catch (error) {
    console.error("FORGOT PASSWORD ERROR:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Reset Password - Verify Token & Update
export const resetPassword = async (req, res) => {
  try {
    const { password } = req.body;
    const { token } = req.params;
    const pwProblem = passwordProblem(password);
    if (pwProblem) return fieldError(res, 400, 'password', 'PASSWORD_WEAK', pwProblem);

    // Get hashed token
    const resetPasswordToken = crypto
      .createHash('sha256')
      .update(token)
      .digest('hex');

    const user = await User.findOne({
      resetPasswordToken,
      resetPasswordExpire: { $gt: Date.now() },
    });

    if (!user) {
      return res.status(400).json({ success: false, message: 'Invalid or expired reset token' });
    }

    // Set new password
    user.password = password;
    user.tokenVersion = (user.tokenVersion || 0) + 1;
    user.resetPasswordToken = undefined;
    user.resetPasswordExpire = undefined;

    await user.save();

    res.json({
      success: true,
      message: 'Password updated successfully'
    });

  } catch (error) {
    console.error("RESET PASSWORD ERROR:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// ---- OAuth sign-in (AniList / Discord / MyAnimeList) + email magic link ----
// AniList account LINKING (Settings) keeps its original flow below; this
// section adds sign-in for all three providers plus magic links. Every
// provider is env-gated: without its client id/secret the start endpoint
// answers a clear not-configured error and nothing else changes. Sessions
// are handed to the SPA in the URL fragment (#<provider>_token=<jwt>),
// because the backend cookie is cross-site (workers.dev) and the SPA
// session lives in localStorage; the fragment is captured and cleaned on
// init in authStore, and fragments never reach server logs.
export const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
export const MAGIC_LINK_TTL_MS = 15 * 60 * 1000;
const MAGIC_RESEND_COOLDOWN_MS = 60 * 1000;
export const OAUTH_PROVIDERS = {
  anilist: { label: 'AniList', idField: 'anilist.id' },
  discord: { label: 'Discord', idField: 'discord.id' },
  mal: { label: 'MyAnimeList', idField: 'mal.id' },
};

const envFirst = (env, names) => {
  for (const name of names) {
    const value = env?.[name] || process.env[name];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
};

export function getProviderConfig(provider, env = {}) {
  if (provider === 'anilist') {
    const clientId = envFirst(env, ['ANILIST_CLIENT_ID']);
    const clientSecret = envFirst(env, ['ANILIST_CLIENT_SECRET']);
    const redirectUri = envFirst(env, ['ANILIST_REDIRECT_URI']);
    // ANILIST_OAUTH_ENABLED=false gates AniList sign-in/connect with a
    // clear in-site message while the AniList developer app is invalid
    // (authorize answers invalid_client); flip it back after fixing the
    // app credentials in the dashboard.
    const enabled = envFirst(env, ['ANILIST_OAUTH_ENABLED']).toLowerCase() !== 'false';
    return { clientId, clientSecret, redirectUri, configured: enabled && Boolean(clientId && clientSecret && redirectUri) };
  }
  if (provider === 'discord') {
    const clientId = envFirst(env, ['DISCORD_CLIENT_ID']);
    const clientSecret = envFirst(env, ['DISCORD_CLIENT_SECRET']);
    const redirectUri = envFirst(env, ['DISCORD_REDIRECT_URI'])
      || 'https://tenzora-backend.rafsan3821.workers.dev/auth/discord/callback';
    return { clientId, clientSecret, redirectUri, configured: Boolean(clientId && clientSecret) };
  }
  if (provider === 'mal') {
    const clientId = envFirst(env, ['MAL_CLIENT_ID', 'MYANIMELIST_CLIENT_ID']);
    const clientSecret = envFirst(env, ['MAL_CLIENT_SECRET', 'MYANIMELIST_CLIENT_SECRET']);
    const redirectUri = envFirst(env, ['MAL_REDIRECT_URI', 'MYANIMELIST_REDIRECT_URI'])
      || 'https://tenzora-backend.rafsan3821.workers.dev/auth/mal/callback';
    return { clientId, clientSecret, redirectUri, configured: Boolean(clientId && clientSecret) };
  }
  return { clientId: '', clientSecret: '', redirectUri: '', configured: false };
}

export function buildAuthorizeUrl(provider, { clientId, redirectUri, state, codeChallenge }) {
  const params = new URLSearchParams();
  if (provider === 'anilist') {
    // Implicit grant on purpose: AniList manually blocks Cloudflare
    // Workers egress IPs (403 "You have been manually blocked"), so a
    // server-side code exchange from this Worker can never succeed.
    // The token returns in the redirect fragment and the browser
    // (residential IP) talks to AniList directly; see anilistCallback
    // bridge + completeAnilist below.
    params.set('client_id', clientId);
    params.set('redirect_uri', redirectUri);
    params.set('response_type', 'token');
    params.set('state', state);
    return `https://anilist.co/api/v2/oauth/authorize?${params}`;
  }
  if (provider === 'discord') {
    params.set('client_id', clientId);
    params.set('response_type', 'code');
    params.set('redirect_uri', redirectUri);
    params.set('scope', 'identify email');
    params.set('state', state);
    return `https://discord.com/oauth2/authorize?${params}`;
  }
  if (provider === 'mal') {
    // MyAnimeList requires PKCE; only the "plain" method is supported.
    params.set('response_type', 'code');
    params.set('client_id', clientId);
    params.set('redirect_uri', redirectUri);
    params.set('code_challenge', codeChallenge);
    params.set('code_challenge_method', 'plain');
    params.set('state', state);
    return `https://myanimelist.net/v1/oauth2/authorize?${params}`;
  }
  return '';
}

export const hashLoginToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

export function sanitizeUsernameBase(rawName, fallback = 'user') {
  const cleaned = String(rawName || '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^[_-]+|[_-]+$/g, '')
    .slice(0, 24)
    .replace(/[_-]+$/g, '');
  if (cleaned.length >= 3) return cleaned;
  const fb = String(fallback || 'user').toLowerCase().replace(/[^a-z0-9_-]+/g, '').slice(0, 24);
  const joined = `${fb}${cleaned}`.slice(0, 24);
  return joined.length >= 3 ? joined : 'tzuser';
}

export async function resolveUniqueUsername(base, usernameExists) {
  let candidate = base;
  let counter = 2;
  while (await usernameExists(candidate)) {
    candidate = `${base.slice(0, 32 - String(counter).length)}${counter}`;
    counter += 1;
  }
  return candidate;
}

export const syntheticProviderEmail = (provider, providerId) =>
  `${provider}-${providerId}@${provider}.tenzora.local`;

export const isSyntheticEmail = (email) => /@(?:anilist|discord|mal)\.tenzora\.local$/i.test(String(email || ''));

// Provider connection status for Settings (never includes tokens).
export function connectionStatus(user) {
  const email = String(user?.email || '');
  const synthetic = isSyntheticEmail(email);
  return {
    google: {
      connected: Boolean(user?.google?.id) || /@gmail\.com$/i.test(email),
      email: user?.google?.email || (/@gmail\.com$/i.test(email) ? email : null),
    },
    discord: { connected: Boolean(user?.discord?.id), username: user?.discord?.username || null },
    anilist: { connected: Boolean(user?.anilist?.id), username: user?.anilist?.username || null },
    mal: { connected: Boolean(user?.mal?.id), username: user?.mal?.username || null },
    email: {
      address: synthetic ? null : email,
      verified: !synthetic && user?.emailVerifiedAt !== null,
      synthetic,
    },
  };
}

// Sign-in methods that would remain if `excluding` were disconnected.
// A real, verified (or grandfathered) email counts once for both password
// and magic-link sign-in; synthetic provider emails never count.
export function countLoginMethods(user, excluding = null) {
  const methods = [];
  if (user?.google?.id) methods.push('google');
  if (user?.discord?.id) methods.push('discord');
  if (user?.anilist?.id) methods.push('anilist');
  if (user?.mal?.id) methods.push('mal');
  if (user?.email && !isSyntheticEmail(user.email) && user.emailVerifiedAt !== null) methods.push('email');
  return methods.filter((method) => method !== excluding).length;
}

// Exchange the code and fetch the provider profile. Returns a normalised
// { id, username, displayName, avatar, email, emailVerified, accessToken }.
async function fetchProviderProfile(provider, config, code, codeVerifier) {
  if (provider === 'anilist') {
    const tokenResponse = await axios.post('https://anilist.co/api/v2/oauth/token', {
      grant_type: 'authorization_code',
      client_id: config.clientId,
      client_secret: config.clientSecret,
      redirect_uri: config.redirectUri,
      code,
    }, { headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, timeout: 15000 });
    const accessToken = tokenResponse.data.access_token;
    const userResponse = await axios.post('https://graphql.anilist.co', {
      query: 'query { Viewer { id name avatar { large } } }',
    }, { headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json', 'Content-Type': 'application/json' }, timeout: 15000 });
    const viewer = userResponse.data?.data?.Viewer;
    if (!viewer?.id) throw new Error('AniList profile missing');
    return {
      id: viewer.id, username: viewer.name, displayName: viewer.name,
      avatar: viewer.avatar?.large || '', email: '', emailVerified: false, accessToken,
    };
  }
  if (provider === 'discord') {
    const tokenResponse = await axios.post('https://discord.com/api/oauth2/token', new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: config.redirectUri,
      client_id: config.clientId,
      client_secret: config.clientSecret,
    }), { headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, timeout: 15000 });
    const accessToken = tokenResponse.data.access_token;
    const userResponse = await axios.get('https://discord.com/api/users/@me', {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' }, timeout: 15000,
    });
    const me = userResponse.data;
    if (!me?.id) throw new Error('Discord profile missing');
    return {
      id: String(me.id),
      username: me.username,
      displayName: me.global_name || me.username,
      avatar: me.avatar ? `https://cdn.discordapp.com/avatars/${me.id}/${me.avatar}.png?size=256` : '',
      email: typeof me.email === 'string' ? me.email.trim().toLowerCase() : '',
      emailVerified: me.verified === true,
      accessToken,
    };
  }
  // mal
  const tokenResponse = await axios.post('https://myanimelist.net/v1/oauth2/token', new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    grant_type: 'authorization_code',
    code,
    redirect_uri: config.redirectUri,
    code_verifier: codeVerifier || '',
  }), { headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, timeout: 15000 });
  const accessToken = tokenResponse.data.access_token;
  const userResponse = await axios.get('https://api.myanimelist.net/v2/users/@me', {
    params: { fields: 'id,name,picture' },
    headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' }, timeout: 15000,
  });
  const me = userResponse.data;
  if (!me?.id) throw new Error('MyAnimeList profile missing');
  return {
    id: me.id, username: me.name, displayName: me.name,
    avatar: typeof me.picture === 'string' ? me.picture : '',
    email: '', emailVerified: false, accessToken,
  };
}

// Find-or-create the TenZora account for a provider profile. Existing
// provider id wins; a verified provider email links to the existing email
// account; otherwise a new account is created (synthetic email when the
// provider gives none). Returns null when the matched account is a bot.
async function resolveProviderUser(provider, profile) {
  const idField = OAUTH_PROVIDERS[provider].idField;
  let user = await User.findOne({ [idField]: profile.id });
  if (!user && profile.email && profile.emailVerified) {
    user = await User.findOne({ email: profile.email });
  }
  if (user) {
    if (user.isBot) return null;
    user[provider] = { id: profile.id, username: profile.username, accessToken: profile.accessToken };
    if (!user.avatar && profile.avatar) user.avatar = profile.avatar;
    if (profile.email && profile.emailVerified && user.emailVerifiedAt === null) {
      user.emailVerifiedAt = new Date();
      user.emailVerifyTokenHash = undefined;
      user.emailVerifyExpire = undefined;
    }
    user.lastActive = new Date();
    ensureDemoLabel(user);
    await user.save();
    return user;
  }

  const email = (profile.email && profile.emailVerified)
    ? profile.email
    : syntheticProviderEmail(provider, profile.id);
  const base = sanitizeUsernameBase(profile.username, provider);
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const username = await resolveUniqueUsername(
      attempt === 0 ? base : `${base}${crypto.randomBytes(2).toString('hex')}`,
      (candidate) => User.exists({ username: candidate }),
    );
    try {
      return await User.create({
        username,
        profileId: crypto.randomBytes(4).toString('hex'),
        email,
        password: crypto.randomBytes(32).toString('hex'),
        displayName: profile.displayName || username,
        avatar: profile.avatar || '',
        role: 'user',
        emailVerifiedAt: new Date(),
        lastActive: new Date(),
        [provider]: { id: profile.id, username: profile.username, accessToken: profile.accessToken },
      });
    } catch (error) {
      if (error?.code !== 11000) throw error;
      // Lost a race: same provider account or email now exists -> sign in
      // as that account; a username race just retries with a new suffix.
      const raced = await User.findOne({ $or: [{ [idField]: profile.id }, { email }] });
      if (raced) return raced.isBot ? null : raced;
    }
  }
  throw new Error('Could not create account');
}

const redirectWithSession = async (req, res, user, fragmentKey) => {
  const frontendUrl = getFrontendUrl();
  const manaClaim = await claimDailyMana(user._id).catch(() => null);
  if (manaClaim) user.mana = manaClaim.mana;
  const token = generateToken(user._id, req.env, user.tokenVersion);
  setSessionCookie(res, token);
  res.setHeader('Cache-Control', 'no-store');
  return res.redirect(302, `${frontendUrl}/home#${fragmentKey}=${encodeURIComponent(token)}`);
};

// @desc    Start OAuth sign-in (public; Turnstile + rate limit on the route)
export const startProviderLogin = (provider) => async (req, res) => {
  try {
    const config = getProviderConfig(provider, req.env);
    if (!config.configured) {
      const label = OAUTH_PROVIDERS[provider].label;
      return res.status(provider === 'anilist' ? 500 : 503).json({
        success: false,
        code: 'PROVIDER_NOT_CONFIGURED',
        message: `${label} sign-in is not configured yet. Please use Google or email for now.`,
      });
    }
    const state = crypto.randomBytes(32).toString('hex');
    const codeVerifier = provider === 'mal' ? crypto.randomBytes(48).toString('base64url') : null;
    await LoginToken.create({
      kind: 'oauth_state',
      provider,
      tokenHash: hashLoginToken(state),
      codeVerifier,
      expiresAt: new Date(Date.now() + OAUTH_STATE_TTL_MS),
    });
    const url = buildAuthorizeUrl(provider, {
      clientId: config.clientId,
      redirectUri: config.redirectUri,
      state,
      codeChallenge: codeVerifier,
    });
    return res.json({ success: true, url, state });
  } catch (error) {
    console.error(`START ${provider.toUpperCase()} LOGIN ERROR:`, error.message);
    return res.status(500).json({ success: false, message: 'Sign-in could not be started. Please try again.' });
  }
};

// Shared OAuth sign-in callback (AniList linking is handled separately in
// anilistCallback before this runs).
async function handleProviderLoginCallback(req, res, provider, code, state) {
  const frontendUrl = getFrontendUrl();
  const fail = (suffix) => res.redirect(302, `${frontendUrl}/home?error=${provider}_${suffix}`);
  try {
    const config = getProviderConfig(provider, req.env);
    if (!config.configured) return fail('not_configured');
    const stateDoc = await LoginToken.findOneAndDelete({
      kind: 'oauth_state',
      provider,
      tokenHash: hashLoginToken(state),
      expiresAt: { $gt: new Date() },
    });
    if (!stateDoc) return fail('invalid_state');
    const profile = await fetchProviderProfile(provider, config, code, stateDoc.codeVerifier);
    if (stateDoc.userId) {
      // Settings link flow: attach the provider to the signed-in account.
      const settingsFail = (suffix) => res.redirect(302, `${frontendUrl}/settings?error=${provider}_${suffix}`);
      const owner = await User.findById(stateDoc.userId);
      if (!owner || owner.isBot) return settingsFail('link_failed');
      const idField = OAUTH_PROVIDERS[provider].idField;
      const linkedElsewhere = await User.findOne({ [idField]: profile.id, _id: { $ne: owner._id } });
      if (linkedElsewhere) return settingsFail('already_linked');
      owner[provider] = { id: profile.id, username: profile.username, accessToken: profile.accessToken };
      if (!owner.avatar && profile.avatar) owner.avatar = profile.avatar;
      owner.lastActive = new Date();
      ensureDemoLabel(owner);
      await owner.save();
      setSessionCookie(res, generateToken(owner._id, req.env, owner.tokenVersion));
      res.setHeader('Cache-Control', 'no-store');
      return res.redirect(302, `${frontendUrl}/settings?success=${provider}_connected`);
    }
    const user = await resolveProviderUser(provider, profile);
    if (!user) return fail('blocked');
    return redirectWithSession(req, res, user, `${provider}_token`);
  } catch (error) {
    console.error(`${provider.toUpperCase()} LOGIN CALLBACK ERROR:`, error.response?.data?.error || error.message);
    return fail('exchange_failed');
  }
}

export const providerLoginCallback = (provider) => async (req, res) => {
  const { code, state } = req.query;
  if (typeof code !== 'string' || typeof state !== 'string' || !code || !state) {
    return res.redirect(302, `${getFrontendUrl()}/home?error=${provider}_auth_failed`);
  }
  return handleProviderLoginCallback(req, res, provider, code, state);
};

// @desc    Start linking a provider to the signed-in account (Settings)
export const startProviderConnect = (provider) => async (req, res) => {
  try {
    const config = getProviderConfig(provider, req.env);
    if (!config.configured) {
      const label = OAUTH_PROVIDERS[provider].label;
      return res.status(503).json({
        success: false,
        code: 'PROVIDER_NOT_CONFIGURED',
        message: `${label} connection is not set up yet. Please try again later.`,
      });
    }
    const state = crypto.randomBytes(32).toString('hex');
    const codeVerifier = provider === 'mal' ? crypto.randomBytes(48).toString('base64url') : null;
    await LoginToken.create({
      kind: 'oauth_state',
      provider,
      tokenHash: hashLoginToken(state),
      codeVerifier,
      userId: String(req.user._id || req.user.id),
      expiresAt: new Date(Date.now() + OAUTH_STATE_TTL_MS),
    });
    const url = buildAuthorizeUrl(provider, {
      clientId: config.clientId,
      redirectUri: config.redirectUri,
      state,
      codeChallenge: codeVerifier,
    });
    return res.json({ success: true, url });
  } catch (error) {
    console.error(`START ${provider.toUpperCase()} CONNECT ERROR:`, error.message);
    return res.status(500).json({ success: false, message: 'Connection could not be started. Please try again.' });
  }
};

// @desc    Disconnect a provider (Settings). The last remaining sign-in
// method can never be removed.
export const disconnectProvider = (provider) => async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    if (countLoginMethods(user, provider) < 1) {
      return res.status(409).json({
        success: false,
        code: 'LAST_LOGIN_METHOD',
        message: 'This is your only sign-in method. Connect another account or add a verified email first, then disconnect.',
      });
    }
    user[provider] = undefined;
    await user.save();
    return res.json({ success: true, message: 'Disconnected.', connections: connectionStatus(user) });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Link a Google account to the signed-in account (Settings)
export const connectGoogle = async (req, res) => {
  try {
    const { token } = req.body || {};
    if (!token) return res.status(400).json({ success: false, message: 'Google token is missing' });
    const clientId = req.env?.GOOGLE_CLIENT_ID || process.env.GOOGLE_CLIENT_ID;
    if (!clientId) return res.status(500).json({ success: false, message: 'Google Client ID not configured on server' });
    const googleResponse = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(token)}`, { signal: AbortSignal.timeout(15000) });
    if (!googleResponse.ok) return res.status(400).json({ success: false, message: 'Invalid Google token' });
    const payload = await googleResponse.json();
    const validAuds = [req.env?.VITE_GOOGLE_CLIENT_ID, req.env?.GOOGLE_CLIENT_ID, process.env.VITE_GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_ID].filter(Boolean);
    if (!validAuds.includes(payload.aud)) return res.status(401).json({ success: false, message: 'Token audience mismatch' });
    if (payload.email_verified !== true && payload.email_verified !== 'true') {
      return res.status(401).json({ success: false, message: 'A verified Google email is required.' });
    }
    const user = await User.findById(req.user.id);
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    const linkedElsewhere = await User.findOne({ 'google.id': String(payload.sub), _id: { $ne: user._id } });
    if (linkedElsewhere) {
      return res.status(409).json({ success: false, code: 'ALREADY_LINKED', message: 'That Google account is already connected to another TenZora account.' });
    }
    user.google = { id: String(payload.sub), email: payload.email.trim().toLowerCase() };
    await user.save();
    return res.json({ success: true, message: 'Google connected.', connections: connectionStatus(user) });
  } catch (error) {
    console.error('CONNECT GOOGLE ERROR:', error.message);
    return res.status(500).json({ success: false, message: 'Google connection failed. Please try again.' });
  }
};

// @desc    Request an email magic sign-in link (public; Turnstile + rate
// limit on the route). Always the same response, so it cannot be used to
// check whether an email has an account.
export const requestMagicLink = async (req, res) => {
  const generic = {
    success: true,
    message: 'If that email can sign in to TenZora, a sign-in link is on its way. Check your inbox and spam folder — the link works for 15 minutes.',
  };
  try {
    if (!envFirst(req.env, ['RESEND_API_KEY']) || !(envFirst(req.env, ['RESEND_FROM']) || envFirst(req.env, ['EMAIL_FROM']))) {
      return res.status(503).json({ success: false, code: 'PROVIDER_NOT_CONFIGURED', message: 'Email sign-in links are not configured yet. Please use Google or your password for now.' });
    }
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return res.json(generic);
    // One live link per email; a fresh request inside the cooldown keeps
    // the existing link instead of sending another email.
    const existing = await LoginToken.findOne({ kind: 'magic', email, expiresAt: { $gt: new Date() } });
    if (existing && Date.now() - new Date(existing.createdAt).getTime() < MAGIC_RESEND_COOLDOWN_MS) {
      return res.json(generic);
    }
    await LoginToken.deleteMany({ kind: 'magic', email });
    const token = crypto.randomBytes(32).toString('hex');
    await LoginToken.create({
      kind: 'magic',
      email,
      tokenHash: hashLoginToken(token),
      expiresAt: new Date(Date.now() + MAGIC_LINK_TTL_MS),
    });
    const link = `${getFrontendUrl()}/home#magic_link=${token}`;
    try {
      await sendEmail({
        email,
        subject: 'TenZora - Your sign-in link',
        message: `Click this link within 15 minutes to sign in to TenZora:\n\n${link}\n\nIf you did not request this, ignore this email. Never share the link.`,
        html: `<div style="font-family:sans-serif;max-width:520px;margin:auto;background:#0d0d0d;color:#fff;border-radius:16px;padding:32px"><h1 style="font-size:22px">Sign in to TenZora</h1><p style="color:#aaa">Click the button within 15 minutes to sign in. The link works once.</p><p style="text-align:center;margin:28px 0"><a href="${link}" style="background:#E50914;color:#fff;padding:13px 30px;border-radius:10px;text-decoration:none;font-weight:700">Sign in</a></p><p style="color:#666;font-size:12px">If you did not request this, ignore this email. Never share this link.</p></div>`,
      });
    } catch (mailError) {
      // Do not claim a link is on its way when delivery failed (the
      // 2027-01-02 sender outage hid behind this generic success).
      // This reveals nothing about whether the email has an account:
      // a link is attempted for every address.
      console.error('MAGIC LINK EMAIL ERROR:', mailError.message);
      await LoginToken.deleteMany({ kind: 'magic', email });
      return res.status(503).json({ success: false, code: 'EMAIL_SEND_FAILED', message: 'We could not send the sign-in link right now. Please try again in a few minutes, or sign in with Google or your password.' });
    }
    return res.json(generic);
  } catch (error) {
    console.error('MAGIC LINK REQUEST ERROR:', error.message);
    return res.json(generic);
  }
};

async function consumeMagicLink(token) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return null;
  const doc = await LoginToken.findOneAndDelete({
    kind: 'magic',
    tokenHash: hashLoginToken(token),
    expiresAt: { $gt: new Date() },
  });
  if (!doc?.email) return null;
  let user = await User.findOne({ email: doc.email });
  if (user) {
    if (user.isBot) return null;
    // The link proves inbox ownership, so a pending verification completes.
    if (user.emailVerifiedAt === null) {
      user.emailVerifiedAt = new Date();
      user.emailVerifyTokenHash = undefined;
      user.emailVerifyExpire = undefined;
    }
    user.lastActive = new Date();
    ensureDemoLabel(user);
    await user.save();
    return user;
  }
  const base = sanitizeUsernameBase(doc.email.split('@')[0], 'user');
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const username = await resolveUniqueUsername(
      attempt === 0 ? base : `${base}${crypto.randomBytes(2).toString('hex')}`,
      (candidate) => User.exists({ username: candidate }),
    );
    try {
      return await User.create({
        username,
        profileId: crypto.randomBytes(4).toString('hex'),
        email: doc.email,
        password: crypto.randomBytes(32).toString('hex'),
        displayName: username,
        avatar: '',
        role: 'user',
        emailVerifiedAt: new Date(),
        lastActive: new Date(),
      });
    } catch (error) {
      if (error?.code !== 11000) throw error;
      const raced = await User.findOne({ email: doc.email });
      if (raced) return raced.isBot ? null : raced;
    }
  }
  return null;
}

// @desc    Verify a magic link from the SPA (token in body, so email link
// scanners prefetching GET URLs cannot consume it)
export const verifyMagicLink = async (req, res) => {
  try {
    const user = await consumeMagicLink(req.body?.token);
    if (!user) {
      return res.status(400).json({ success: false, code: 'MAGIC_LINK_INVALID', message: 'This sign-in link has expired or was already used. Request a new one.' });
    }
    const manaClaim = await claimDailyMana(user._id).catch(() => null);
    if (manaClaim) user.mana = manaClaim.mana;
    const token = generateToken(user._id, req.env, user.tokenVersion);
    setSessionCookie(res, token);
    return res.json({ success: true, message: 'Signed in with email link.', token, user: publicUser(user) });
  } catch (error) {
    console.error('MAGIC LINK VERIFY ERROR:', error.message);
    return res.status(500).json({ success: false, message: 'Sign-in failed. Please try again.' });
  }
};

// @desc    Verify a magic link opened directly (redirects with the session
// in the fragment, same as the OAuth callbacks)
export const verifyMagicLinkRedirect = async (req, res) => {
  try {
    const user = await consumeMagicLink(req.query?.token);
    if (!user) return res.redirect(302, `${getFrontendUrl()}/home?error=magic_invalid`);
    return redirectWithSession(req, res, user, 'magic_token');
  } catch (error) {
    console.error('MAGIC LINK VERIFY ERROR:', error.message);
    return res.redirect(302, `${getFrontendUrl()}/home?error=magic_failed`);
  }
};

// @desc    Connect AniList Account (Redirect)
export const connectAnilist = async (req, res) => {
  try {
    const userId = req.user._id;

    const config = getProviderConfig('anilist', req.env);
    const clientId = config.clientId;
    const redirectUri = config.redirectUri;

    if (!config.configured) {
      return res.status(503).json({
        success: false,
        code: 'PROVIDER_NOT_CONFIGURED',
        message: 'AniList connection is not set up yet. Please try again later.',
      });
    }

    const state = crypto.randomBytes(32).toString('hex');
    await User.updateOne({ _id: userId }, { $set: { anilistOAuthState: crypto.createHash('sha256').update(state).digest('hex'), anilistOAuthExpire: new Date(Date.now() + 10 * 60 * 1000) } });
    const authUrl = buildAuthorizeUrl('anilist', { clientId, redirectUri, state });
    res.json({ success: true, url: authUrl, state });
  } catch (error) {
    console.error("CONNECT ANILIST ERROR:", error);
    res.status(500).send('Authentication failed');
  }
};

// @desc    AniList Callback (Receive Code)
export const anilistCallback = async (req, res) => {
  const { code, state } = req.query;
  const clientId = process.env.ANILIST_CLIENT_ID;
  const clientSecret = process.env.ANILIST_CLIENT_SECRET;
  const redirectUri = process.env.ANILIST_REDIRECT_URI;

  const frontendUrl = getFrontendUrl();

  if (typeof code !== 'string' || !code) {
    // Implicit-grant return: the access token is in the URL fragment,
    // which never reaches this server. Serve a tiny bridge page that
    // forwards the fragment to the SPA, where the browser fetches the
    // AniList Viewer profile and completes via /auth/anilist/complete*.
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'unsafe-inline'");
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(`<!doctype html><title>Connecting AniList…</title><body style="background:#050505;color:#fff;font-family:sans-serif;display:grid;place-items:center;height:100vh;margin:0"><p>Connecting AniList…</p><script>
      var h = new URLSearchParams(location.hash.replace(/^#/, ''));
      var token = h.get('access_token');
      var st = h.get('state') || new URLSearchParams(location.search).get('state') || '';
      if (token) {
        location.replace(${JSON.stringify(frontendUrl)} + '/home#anilist_access_token=' + encodeURIComponent(token) + (st ? '&anilist_state=' + encodeURIComponent(st) : ''));
      } else {
        location.replace(${JSON.stringify(frontendUrl)} + '/settings?error=anilist_auth_failed');
      }
    </script></body>`);
  }
  if (typeof state !== 'string' || !state) {
    return res.redirect(302, `${frontendUrl}/home?error=anilist_auth_failed`);
  }

  try {
    const linkingUser = await User.findOneAndUpdate({ anilistOAuthState: crypto.createHash('sha256').update(state).digest('hex'), anilistOAuthExpire: { $gt: new Date() } }, { $unset: { anilistOAuthState: 1, anilistOAuthExpire: 1 } }, { new: true });
    // No linking account matched: this is a sign-in attempt (its state lives
    // in LoginToken), handled by the shared provider login callback.
    if (!linkingUser) return handleProviderLoginCallback(req, res, 'anilist', code, state);
    const userId = linkingUser._id;
    // 1. Exchange code for token
    const tokenResponse = await axios.post('https://anilist.co/api/v2/oauth/token', {
      grant_type: 'authorization_code',
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      code: code,
    }, {
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json'
      }
    });


    const { access_token } = tokenResponse.data;

    // 2. Get AniList user info
    const userResponse = await axios.post('https://graphql.anilist.co', {
      query: `
        query {
          Viewer {
            id
            name
            avatar {
              large
            }
          }
        }
      `
    }, {
      headers: {
        Authorization: `Bearer ${access_token}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      }
    });

    const anilistUser = userResponse.data.data.Viewer;

    // 3. Get old user to sync comments if avatar changes
    const oldUser = await User.findById(userId);
    const newAvatar = anilistUser.avatar?.large || undefined;

    await User.findByIdAndUpdate(userId, {
      avatar: newAvatar,
      anilist: {
        id: anilistUser.id,
        username: anilistUser.name,
        accessToken: access_token
      }
    });

    // Get updated user data
    const updatedUser = await User.findById(userId);

    if (oldUser && (newAvatar || updatedUser.displayName)) {
      try {
        await getSplitCollection('comments', 'realtimecomments').updateMany(
          { 'user.username': oldUser.username },
          { $set: { 'user.avatar': newAvatar || oldUser.avatar, 'user.displayName': updatedUser.displayName || oldUser.displayName } }
        );
        await getSplitCollection('comments', 'realtimecomments').updateMany(
          { 'replies.user.username': oldUser.username },
          { $set: { 'replies.$[elem].user.avatar': newAvatar || oldUser.avatar, 'replies.$[elem].user.displayName': updatedUser.displayName || oldUser.displayName } },
          { arrayFilters: [{ 'elem.user.username': oldUser.username }] }
        );
      } catch (err) {
        console.error("Failed to sync comments avatar on AniList connect:", err);
      }
    }





    // Update user in online server (non-blocking)
    updateUserInOnlineServer({
      username: updatedUser.username,
      displayName: updatedUser.displayName,
      avatar: newAvatar || updatedUser.avatar,
      profileId: updatedUser.profileId
    });

    // 4. Redirect back to frontend
    setSessionCookie(res, generateToken(updatedUser._id, req.env, updatedUser.tokenVersion));
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(302, `${frontendUrl}/settings?success=anilist_connected`);
  } catch (error) {
    console.error("ANILIST CALLBACK ERROR:", error.response?.data || error.message);
    res.redirect(302, `${frontendUrl}/settings?error=anilist_exchange_failed`);
  }
};


// AniList implicit-grant completion. The browser fetched the Viewer
// profile itself (AniList blocks this Worker's egress IP), so the
// profile arrives with the token. The JWT payload is sanity-checked
// (expiry, subject == viewer id when present); the single-use state
// ties the return to the account that started the flow.
export function validateAnilistBrowserProfile(body = {}) {
  const accessToken = typeof body.accessToken === 'string' ? body.accessToken.trim() : '';
  const viewer = body.viewer || {};
  const id = Number(viewer.id);
  const username = typeof viewer.name === 'string' ? viewer.name.trim().slice(0, 64) : '';
  const avatarRaw = viewer.avatar?.large;
  const avatar = typeof avatarRaw === 'string' && /^https:\/\//.test(avatarRaw) ? avatarRaw.slice(0, 500) : '';
  if (!accessToken || accessToken.length < 20 || accessToken.length > 4000) return null;
  if (!Number.isInteger(id) || id <= 0 || !username) return null;
  const parts = accessToken.split('.');
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    if (payload.exp && Number(payload.exp) * 1000 < Date.now()) return null;
    const sub = Number(payload.sub);
    if (Number.isInteger(sub) && sub > 0 && sub !== id) return null;
  } catch { return null; }
  return { id, username, displayName: username, avatar, email: '', emailVerified: false, accessToken };
}

// @desc    Complete AniList linking from the browser implicit flow
export const completeAnilist = async (req, res) => {
  try {
    const profile = validateAnilistBrowserProfile(req.body);
    const state = typeof req.body?.state === 'string' ? req.body.state : '';
    if (!profile || !state) return res.status(400).json({ success: false, message: 'AniList connection could not be completed. Please try again.' });
    const user = await User.findOneAndUpdate(
      { _id: req.user._id, anilistOAuthState: hashLoginToken(state), anilistOAuthExpire: { $gt: new Date() } },
      { $unset: { anilistOAuthState: 1, anilistOAuthExpire: 1 } },
      { new: true },
    );
    if (!user) return res.status(400).json({ success: false, message: 'AniList connection expired. Please try again.' });
    const linkedElsewhere = await User.findOne({ 'anilist.id': profile.id, _id: { $ne: user._id } });
    if (linkedElsewhere) return res.status(409).json({ success: false, code: 'ALREADY_LINKED', message: 'That AniList account is already connected to another TenZora account.' });
    user.anilist = { id: profile.id, username: profile.username, accessToken: profile.accessToken };
    if (profile.avatar) user.avatar = profile.avatar;
    user.lastActive = new Date();
    await user.save();
    return res.json({ success: true, message: 'AniList connected successfully.', connections: connectionStatus(user) });
  } catch (error) {
    console.error('COMPLETE ANILIST ERROR:', error.message);
    return res.status(500).json({ success: false, message: 'AniList connection could not be completed. Please try again.' });
  }
};

// @desc    Complete AniList sign-in from the browser implicit flow
export const completeAnilistLogin = async (req, res) => {
  try {
    const profile = validateAnilistBrowserProfile(req.body);
    const state = typeof req.body?.state === 'string' ? req.body.state : '';
    if (!profile || !state) return res.status(400).json({ success: false, message: 'AniList sign-in could not be completed. Please try again.' });
    const stateDoc = await LoginToken.findOneAndDelete({
      kind: 'oauth_state', provider: 'anilist',
      tokenHash: hashLoginToken(state), expiresAt: { $gt: new Date() },
    });
    if (!stateDoc || stateDoc.userId) return res.status(400).json({ success: false, message: 'AniList sign-in expired. Please try again.' });
    const user = await resolveProviderUser('anilist', profile);
    if (!user) return res.status(403).json({ success: false, message: 'This account cannot sign in.' });
    const manaClaim = await claimDailyMana(user._id).catch(() => null);
    if (manaClaim) user.mana = manaClaim.mana;
    const token = generateToken(user._id, req.env, user.tokenVersion);
    setSessionCookie(res, token);
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ success: true, token, user: publicUser(user) });
  } catch (error) {
    console.error('COMPLETE ANILIST LOGIN ERROR:', error.message);
    return res.status(500).json({ success: false, message: 'AniList sign-in could not be completed. Please try again.' });
  }
};

// @desc    Disconnect AniList Account
export const disconnectAnilist = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });

    if (countLoginMethods(user, 'anilist') < 1) {
      return res.status(409).json({
        success: false,
        code: 'LAST_LOGIN_METHOD',
        message: 'This is your only sign-in method. Connect another account or add a verified email first, then disconnect.',
      });
    }
    user.anilist = undefined;
    await user.save();

    res.json({ success: true, message: 'AniList disconnected successfully', connections: connectionStatus(user) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};


// Shared AniList library import (server fetch or browser-fetched lists).
// AniList blocks this Worker's egress IP, so the browser path
// (POST /auth/anilist/sync-import) is the one that works in production.
async function importAnilistLists(user, lists) {
  let syncedProgressCount = 0;
  let syncedWatchlistCount = 0;

  // Status Mapping Helper
  const mapStatus = (anilistStatus) => {
    switch (anilistStatus) {
      case 'CURRENT': return 'Watching';
      case 'PLANNING': return 'Planning';
      case 'COMPLETED': return 'Completed';
      case 'DROPPED': return 'Dropped';
      case 'PAUSED': return 'On-Hold';
      case 'REPEATING': return 'Watching';
      default: return 'Planning';
    }
  };

  // 2. Process each entry
  for (const list of lists.slice(0, 20)) {
    for (const entry of (Array.isArray(list?.entries) ? list.entries.slice(0, 5000) : [])) {
      const media = entry?.media || {};
      if (!Number.isInteger(Number(media.id)) || Number(media.id) <= 0) continue;
      const anilistStatus = String(entry.status || '');
      const progress = Math.max(0, Math.min(100000, Number(entry.progress) || 0));
      const score = Math.max(0, Math.min(10, Number(entry.score) || 0));
      const animeId = String(media.id);
      const title = String(media.title?.english || media.title?.romaji || media.title?.native || 'Unknown').slice(0, 300);
      const coverRaw = media.coverImage?.extraLarge || media.coverImage?.large || '';
      const coverImage = /^https:\/\//.test(coverRaw) ? coverRaw.slice(0, 500) : '';
      const localStatus = mapStatus(anilistStatus);

      try {
        // A. If CURRENT/REWATCHING, sync to Progress (Continue Watching)
        if (anilistStatus === 'CURRENT' || anilistStatus === 'REPEATING') {
          await Progress.findOneAndUpdate(
            { user: user._id, animeId },
            {
              episode: progress || 1,
              currentTime: 0,
              duration: 0,
              title,
              coverImage,
              'autoComment.created': false,
              updatedAt: Date.now()
            },
            { upsert: true, new: true, setDefaultsOnInsert: true }
          );
          syncedProgressCount++;
        }

        // B. Sync to User Watchlist (Bookmarks)
        const existingIdx = user.watchlist.findIndex(w => w.animeId === animeId);
        const watchlistItem = {
          animeId,
          title,
          coverImage,
          status: localStatus,
          progress: progress || 0,
          score: score || 0,
          addedAt: Date.now()
        };

        if (existingIdx > -1) {
          const existing = user.watchlist[existingIdx];
          existing.status = localStatus;
          existing.progress = progress || 0;
          existing.score = score || 0;
          existing.coverImage = coverImage;
          existing.title = title;
        } else {
          user.watchlist.push(watchlistItem);
        }
        syncedWatchlistCount++;

      } catch (err) {
        console.error(`[Sync] Error processing anime ${animeId}:`, err.message);
      }
    }
  }

  await user.save();

  return { watchlistCount: syncedWatchlistCount, progressCount: syncedProgressCount };
}

// @desc    Sync AniList Library (Import Watching list)
export const syncAnilistLibrary = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user?.anilist?.accessToken) {
      return res.status(400).json({ success: false, message: 'AniList account not connected' });
    }

    // 1. Fetch ALL lists from AniList
    const response = await axios.post('https://graphql.anilist.co', {
      query: `
        query ($userId: Int) {
          MediaListCollection (userId: $userId, type: ANIME) {
            lists {
              status
              entries {
                status
                progress
                score (format: POINT_10)
                media {
                  id
                  title {
                    english
                    romaji
                    native
                  }
                  coverImage {
                    extraLarge
                    large
                  }
                }
              }
            }
          }
        }
      `,
      variables: {
        userId: parseInt(user.anilist.id)
      }
    }, {
      headers: {
        Authorization: `Bearer ${user.anilist.accessToken}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      }
    });

    if (!response.data?.data?.MediaListCollection) {
      return res.json({ success: true, message: 'No library found on AniList.', count: 0 });
    }

    const counts = await importAnilistLists(user, response.data.data.MediaListCollection.lists || []);
    return res.json({
      success: true,
      message: `Sync Complete! Imported ${counts.watchlistCount} items into your Watchlist and ${counts.progressCount} into Continue Watching.`,
      ...counts,
    });
  } catch (error) {
    console.error("SYNC ANILIST ERROR:", error.response?.data || error.message);
    res.status(500).json({
      success: false,
      message: error.response?.data?.errors?.[0]?.message || 'Failed to sync with AniList'
    });
  }
};

// @desc    Import AniList lists fetched by the browser (implicit flow)
export const syncAnilistImport = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user?.anilist?.id) return res.status(400).json({ success: false, message: 'AniList account not connected' });
    const lists = req.body?.lists;
    if (!Array.isArray(lists)) return res.status(400).json({ success: false, message: 'No AniList library received.' });
    const counts = await importAnilistLists(user, lists);
    return res.json({
      success: true,
      message: `Sync Complete! Imported ${counts.watchlistCount} items into your Watchlist and ${counts.progressCount} into Continue Watching.`,
      ...counts,
    });
  } catch (error) {
    console.error('SYNC ANILIST IMPORT ERROR:', error.message);
    return res.status(500).json({ success: false, message: 'Failed to sync with AniList' });
  }
};
