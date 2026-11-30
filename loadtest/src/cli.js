/**
 * Parser de CLI minúsculo: `--chave valor` ou `--chave=valor`. Sem
 * dependência externa — o escopo não justifica uma lib de CLI.
 * Converte para número quando o default correspondente é número.
 */
export function parseArgs(argv, defaults) {
  const result = { ...defaults };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;

    const eqIndex = arg.indexOf('=');
    let key;
    let value;
    if (eqIndex !== -1) {
      key = arg.slice(2, eqIndex);
      value = arg.slice(eqIndex + 1);
    } else {
      key = arg.slice(2);
      value = argv[i + 1];
      i += 1;
    }

    const camelKey = key.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    if (typeof defaults[camelKey] === 'number') {
      result[camelKey] = Number(value);
    } else {
      result[camelKey] = value;
    }
  }
  return result;
}
