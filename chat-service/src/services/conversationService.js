import { ValidationError, NotFoundError, ForbiddenError } from '../errors.js';
import { isValidGroupName, buildPairKey, GROUP_MIN_TOTAL_MEMBERS } from '../validation.js';

/** Membership (§12.2: "validação de membership") — usada na leitura de histórico e, mais tarde, no envio. */
export function isMember(conversation, userId) {
  return conversation.members.some((member) => member.userId === userId);
}

function dedupeIds(ids) {
  return [...new Set(ids)];
}

const noopRealtimeNotifier = { notifyNewConversation() {} };

/**
 * Lógica de negócio de conversas (§4.2, §5.2, §6.4), independente de
 * Express, Socket.IO e Mongo real: repositório, cliente interno do
 * auth e notificador de tempo real entram por injeção, para que os
 * testes usem fakes/no-ops em memória.
 */
export function createConversationService({ conversationRepository, authInternalClient, realtimeNotifier = noopRealtimeNotifier }) {
  async function listForUser(userId) {
    return conversationRepository.listByUserId(userId);
  }

  /**
   * Idempotente (§6.4): se já existe conversa privada entre os dois
   * usuários (mesmo pairKey), retorna a existente em vez de criar outra.
   */
  async function createPrivate({ creator, otherUserId }) {
    if (typeof otherUserId !== 'string' || otherUserId.length === 0) {
      throw new ValidationError('userId inválido');
    }
    if (otherUserId === creator.id) {
      throw new ValidationError('não é possível criar uma conversa privada consigo mesmo');
    }

    const pairKey = buildPairKey(creator.id, otherUserId);
    const existing = await conversationRepository.findByPairKey(pairKey);
    if (existing) {
      return { conversation: existing, created: false };
    }

    const [otherUser] = await authInternalClient.batchUsers([otherUserId]);
    if (!otherUser) {
      throw new ValidationError('userId inexistente');
    }

    const members = [
      { userId: creator.id, username: creator.username },
      { userId: otherUser.id, username: otherUser.username },
    ];

    const conversation = await conversationRepository.create({
      type: 'private',
      members,
      pairKey,
      createdBy: creator.id,
    });

    // §6.4: ingresso na sala em todas as instâncias + aviso aos membros
    // conectados. Só na criação de fato — a chamada idempotente (acima)
    // não repete o aviso, porque os sockets já estão na sala desde a
    // primeira criação.
    realtimeNotifier.notifyNewConversation(conversation);

    return { conversation, created: true };
  }

  /**
   * Grupo exige nome e, no mínimo, 3 membros incluindo o criador
   * (§5.2) — ou seja, ao menos 2 outros membros em `memberIds`. IDs
   * inexistentes resultam em erro de validação (§6.4).
   */
  async function createGroup({ creator, name, memberIds }) {
    if (!isValidGroupName(name)) {
      throw new ValidationError('nome do grupo inválido: 1-50 caracteres');
    }
    if (!Array.isArray(memberIds) || memberIds.some((id) => typeof id !== 'string' || id.length === 0)) {
      throw new ValidationError('memberIds deve ser uma lista de ids não vazios');
    }

    const otherMemberIds = dedupeIds(memberIds).filter((id) => id !== creator.id);
    if (otherMemberIds.length < GROUP_MIN_TOTAL_MEMBERS - 1) {
      throw new ValidationError(`grupo exige nome e ao menos ${GROUP_MIN_TOTAL_MEMBERS} membros, incluindo o criador`);
    }

    const resolvedMembers = await authInternalClient.batchUsers(otherMemberIds);
    if (resolvedMembers.length !== otherMemberIds.length) {
      throw new ValidationError('um ou mais memberIds não existem');
    }

    const members = [
      { userId: creator.id, username: creator.username },
      ...resolvedMembers.map((user) => ({ userId: user.id, username: user.username })),
    ];

    const conversation = await conversationRepository.create({
      type: 'group',
      name: name.trim(),
      members,
      createdBy: creator.id,
    });

    // Grupo é sempre uma criação nova (sem idempotência como a privada) —
    // sempre avisa todos os membros (§6.4).
    realtimeNotifier.notifyNewConversation(conversation);

    return conversation;
  }

  async function getConversationForMember({ conversationId, userId }) {
    const conversation = await conversationRepository.findById(conversationId);
    if (!conversation) {
      throw new NotFoundError('conversa não encontrada');
    }
    if (!isMember(conversation, userId)) {
      throw new ForbiddenError('usuário não é membro desta conversa');
    }
    return conversation;
  }

  return { listForUser, createPrivate, createGroup, getConversationForMember };
}
