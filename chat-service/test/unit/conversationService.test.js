import { describe, it, expect, beforeEach } from 'vitest';
import { createConversationService, isMember } from '../../src/services/conversationService.js';
import { createFakeConversationRepository } from '../helpers/fakeConversationRepository.js';
import { ValidationError, NotFoundError, ForbiddenError } from '../../src/errors.js';

const ALICE = { id: 'user-alice', username: 'alice' };
const BOB = { id: 'user-bob', username: 'bob' };
const CAROL = { id: 'user-carol', username: 'carol' };

function fakeAuthInternalClient(usersById) {
  return {
    async batchUsers(ids) {
      return ids.map((id) => usersById[id]).filter(Boolean);
    },
  };
}

describe('conversationService.createPrivate', () => {
  let conversationRepository;
  let conversationService;

  beforeEach(() => {
    conversationRepository = createFakeConversationRepository();
    const authInternalClient = fakeAuthInternalClient({ [BOB.id]: { id: BOB.id, username: BOB.username } });
    conversationService = createConversationService({ conversationRepository, authInternalClient });
  });

  // §12.2: "regras de criação de conversas (canonicidade 1:1 via pairKey...)"
  it('cria uma conversa privada nova entre os dois usuários', async () => {
    const { conversation, created } = await conversationService.createPrivate({ creator: ALICE, otherUserId: BOB.id });

    expect(created).toBe(true);
    expect(conversation.type).toBe('private');
    expect(conversation.members).toEqual(
      expect.arrayContaining([
        { userId: ALICE.id, username: ALICE.username },
        { userId: BOB.id, username: BOB.username },
      ]),
    );
  });

  it('é idempotente: uma segunda chamada com o mesmo par retorna a conversa existente, não cria outra', async () => {
    const first = await conversationService.createPrivate({ creator: ALICE, otherUserId: BOB.id });
    const second = await conversationService.createPrivate({ creator: ALICE, otherUserId: BOB.id });

    expect(second.created).toBe(false);
    expect(second.conversation.id).toBe(first.conversation.id);
  });

  it('a canonicidade do pairKey independe de quem inicia: A->B e B->A resolvem na mesma conversa', async () => {
    const authInternalClient = fakeAuthInternalClient({ [ALICE.id]: ALICE, [BOB.id]: BOB });
    const service = createConversationService({ conversationRepository, authInternalClient });

    const aToB = await service.createPrivate({ creator: ALICE, otherUserId: BOB.id });
    const bToA = await service.createPrivate({ creator: BOB, otherUserId: ALICE.id });

    expect(bToA.created).toBe(false);
    expect(bToA.conversation.id).toBe(aToB.conversation.id);
  });

  it('rejeita criar uma conversa privada consigo mesmo', async () => {
    await expect(conversationService.createPrivate({ creator: ALICE, otherUserId: ALICE.id }))
      .rejects.toThrow(ValidationError);
  });

  it('rejeita quando o outro userId não existe no auth', async () => {
    const authInternalClient = fakeAuthInternalClient({}); // nenhum usuário resolvido
    const service = createConversationService({ conversationRepository, authInternalClient });

    await expect(service.createPrivate({ creator: ALICE, otherUserId: 'id-inexistente' }))
      .rejects.toThrow(ValidationError);
  });
});

describe('conversationService.createGroup', () => {
  let conversationRepository;

  beforeEach(() => {
    conversationRepository = createFakeConversationRepository();
  });

  function serviceWithUsers(users) {
    const byId = Object.fromEntries(users.map((u) => [u.id, u]));
    return createConversationService({ conversationRepository, authInternalClient: fakeAuthInternalClient(byId) });
  }

  // §12.2: "grupo exige nome e >= 3 membros"
  it('cria um grupo com nome e 3 membros (criador + 2 outros)', async () => {
    const service = serviceWithUsers([BOB, CAROL]);
    const conversation = await service.createGroup({ creator: ALICE, name: 'Projeto SD', memberIds: [BOB.id, CAROL.id] });

    expect(conversation.type).toBe('group');
    expect(conversation.name).toBe('Projeto SD');
    expect(conversation.members).toHaveLength(3);
  });

  it('rejeita grupo sem nome', async () => {
    const service = serviceWithUsers([BOB, CAROL]);
    await expect(service.createGroup({ creator: ALICE, name: '', memberIds: [BOB.id, CAROL.id] }))
      .rejects.toThrow(ValidationError);
  });

  it('rejeita grupo com menos de 3 membros no total (criador + 1 só não basta)', async () => {
    const service = serviceWithUsers([BOB]);
    await expect(service.createGroup({ creator: ALICE, name: 'Grupo pequeno', memberIds: [BOB.id] }))
      .rejects.toThrow(ValidationError);
  });

  it('rejeita grupo sem nenhum outro membro', async () => {
    const service = serviceWithUsers([]);
    await expect(service.createGroup({ creator: ALICE, name: 'Sozinho', memberIds: [] }))
      .rejects.toThrow(ValidationError);
  });

  it('deduplica memberIds repetidos e o próprio criador, se vierem na lista', async () => {
    const service = serviceWithUsers([BOB, CAROL]);
    const conversation = await service.createGroup({
      creator: ALICE,
      name: 'Projeto SD',
      memberIds: [BOB.id, BOB.id, CAROL.id, ALICE.id],
    });

    expect(conversation.members).toHaveLength(3);
  });

  it('rejeita quando um memberId não existe no auth (ids inexistentes -> 400, §6.4)', async () => {
    const service = serviceWithUsers([BOB]); // CAROL não resolve
    await expect(
      service.createGroup({ creator: ALICE, name: 'Projeto SD', memberIds: [BOB.id, CAROL.id] }),
    ).rejects.toThrow(ValidationError);
  });
});

describe('isMember / conversationService.getConversationForMember', () => {
  let conversationRepository;
  let conversationService;
  let conversation;

  beforeEach(async () => {
    conversationRepository = createFakeConversationRepository();
    const authInternalClient = fakeAuthInternalClient({ [BOB.id]: BOB });
    conversationService = createConversationService({ conversationRepository, authInternalClient });
    const result = await conversationService.createPrivate({ creator: ALICE, otherUserId: BOB.id });
    conversation = result.conversation;
  });

  // §12.2: "validação de membership"
  it('isMember é verdadeiro para quem está em members', () => {
    expect(isMember(conversation, ALICE.id)).toBe(true);
    expect(isMember(conversation, BOB.id)).toBe(true);
  });

  it('isMember é falso para quem não está em members', () => {
    expect(isMember(conversation, CAROL.id)).toBe(false);
  });

  it('getConversationForMember retorna a conversa para um membro', async () => {
    const found = await conversationService.getConversationForMember({ conversationId: conversation.id, userId: ALICE.id });
    expect(found.id).toBe(conversation.id);
  });

  it('getConversationForMember rejeita (403) quem não é membro', async () => {
    await expect(
      conversationService.getConversationForMember({ conversationId: conversation.id, userId: CAROL.id }),
    ).rejects.toThrow(ForbiddenError);
  });

  it('getConversationForMember rejeita (404) uma conversa inexistente', async () => {
    await expect(
      conversationService.getConversationForMember({ conversationId: 'conv-inexistente', userId: ALICE.id }),
    ).rejects.toThrow(NotFoundError);
  });
});
