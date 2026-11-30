import { Router } from 'express';
import { internalAuth } from '../middleware/internalAuth.js';
import { ValidationError } from '../errors.js';

/**
 * Rota interna, fora do prefixo `/api/auth/` e por isso não roteada
 * pelo gateway (§4.1, §4.3). Usada pelo chat-service na criação de
 * conversas para resolver userId -> username.
 */
export function createInternalRouter({ userService, internalToken }) {
  const router = Router();

  router.post('/users/batch', internalAuth(internalToken), async (req, res, next) => {
    try {
      const { ids } = req.body ?? {};
      if (!Array.isArray(ids)) {
        throw new ValidationError('ids deve ser um array');
      }
      const users = await userService.batchByIds(ids);
      res.status(200).json(users);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
