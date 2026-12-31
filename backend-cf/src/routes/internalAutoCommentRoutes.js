import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { createAutoCommentHandler } from '../services/autoCommentService.js';

const router = express.Router();
router.post('/auto-comment', rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
}), createAutoCommentHandler());
export default router;
