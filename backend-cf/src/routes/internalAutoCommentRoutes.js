import express from 'express';
import process from 'node:process';
import mongoose from 'mongoose';
import { getSplitCollection } from '../config/db.js';
import { runMongoSplitChunk } from '../services/mongoSplitMigrationService.js';
import { rateLimit } from 'express-rate-limit';
import {
  createAutoCommentHandler,
  parseAutoCommentConfig,
  timingSafeSecretEqual,
} from '../services/autoCommentService.js';
import { markDemoUsers, markAndLabelDemoUsers } from '../../scripts/mark-auto-comment-demo-users.js';
import { unmarkMainAdmin } from '../services/unmarkMainAdminService.js';
import { renameOldAiBots } from '../../scripts/rename-old-ai-bots.js';
import sendEmail from '../utils/sendEmail.js';
import {
  demoStatsDryRun, seedDemoStats, dailyDemoStats, runDemoProfileStats, verifyDemoStats, backfillWatchlistMetadata,
} from '../services/demoProfileStatsService.js';

/**
 * Secret-gated demo profile stats (watchlist/progress/Mana for the
 * labeled "(Demo)" pool). Modes: dry-run | verify (read-only),
 * seed | daily | auto (writes; seed needs confirm + expectedTotal).
 */
export function createDemoProfileStatsHandler(options = {}) {
  return async (req, res) => {
    const env = options.env || process.env;
    const config = parseAutoCommentConfig(env);
    const provided = req.get?.('x-auto-comment-secret') || req.headers?.['x-auto-comment-secret'];
    if (String(config.secret || '').length < 32 || !timingSafeSecretEqual(provided, config.secret)) {
      return res.status(401).json({ success: false, message: 'Unauthorized' });
    }
    const mode = String(req.body?.mode || 'auto');
    try {
      if (mode === 'dry-run') return res.json({ success: true, ...(await demoStatsDryRun(options.deps || {})) });
      if (mode === 'verify') return res.json({ success: true, ...(await verifyDemoStats(options.deps || {}, { username: req.body?.username || null })) });
      if (mode === 'seed') {
        const expectedTotal = Number(req.body?.expectedTotal);
        if (req.body?.confirm !== true || !Number.isInteger(expectedTotal) || expectedTotal <= 0) {
          return res.status(400).json({ success: false, message: 'confirm:true and expectedTotal are required' });
        }
        const limit = Math.min(256, Math.max(1, Number(req.body?.limit) || 64));
        const report = await seedDemoStats(options.deps || {}, { limit, expectedTotal });
        return res.status(report.aborted ? 409 : 200).json({ success: !report.aborted, ...report });
      }
      if (mode === 'daily') return res.json({ success: true, ...(await dailyDemoStats(options.deps || {}, { limit: Math.min(256, Math.max(1, Number(req.body?.limit) || 128)) })) });
      if (mode === 'backfill-dry') return res.json({ success: true, ...(await backfillWatchlistMetadata(options.deps || {}, { confirm: false })) });
      if (mode === 'backfill') {
        if (req.body?.confirm !== true) return res.status(400).json({ success: false, message: 'confirm:true is required' });
        return res.json({ success: true, ...(await backfillWatchlistMetadata(options.deps || {}, { confirm: true })) });
      }
      if (mode === 'auto') return res.json({ success: true, ...(await runDemoProfileStats(options.deps || {})) });
      return res.status(400).json({ success: false, message: 'Unknown mode' });
    } catch {
      return res.status(500).json({ success: false, message: 'Demo profile stats failed' });
    }
  };
}

/**
 * Secret-gated DRY-RUN ONLY report for the one-time account marking and
 * old-AI-bot rename. `confirm` is hardcoded false and any request-body
 * fields are ignored, so this endpoint can never mark, rename, or enable
 * anything — it only returns the lists the owner reviews before confirming
 * the real marking/rename through the scripts.
 */
export function createAutoCommentDryRunHandler(options = {}) {
  const mark = options.mark || markDemoUsers;
  const rename = options.rename || renameOldAiBots;
  return async (req, res) => {
    const env = options.env || process.env;
    const config = parseAutoCommentConfig(env);
    const provided = req.get?.('x-auto-comment-secret') || req.headers?.['x-auto-comment-secret'];
    if (String(config.secret || '').length < 32 || !timingSafeSecretEqual(provided, config.secret)) {
      return res.status(401).json({ success: false, message: 'Unauthorized' });
    }
    try {
      const collections = options.collections || {
        GlobalChatModel: mongoose.connection.collection('globalchats'),
        NotificationModel: mongoose.connection.collection('notifications'),
        StateModel: getSplitCollection('comments', 'autocommentstates'),
      };
      const [marking, renaming] = await Promise.all([
        mark({ confirm: false }),
        rename({ confirm: false, ...collections }),
      ]);
      return res.json({ success: true, dryRun: true, marking, renaming });
    } catch {
      return res.status(500).json({ success: false, message: 'Auto-comment dry-run failed' });
    }
  };
}

