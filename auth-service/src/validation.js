// Regras de formato da §5.1: username 3-30 caracteres [a-z0-9_], imutável.
const USERNAME_PATTERN = /^[a-z0-9_]{3,30}$/;

// Requisito mínimo de senha da §11: >= 8 caracteres. O limite superior de
// 72 bytes é a própria limitação do bcrypt (ele ignora o que exceder
// 72 bytes na entrada) — rejeitar antes evita uma falsa sensação de
// segurança com senhas "truncadas" silenciosamente.
const PASSWORD_MIN_LENGTH = 8;
const PASSWORD_MAX_LENGTH = 72;

export function isValidUsername(username) {
  return typeof username === 'string' && USERNAME_PATTERN.test(username);
}

export function isValidPassword(password) {
  return (
    typeof password === 'string' &&
    password.length >= PASSWORD_MIN_LENGTH &&
    password.length <= PASSWORD_MAX_LENGTH
  );
}
