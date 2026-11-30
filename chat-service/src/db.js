import mongoose from 'mongoose';

/**
 * Conexão ao replica set `rs0` com a semântica de durabilidade da
 * AD-11: toda escrita só é confirmada pela maioria dos nós
 * (`writeConcern: majority`), e as leituras vão ao primário
 * (`readPreference: primary`) — um cliente sempre lê o que acabou de
 * escrever, e nenhuma escrita confirmada é revertida por failover (§8).
 *
 * O driver descobre o primário e faz failover automaticamente; não há
 * nada a fazer aqui além de apontar para os 3 nós na string de conexão
 * (isso já está em MONGO_URL, com `replicaSet=rs0`).
 */
export async function connectToMongo(mongoUrl) {
  await mongoose.connect(mongoUrl, {
    readPreference: 'primary',
    writeConcern: { w: 'majority' },
  });
  return mongoose.connection;
}

export function mongoConnectionStatus() {
  // readyState: 0 disconnected, 1 connected, 2 connecting, 3 disconnecting.
  return mongoose.connection.readyState === 1 ? 'connected' : 'disconnected';
}
