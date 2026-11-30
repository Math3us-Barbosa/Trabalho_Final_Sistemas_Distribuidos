// Mesmas regras de formato do auth-service/chat-service (§5.1, §5.2),
// aqui só para feedback imediato na UI — o servidor é quem valida de
// verdade; isto não substitui a validação de lá.

const USERNAME_PATTERN = /^[a-z0-9_]{3,30}$/;

export function usernameError(username) {
  if (!username) return 'Informe um username.';
  if (!USERNAME_PATTERN.test(username)) {
    return 'Username: 3-30 caracteres, apenas letras minúsculas, números e "_".';
  }
  return null;
}

export function passwordError(password) {
  if (!password) return 'Informe uma senha.';
  if (password.length < 8) return 'Senha: mínimo de 8 caracteres.';
  return null;
}

export function groupNameError(name) {
  if (!name || !name.trim()) return 'Informe um nome para o grupo.';
  if (name.length > 50) return 'Nome do grupo: no máximo 50 caracteres.';
  return null;
}
