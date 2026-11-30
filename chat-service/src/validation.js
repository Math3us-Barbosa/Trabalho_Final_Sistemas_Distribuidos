// Regras de formato da §5.2.
const GROUP_NAME_MIN_LENGTH = 1;
const GROUP_NAME_MAX_LENGTH = 50;
const CONTENT_MIN_LENGTH = 1;
const CONTENT_MAX_LENGTH = 2000;

// Mínimo de membros de um grupo, incluindo o criador (§5.2: "mínimo 3
// membros, incluindo o criador"). memberIds não inclui o criador, por
// isso o mínimo de outros membros é este valor menos 1.
export const GROUP_MIN_TOTAL_MEMBERS = 3;

export const MESSAGES_DEFAULT_LIMIT = 50;
export const MESSAGES_MAX_LIMIT = 100;

export function isValidGroupName(name) {
  return (
    typeof name === 'string' &&
    name.trim().length >= GROUP_NAME_MIN_LENGTH &&
    name.length <= GROUP_NAME_MAX_LENGTH
  );
}

export function isValidMessageContent(content) {
  return (
    typeof content === 'string' &&
    content.length >= CONTENT_MIN_LENGTH &&
    content.length <= CONTENT_MAX_LENGTH
  );
}

/**
 * pairKey canônico de uma conversa privada (§5.2): "<menor>:<maior>"
 * por ordem lexicográfica dos dois userIds, para que a ordem em que os
 * dois usuários iniciaram a conversa não gere chaves diferentes.
 */
export function buildPairKey(userIdA, userIdB) {
  return [userIdA, userIdB].sort().join(':');
}

export function isValidLimit(limit) {
  return Number.isInteger(limit) && limit >= 1 && limit <= MESSAGES_MAX_LIMIT;
}