/**
 * Secret-gated owner-approved labeled enrollment. Requires an explicit
 * { confirm: true, expectedTotal: <reviewed eligible count> } body; the
 * count guard aborts before any write if accounts changed since dry-run.
 * Old AI bots are always excluded. Labels display names with " (Demo)",
 * sets a demo bio, and flags accounts for the auto-comment demo pool.
 */
export function createAutoCommentMarkLabelHandler(options = {}) {
  const markLabel = options.markLabel || markAndLabelDemoUsers;
  return async (req, res) => {
    const env = options.env || process.env;
    const config = parseAutoCommentConfig(env);
    const provided = req.get?.('x-auto-comment-secret') || req.headers?.['x-auto-comment-secret'];
    if (String(config.secret || '').length < 32 || !timingSafeSecretEqual(provided, config.secret)) {
      return res.status(401).json({ success: false, message: 'Unauthorized' });
    }
    const expectedTotal = Number(req.body?.expectedTotal);
    if (req.body?.confirm !== true || !Number.isInteger(expectedTotal) || expectedTotal <= 0) {
      return res.status(400).json({ success: false, message: 'confirm:true and expectedTotal are required' });
    }
    try {
      const CommentCollection = options.CommentCollection
        || getSplitCollection('comments', 'realtimecomments');
      const report = await markLabel({ confirm: true, expectedTotal, CommentCollection });
      return res.status(report.aborted ? 409 : 200).json({ success: !report.aborted, ...report });
    } catch {
      return res.status(500).json({ success: false, message: 'Auto-comment mark-label failed' });
    }
  };
}

const router = express.Router();
const limiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
});
router.post('/auto-comment', limiter, createAutoCommentHandler());
router.post('/auto-comment/dry-run', limiter, createAutoCommentDryRunHandler());
router.post('/auto-comment/mark-label', limiter, createAutoCommentMarkLabelHandler());
router.post('/demo-profile-stats', limiter, createDemoProfileStatsHandler());
// Secret-gated owner main-admin exemption: the owner's main admin account
// is real, not demo. Dry-run by default; {confirm:true} applies. Only
// role='admin' accounts can be unmarked (see unmarkMainAdminService).
router.post('/unmark-main-admin', limiter, async (req, res) => {
  const config = parseAutoCommentConfig(process.env);
  const provided = req.get?.('x-auto-comment-secret') || req.headers?.['x-auto-comment-secret'];
  if (String(config.secret || '').length < 32 || !timingSafeSecretEqual(provided, config.secret)) {
    return res.status(401).json({ success: false, message: 'Unauthorized' });
  }
  try {
    const report = await unmarkMainAdmin(
      { users: mongoose.connection.collection('users'), comments: getSplitCollection('comments', 'realtimecomments') },
      { usernames: Array.isArray(req.body?.usernames) ? req.body.usernames : [], confirm: req.body?.confirm === true },
    );
    return res.json({ success: true, ...report });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});
// Secret-gated mongo-split migration/verify (counts only, chunked).
router.post('/mongo-split', limiter, async (req, res) => {
  const config = parseAutoCommentConfig(process.env);
  const provided = req.get?.('x-auto-comment-secret') || req.headers?.['x-auto-comment-secret'];
  if (String(config.secret || '').length < 32 || !timingSafeSecretEqual(provided, config.secret)) {
    return res.status(401).json({ success: false, message: 'Unauthorized' });
  }
  try {
    const report = await runMongoSplitChunk({
      target: req.body?.target, collection: req.body?.collection,
      apply: req.body?.apply === true && req.body?.confirm === true,
      offset: req.body?.offset, limit: req.body?.limit,
    });
    return res.json({ success: true, ...report });
  } catch (error) {
    return res.status(400).json({ success: false, message: error.message });
  }
});
// Secret-gated email delivery test: sends one real test email through the
// same sendEmail path as signup verification / magic link and reports the
// provider or the exact failure. Added 2027-01-02 after the sender-domain
// outage, so delivery can be proven without a Turnstile signup.
router.post('/email-test', limiter, async (req, res) => {
  const config = parseAutoCommentConfig(process.env);
  const provided = req.get?.('x-auto-comment-secret') || req.headers?.['x-auto-comment-secret'];
  if (String(config.secret || '').length < 32 || !timingSafeSecretEqual(provided, config.secret)) {
    return res.status(401).json({ success: false, message: 'Unauthorized' });
  }
  const to = typeof req.body?.to === 'string' ? req.body.to.trim().toLowerCase() : '';
  if (!/^[^\s@]+@gmail\.com$/.test(to)) {
    return res.status(400).json({ success: false, message: 'to must be a gmail.com address' });
  }
  try {
    const result = await sendEmail({
      email: to,
      subject: 'TenZora - Email delivery test',
      message: 'TenZora email delivery works. Signup verification and magic sign-in links use this same path.',
    });
    return res.json({ success: true, provider: result?.provider || 'resend', id: result?.id || null });
  } catch (error) {
    return res.status(503).json({ success: false, code: error.code || 'EMAIL_SEND_FAILED', message: error.message });
  }
});
export default router;
