/**
 * Erros de domínio, cada um já carregando o status HTTP do contrato
 * da §7.1. As rotas só repassam para o error handler central
 * (src/app.js).
 */

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
    this.statusCode = 400;
  }
}

export class ForbiddenError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ForbiddenError';
    this.statusCode = 403;
  }
}

export class NotFoundError extends Error {
  constructor(message) {
    super(message);
    this.name = 'NotFoundError';
    this.statusCode = 404;
  }
}

// Falha ao resolver usernames via auth interno: nenhuma das réplicas
// respondeu (§4.2) — é uma falha de infraestrutura, não de validação.
export class UpstreamUnavailableError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UpstreamUnavailableError';
    this.statusCode = 502;
  }
}
