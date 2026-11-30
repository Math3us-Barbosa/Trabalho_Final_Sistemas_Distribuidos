import { describe, it, expect, vi } from 'vitest';
import { createMessageSendHandler } from '../../src/realtime/messageSendHandler.js';
import { createConversationService } from '../../src/services/conversationService.js';
import { createMessageService } from '../../src/services/messageService.js';
import { createFakeConversationRepository } from '../helpers/fakeConversationRepository.js';
import { createFakeMessageRepository } from '../helpers/fakeMessageRepository.js';

const ALICE = { id: 'user-alice', username: 'alice' };
const BOB = { id: 'user-bob', username: 'bob' };
const CAROL = { id: 'user-carol', username: 'carol' };

function fakeAuthInternalClient(users) {
  const byId = Object.fromEntries(users.map((u) => [u.id, u]));
  return { async batchUsers(ids) { return ids.map((id) => byId[id]).filter(Boolean); } };
}

async function setup({ messageRepository = createFakeMessageRepository() } = {}) {
  const conversationRepository = createFakeConversationRepository();
  const conversationService = createConversationService({
    conversationRepository,
    authInternalClient: fakeAuthInternalClient([BOB, CAROL]),
  });
  const messageService = createMessageService({ messageRepository });

  const { conversation } = await conversationService.createPrivate({ creator: ALICE, otherUserId: BOB.id });

  const publish = vi.fn();
  const handleMessageSend = createMessageSendHandler({ conversationService, messageService, publish });

  return { conversation, handleMessageSend, publish, messageRepository };
}

// §12.2 (parte envio): "persistência correta de mensagens (campos
// vindos do JWT, e não do payload...)".
describe('message:send — identidade vem do JWT, nunca do payload', () => {
  it('persiste senderId/senderName a partir do usuário autenticado, mesmo que o payload tente forjar outro remetente', async () => {
    const { conversation, handleMessageSend, messageRepository } = await setup();

    const result = await handleMessageSend({
      user: ALICE, // identidade real, vinda do JWT do handshake
      payload: {
        conversationId: conversation.id,
        content: 'oi, bob',
        clientMsgId: 'client-1',
        // Tentativa de forjar o remetente pelo payload — deve ser ignorada.
        senderId: CAROL.id,
        senderName: 'carol',
      },
    });

    expect(result.ok).toBe(true);
    expect(result.message.senderId).toBe(ALICE.id);
    expect(result.message.senderName).toBe(ALICE.username);

    const [stored] = messageRepository._debugAllMessages();
    expect(stored.senderId).toBe(ALICE.id);
    expect(stored.senderName).toBe(ALICE.username);
  });
});

// §12.2 (parte envio): "ordem 'persistir antes de publicar' (o
// broadcast não ocorre se a escrita falhar)".
describe('message:send — não há broadcast se a escrita falhar', () => {
  it('não publica e retorna ok:false quando o conteúdo é inválido (falha de validação antes de tentar persistir)', async () => {
    const { conversation, handleMessageSend, publish } = await setup();

    const result = await handleMessageSend({
      user: ALICE,
      payload: { conversationId: conversation.id, content: '', clientMsgId: 'client-1' },
    });

    expect(result.ok).toBe(false);
    expect(publish).not.toHaveBeenCalled();
  });

  it('não publica e retorna ok:false quando quem envia não é membro da conversa', async () => {
    const { conversation, handleMessageSend, publish } = await setup();

    const result = await handleMessageSend({
      user: CAROL, // não é membro da conversa privada alice<->bob
      payload: { conversationId: conversation.id, content: 'oi', clientMsgId: 'client-1' },
    });

    expect(result.ok).toBe(false);
    expect(publish).not.toHaveBeenCalled();
  });

  it('não publica e retorna ok:false quando a escrita no banco falha (ex.: sem maioria do replica set)', async () => {
    const failingRepository = {
      async create() {
        throw new Error('falha de escrita simulada (sem maioria do replica set)');
      },
    };
    const { conversation, handleMessageSend, publish } = await setup({ messageRepository: failingRepository });

    const result = await handleMessageSend({
      user: ALICE,
      payload: { conversationId: conversation.id, content: 'oi, bob', clientMsgId: 'client-1' },
    });

    expect(result.ok).toBe(false);
    expect(publish).not.toHaveBeenCalled();
  });
});

// §12.2 (parte envio) / §8: "envio idempotente... um reenvio da mesma
// mensagem não gera duplicata" + republicação na sala.
describe('message:send — idempotência por clientMsgId (§8)', () => {
  it('reenviar a mesma mensagem (mesmo clientMsgId) não cria uma segunda mensagem', async () => {
    const { conversation, handleMessageSend, messageRepository } = await setup();
    const payload = { conversationId: conversation.id, content: 'oi, bob', clientMsgId: 'client-1' };

    const first = await handleMessageSend({ user: ALICE, payload });
    const second = await handleMessageSend({ user: ALICE, payload });

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(second.message.id).toBe(first.message.id);
    expect(messageRepository._debugAllMessages()).toHaveLength(1); // nenhuma duplicata persistida
  });

  it('republica a mensagem na sala mesmo no reenvio (cobre a instância ter caído entre persistir e publicar)', async () => {
    const { conversation, handleMessageSend, publish } = await setup();
    const payload = { conversationId: conversation.id, content: 'oi, bob', clientMsgId: 'client-1' };

    await handleMessageSend({ user: ALICE, payload });
    await handleMessageSend({ user: ALICE, payload }); // reenvio

    expect(publish).toHaveBeenCalledTimes(2);
    const firstCallMessage = publish.mock.calls[0][1];
    const secondCallMessage = publish.mock.calls[1][1];
    expect(secondCallMessage.id).toBe(firstCallMessage.id); // mesma mensagem, republicada
  });

  it('um reenvio com conteúdo diferente mas o mesmo clientMsgId ainda retorna a mensagem original (a chave é o clientMsgId, não o conteúdo)', async () => {
    const { conversation, handleMessageSend } = await setup();

    const first = await handleMessageSend({
      user: ALICE,
      payload: { conversationId: conversation.id, content: 'versão 1', clientMsgId: 'client-1' },
    });
    const second = await handleMessageSend({
      user: ALICE,
      payload: { conversationId: conversation.id, content: 'versão 2 (tentativa de alterar)', clientMsgId: 'client-1' },
    });

    expect(second.message.id).toBe(first.message.id);
    expect(second.message.content).toBe('versão 1');
  });
});
