import { Router } from 'express';
import {
    confirmPasswordResetController, loginController, logoutController,
    refreshSessionController, requestPasswordResetController,
} from '../controllers/auth.controller.js';
import {
    loginRateLimiter, passwordRecoveryConfirmRateLimiter, passwordRecoveryRequestRateLimiter,
} from '../middlewares/rate-limit.middleware.js';

const router = Router();

router.post('/login', loginRateLimiter, loginController);
router.post('/refresh', refreshSessionController);
router.post('/logout', logoutController);
router.post('/password-recovery/request', passwordRecoveryRequestRateLimiter, requestPasswordResetController);
router.post('/password-recovery/confirm', passwordRecoveryConfirmRateLimiter, confirmPasswordResetController);

export default router;