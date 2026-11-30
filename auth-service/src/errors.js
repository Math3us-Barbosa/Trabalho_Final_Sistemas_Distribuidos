/**
 * Erros de domínio do serviço, cada um já carregando o status HTTP
 * correspondente ao contrato da §7.1. As rotas apenas repassam o erro
 * para o error handler central (src/app.js); a tradução erro -> HTTP
 * fica concentrada aqui, não espalhada pelas rotas.
 */

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
    this.statusCode = 400;
  }
}

export class ConflictError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ConflictError';
    this.statusCode = 409;
  }
}

export class AuthError extends Error {
  constructor(message) {
    super(message);
    this.name = 'AuthError';
    this.statusCode = 401;
  }
}

export class NotFoundError extends Error {
  constructor(message) {
    super(message);
    this.name = 'NotFoundError';
    this.statusCode = 404;
  }
}
