import express from 'express';
import mongoose from 'mongoose';
import { rateLimit } from 'express-rate-limit';
import {
  createAutoCommentHandler,
  parseAutoCommentConfig,
  timingSafeSecretEqual,
} from '../services/autoCommentService.js';
import { markDemoUsers } from '../../scripts/mark-auto-comment-demo-users.js';
import { renameOldAiBots } from '../../scripts/rename-old-ai-bots.js';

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
        StateModel: mongoose.connection.collection('autocommentstates'),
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

const router = express.Router();
const limiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
});
router.post('/auto-comment', limiter, createAutoCommentHandler());
router.post('/auto-comment/dry-run', limiter, createAutoCommentDryRunHandler());
export default router;
