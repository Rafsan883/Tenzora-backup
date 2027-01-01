import mongoose from 'mongoose';
import { splitModel } from '../config/db.js';

const autoCommentStateSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true, default: 'default' },
  lastActionAt: { type: Date, default: null },
  nextActionAt: { type: Date, default: null },
  nextIntervalMinutes: { type: Number, default: null },
  lastActionType: { type: String, default: null },
  lastUsername: { type: String, default: null },
  lastAnimeId: { type: String, default: null },
  lastEpisodeNumber: { type: String, default: null },
  catalogCursor: { type: String, default: '' },
  actionCounts: {
    comment: { type: Number, default: 0 },
    question: { type: Number, default: 0 },
    reply: { type: Number, default: 0 },
    like: { type: Number, default: 0 },
  },
  lastCleanupAt: { type: Date, default: null },
  lastIdempotencyKey: { type: String, default: null },
  lastResult: { type: Object, default: null },
}, { timestamps: true });

const AutoCommentState = splitModel('AutoCommentState', autoCommentStateSchema, 'comments');
export default AutoCommentState;
