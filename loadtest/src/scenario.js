/**
 * Regra de pertencimento a grupos (§12.4): com N usuários e tamanho de
 * grupo G,
 * - "linha": blocos consecutivos de G usuários (N/G grupos);
 * - "coluna": usuário i no grupo (i mod G) (mais G grupos).
 * Cada usuário cai em exatamente 1 grupo de cada esquema = exatamente
 * 2 grupos no total, e os dois esquemas se cruzam (um grupo "coluna"
 * reúne um usuário de cada grupo "linha").
 *
 * Para N=100 e G=10 isto reproduz literalmente o cenário-base do
 * enunciado: 10 grupos "linha" + 10 "coluna" = 20 grupos de 10
 * membros. Para N menor (ensaio curto), G menor mantém a mesma regra
 * em escala, sempre com grupos de >= 3 membros (mínimo do §5.2).
 */
export function buildGroupPlan(users, groupSize) {
  if (groupSize < 3) {
    throw new Error('groupSize deve ser >= 3 (§5.2: grupo exige no mínimo 3 membros)');
  }

  const groups = [];
  let groupNumber = 1;

  // Esquema "linha": blocos consecutivos.
  for (let start = 0; start < users.length; start += groupSize) {
    const members = users.slice(start, start + groupSize);
    if (members.length >= 3) {
      groups.push({ name: `grupo-${String(groupNumber).padStart(2, '0')}-linha`, members });
      groupNumber += 1;
    }
  }

  // Esquema "coluna": por resto da divisão por groupSize.
  for (let residue = 0; residue < groupSize; residue += 1) {
    const members = users.filter((_, index) => index % groupSize === residue);
    if (members.length >= 3) {
      groups.push({ name: `grupo-${String(groupNumber).padStart(2, '0')}-coluna`, members });
      groupNumber += 1;
    }
  }

  return groups;
}

/**
 * `count` pares distintos (sem repetir o mesmo par) sorteados entre os
 * usuários — as conversas privadas do cenário (§12.4: "pares
 * aleatórios"). Lança se `count` exceder o número de pares possíveis.
 */
export function buildPrivatePairs(users, count) {
  const maxPairs = (users.length * (users.length - 1)) / 2;
  if (count > maxPairs) {
    throw new Error(`privateCount (${count}) maior que o número de pares possíveis (${maxPairs})`);
  }

  const seen = new Set();
  const pairs = [];
  while (pairs.length < count) {
    const a = Math.floor(Math.random() * users.length);
    const b = Math.floor(Math.random() * users.length);
    if (a === b) continue;
    const key = a < b ? `${a}:${b}` : `${b}:${a}`;
    if (seen.has(key)) continue;
    seen.add(key);
    pairs.push({ userA: users[a], userB: users[b] });
  }
  return pairs;
}
