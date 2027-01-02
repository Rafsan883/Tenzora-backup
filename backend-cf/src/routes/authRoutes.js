import express from 'express';
const router = express.Router();
import { register, login, googleLogin, getMe, updateMe, forgotPassword, resetPassword, connectAnilist, anilistCallback, disconnectAnilist, syncAnilistLibrary, completeAnilist, completeAnilistLogin, syncAnilistImport, confirmEmailChange, verifyEmail, resendVerification, startProviderLogin, providerLoginCallback, requestMagicLink, verifyMagicLink, verifyMagicLinkRedirect, startProviderConnect, disconnectProvider, connectGoogle } from '../controllers/authController.js';
import { protect } from '../middleware/authMiddleware.js';
import rateLimit from 'express-rate-limit';
import { verifyTurnstile } from '../middleware/turnstileMiddleware.js';

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false });
router.use(['/register', '/login', '/google', '/forgot-password', '/reset-password', '/anilist/login', '/discord/login', '/mal/login', '/magic/request'], authLimiter);
const verifyLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false });
const resendLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false });

router.post('/register', verifyTurnstile, register);
router.post('/login', verifyTurnstile, login);
router.post('/google', verifyTurnstile, googleLogin);
router.get('/me', protect, getMe);
router.put('/me', protect, updateMe);
router.post('/email/confirm', protect, confirmEmailChange);
router.post('/email/verify', verifyLimiter, verifyEmail);
router.post('/email/resend', resendLimiter, resendVerification);
router.post('/forgot-password', forgotPassword);
router.post('/reset-password/:token', resetPassword);

// OAuth sign-in (public start behind Turnstile; callbacks consume the
// single-use state). AniList linking (Settings) stays on POST /anilist.
router.post('/anilist/login', verifyTurnstile, startProviderLogin('anilist'));
router.post('/discord/login', verifyTurnstile, startProviderLogin('discord'));
router.get('/discord/callback', providerLoginCallback('discord'));
router.post('/mal/login', verifyTurnstile, startProviderLogin('mal'));
router.get('/mal/callback', providerLoginCallback('mal'));

// Email magic link sign-in.
router.post('/magic/request', verifyTurnstile, requestMagicLink);
router.post('/magic/verify', verifyLimiter, verifyMagicLink);
router.get('/magic/verify', verifyMagicLinkRedirect);

// Connected accounts (Settings): link/unlink while signed in.
router.post('/google/connect', protect, connectGoogle);
router.post('/google/disconnect', protect, disconnectProvider('google'));
router.post('/discord/connect', protect, startProviderConnect('discord'));
router.post('/discord/disconnect', protect, disconnectProvider('discord'));
router.post('/mal/connect', protect, startProviderConnect('mal'));
router.post('/mal/disconnect', protect, disconnectProvider('mal'));
router.post('/anilist/connect', protect, connectAnilist);

// AniList OAuth (account linking + sync)
router.post('/anilist', protect, connectAnilist);
router.get('/anilist/callback', anilistCallback);
router.post('/anilist/disconnect', protect, disconnectAnilist);
router.post('/anilist/sync', protect, syncAnilistLibrary);
router.post('/anilist/complete', protect, completeAnilist);
router.post('/anilist/complete-login', completeAnilistLogin);
router.post('/anilist/sync-import', protect, syncAnilistImport);

export default router;
