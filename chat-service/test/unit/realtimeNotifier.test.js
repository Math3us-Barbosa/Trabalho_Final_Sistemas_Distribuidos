import { describe, it, expect, vi } from 'vitest';
import { createRealtimeNotifier } from '../../src/realtime/notifier.js';
import { createConversationService } from '../../src/services/conversationService.js';
import { createFakeConversationRepository } from '../helpers/fakeConversationRepository.js';

const ALICE = { id: 'user-alice', username: 'alice' };
const BOB = { id: 'user-bob', username: 'bob' };
const CAROL = { id: 'user-carol', username: 'carol' };

function fakeIO() {
  const inCalls = [];
  const toCalls = [];
  const socketsJoin = vi.fn();
  const emit = vi.fn();

  return {
    in: vi.fn((room) => {
      inCalls.push(room);
      return { socketsJoin: (targetRoom) => socketsJoin(room, targetRoom) };
    }),
    to: vi.fn((room) => {
      toCalls.push(room);
      return { emit: (event, payload) => emit(room, event, payload) };
    }),
    _inCalls: inCalls,
    _toCalls: toCalls,
    _socketsJoin: socketsJoin,
    _emit: emit,
  };
}

function fakeAuthInternalClient(users) {
  const byId = Object.fromEntries(users.map((u) => [u.id, u]));
  return { async batchUsers(ids) { return ids.map((id) => byId[id]).filter(Boolean); } };
}

// §12.2 (parte envio, criação de conversas e tempo real): "conversation:new + socketsJoin na criação de conversas (§6.4)".
describe('realtimeNotifier.notifyNewConversation', () => {
  it('coloca os sockets de cada membro na sala da conversa e emite conversation:new para cada um', () => {
    const io = fakeIO();
    const notifier = createRealtimeNotifier();
    notifier.setIO(io);

    const conversation = {
      id: 'conv-1',
      type: 'group',
      name: 'Projeto SD',
      members: [
        { userId: ALICE.id, username: ALICE.username },
        { userId: BOB.id, username: BOB.username },
      ],
    };

    notifier.notifyNewConversation(conversation);

    expect(io._inCalls).toEqual([`user:${ALICE.id}`, `user:${BOB.id}`]);
    expect(io._socketsJoin).toHaveBeenCalledWith(`user:${ALICE.id}`, 'conv:conv-1');
    expect(io._socketsJoin).toHaveBeenCalledWith(`user:${BOB.id}`, 'conv:conv-1');
    expect(io._emit).toHaveBeenCalledWith(`user:${ALICE.id}`, 'conversation:new', conversation);
    expect(io._emit).toHaveBeenCalledWith(`user:${BOB.id}`, 'conversation:new', conversation);
  });

  it('não faz nada (sem lançar) se chamado antes de setIO', () => {
    const notifier = createRealtimeNotifier();
    expect(() => notifier.notifyNewConversation({ id: 'conv-1', members: [] })).not.toThrow();
  });
});

describe('conversationService integrado ao realtimeNotifier', () => {
  it('createGroup notifica todos os membros, incluindo o criador', async () => {
    const io = fakeIO();
    const realtimeNotifier = createRealtimeNotifier();
    realtimeNotifier.setIO(io);

    const conversationService = createConversationService({
      conversationRepository: createFakeConversationRepository(),
      authInternalClient: fakeAuthInternalClient([BOB, CAROL]),
      realtimeNotifier,
    });

    const conversation = await conversationService.createGroup({
      creator: ALICE,
      name: 'Projeto SD',
      memberIds: [BOB.id, CAROL.id],
    });

    expect(io._inCalls).toEqual([`user:${ALICE.id}`, `user:${BOB.id}`, `user:${CAROL.id}`]);
    expect(io._emit).toHaveBeenCalledWith(`user:${ALICE.id}`, 'conversation:new', conversation);
  });

  it('createPrivate notifica só na criação de fato, não na chamada idempotente repetida', async () => {
    const io = fakeIO();
    const realtimeNotifier = createRealtimeNotifier();
    realtimeNotifier.setIO(io);

    const conversationService = createConversationService({
      conversationRepository: createFakeConversationRepository(),
      authInternalClient: fakeAuthInternalClient([BOB]),
      realtimeNotifier,
    });

    await conversationService.createPrivate({ creator: ALICE, otherUserId: BOB.id });
    expect(io._emit).toHaveBeenCalledTimes(2); // alice + bob, na criação

    io._emit.mockClear();
    await conversationService.createPrivate({ creator: ALICE, otherUserId: BOB.id }); // idempotente
    expect(io._emit).not.toHaveBeenCalled();
  });
});
