import { describe, it, expect } from 'vitest';
import { createMessageService } from '../../src/services/messageService.js';
import { createFakeMessageRepository } from '../helpers/fakeMessageRepository.js';
import { ValidationError } from '../../src/errors.js';

const CONVERSATION_ID = 'conv-1';

function seedMessages(count) {
  const base = new Date('2026-01-01T00:00:00.000Z').getTime();
  return Array.from({ length: count }, (_, i) => ({
    id: `msg-${i + 1}`,
    conversationId: CONVERSATION_ID,
    senderId: 'user-alice',
    senderName: 'alice',
    content: `mensagem ${i + 1}`,
    clientMsgId: `client-${i + 1}`,
    createdAt: new Date(base + i * 1000), // uma por segundo, em ordem
  }));
}

// Histórico de leitura (§6.5, §6.6) — não envolve o caminho de envio.
describe('messageService.listMessages', () => {
  it('sem before/after, retorna as `limit` mensagens mais recentes em ordem ascendente', async () => {
    const messages = seedMessages(10);
    const service = createMessageService({ messageRepository: createFakeMessageRepository(messages) });

    const result = await service.listMessages({ conversationId: CONVERSATION_ID, limit: 3 });

    expect(result.map((m) => m.id)).toEqual(['msg-8', 'msg-9', 'msg-10']);
  });

  it('usa o limite padrão de 50 quando nenhum limit é informado', async () => {
    const messages = seedMessages(60);
    const service = createMessageService({ messageRepository: createFakeMessageRepository(messages) });

    const result = await service.listMessages({ conversationId: CONVERSATION_ID });

    expect(result).toHaveLength(50);
  });

  it('"before": retorna mensagens anteriores ao cursor, em ordem ascendente', async () => {
    const messages = seedMessages(10);
    const service = createMessageService({ messageRepository: createFakeMessageRepository(messages) });

    const result = await service.listMessages({
      conversationId: CONVERSATION_ID,
      before: messages[5].createdAt.toISOString(),
      limit: 3,
    });

    expect(result.map((m) => m.id)).toEqual(['msg-3', 'msg-4', 'msg-5']);
  });

  it('"after": retorna mensagens posteriores ao cursor, em ordem ascendente (recuperação na reconexão, §6.6)', async () => {
    const messages = seedMessages(10);
    const service = createMessageService({ messageRepository: createFakeMessageRepository(messages) });

    const result = await service.listMessages({
      conversationId: CONVERSATION_ID,
      after: messages[6].createdAt.toISOString(),
      limit: 10,
    });

    expect(result.map((m) => m.id)).toEqual(['msg-8', 'msg-9', 'msg-10']);
  });

  it('rejeita quando before e after são informados juntos', async () => {
    const service = createMessageService({ messageRepository: createFakeMessageRepository(seedMessages(5)) });

    await expect(
      service.listMessages({ conversationId: CONVERSATION_ID, before: '2026-01-01', after: '2026-01-02' }),
    ).rejects.toThrow(ValidationError);
  });

  it('rejeita uma data inválida em before', async () => {
    const service = createMessageService({ messageRepository: createFakeMessageRepository(seedMessages(5)) });

    await expect(
      service.listMessages({ conversationId: CONVERSATION_ID, before: 'não-é-uma-data' }),
    ).rejects.toThrow(ValidationError);
  });

  it('rejeita limit acima de 100 (§7.1: "&limit= (≤ 100)")', async () => {
    const service = createMessageService({ messageRepository: createFakeMessageRepository(seedMessages(5)) });

    await expect(
      service.listMessages({ conversationId: CONVERSATION_ID, limit: 101 }),
    ).rejects.toThrow(ValidationError);
  });

  it('rejeita limit menor que 1', async () => {
    const service = createMessageService({ messageRepository: createFakeMessageRepository(seedMessages(5)) });

    await expect(
      service.listMessages({ conversationId: CONVERSATION_ID, limit: 0 }),
    ).rejects.toThrow(ValidationError);
  });
});
