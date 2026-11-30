import { Router } from 'express';
import { authenticate } from '../middleware/authenticate.js';
import { signToken } from '../jwt.js';

const USERS_SEARCH_LIMIT = 20;

/**
 * Rotas públicas, expostas pelo gateway em `/api/auth/*` (§7.1).
 */
export function createAuthRouter({ userService, jwtSecret, jwtExpiresIn, instanceId }) {
  const router = Router();
  const requireAuth = authenticate(jwtSecret);

  router.post('/register', async (req, res, next) => {
    try {
      const { username, password } = req.body ?? {};
      const user = await userService.register({ username, password });
      res.status(201).json(user);
    } catch (err) {
      next(err);
    }
  });

  router.post('/login', async (req, res, next) => {
    try {
      const { username, password } = req.body ?? {};
      const user = await userService.login({ username, password });
      const token = signToken(user, { secret: jwtSecret, expiresIn: jwtExpiresIn });
      res.status(200).json({ token, user });
    } catch (err) {
      next(err);
    }
  });

  router.get('/me', requireAuth, async (req, res, next) => {
    try {
      const user = await userService.getById(req.user.id);
      res.status(200).json(user);
    } catch (err) {
      next(err);
    }
  });

  router.put('/me/password', requireAuth, async (req, res, next) => {
    try {
      const { currentPassword, newPassword } = req.body ?? {};
      await userService.changePassword({ id: req.user.id, currentPassword, newPassword });
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  });

  router.get('/users', requireAuth, async (req, res, next) => {
    try {
      const search = typeof req.query.search === 'string' ? req.query.search : '';
      const users = await userService.search(search, USERS_SEARCH_LIMIT);
      res.status(200).json(users);
    } catch (err) {
      next(err);
    }
  });

  router.get('/health', (req, res) => {
    res.status(200).json({ status: 'ok', instanceId });
  });

  return router;
}
