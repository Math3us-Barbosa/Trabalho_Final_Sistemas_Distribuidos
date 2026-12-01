import { Router } from 'express';
import { authenticate } from '../middleware/authenticate.js';

function serializeConversation(conversation) {
  // pairKey é um detalhe interno (desambiguação de privadas); não faz
  // parte do contrato exposto ao frontend (§7.1).
  const { pairKey: _pairKey, ...rest } = conversation;
  return rest;
}

/**
 * Rotas REST de `/api/chat/*` (§7.1), todas com JWT. O envio de
 * mensagens (`message:send`) é WebSocket e entra em outra fase —
 * aqui só criação/listagem de conversas e histórico de leitura.
 */
export function createChatRouter({ conversationService, messageService, jwtSecret, mongoStatusFn, redisStatusFn, instanceId }) {
  const router = Router();
  const requireAuth = authenticate(jwtSecret);

  router.get('/conversations', requireAuth, async (req, res, next) => {
    try {
      const conversations = await conversationService.listForUser(req.user.id);
      res.status(200).json(conversations.map(serializeConversation));
    } catch (err) {
      next(err);
    }
  });

  router.post('/conversations/private', requireAuth, async (req, res, next) => {
    try {
      const { userId } = req.body ?? {};
      const { conversation, created } = await conversationService.createPrivate({
        creator: req.user,
        otherUserId: userId,
      });
      res.status(created ? 201 : 200).json({ conversation: serializeConversation(conversation) });
    } catch (err) {
      next(err);
    }
  });

  router.post('/conversations/group', requireAuth, async (req, res, next) => {
    try {
      const { name, memberIds } = req.body ?? {};
      const conversation = await conversationService.createGroup({
        creator: req.user,
        name,
        memberIds,
      });
      res.status(201).json({ conversation: serializeConversation(conversation) });
    } catch (err) {
      next(err);
    }
  });

  router.get('/conversations/:id/messages', requireAuth, async (req, res, next) => {
    try {
      await conversationService.getConversationForMember({
        conversationId: req.params.id,
        userId: req.user.id,
      });

      const messages = await messageService.listMessages({
        conversationId: req.params.id,
        before: req.query.before,
        after: req.query.after,
        limit: req.query.limit !== undefined ? Number(req.query.limit) : undefined,
      });

      res.status(200).json(messages);
    } catch (err) {
      next(err);
    }
  });

  router.get('/health', async (req, res) => {
    const [mongo, redis] = await Promise.all([mongoStatusFn(), redisStatusFn()]);
    res.status(200).json({ status: 'ok', instanceId, mongo, redis });
  });

  return router;
}
