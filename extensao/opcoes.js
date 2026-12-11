// Tela de dados da pessoa física: guarda só no chrome.storage.local deste computador.
// Salva sozinho a cada campo preenchido (o botão Salvar só confirma).
const CAMPOS = ['cpf', 'nome', 'rg', 'orgao', 'nacionalidade', 'estadoCivil', 'endereco', 'nomeMae', 'nomePai'];
const el = (id) => document.getElementById(id);
const fmtCpf = (v) => { const d = v.replace(/\D/g, '').slice(0, 11); return d.replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2'); };
const cpfValido = (v) => {
  const d = v.replace(/\D/g, ''); if (d.length !== 11 || /^(\d)\1+$/.test(d)) return false;
  const dv = (n) => { let s = 0; for (let i = 0; i < n; i++) s += +d[i] * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return dv(9) === +d[9] && dv(10) === +d[10];
};
const msg = (txt, ruim) => { el('ok').style.color = ruim ? '#8a1f11' : '#1f5d06'; el('ok').textContent = txt; };

async function salvar(final) {
  const { pessoa: antes = {} } = await chrome.storage.local.get('pessoa');
  const pessoa = { ...antes };
  for (const c of CAMPOS) pessoa[c] = el(c).value.trim();
  const cpfOk = !pessoa.cpf || cpfValido(pessoa.cpf);
  if (!cpfOk) pessoa.cpf = antes.cpf || ''; // CPF incompleto ou inválido não substitui o que já estava salvo
  await chrome.storage.local.set({ pessoa });
  const faltam = ['cpf', 'nome'].filter((c) => !pessoa[c]);
  if (!cpfOk && el('cpf').value.replace(/\D/g, '').length === 11) msg('CPF inválido: confira os números. Os outros campos foram salvos.', true);
  else if (final && faltam.length) msg('Salvo, mas falta preencher: ' + faltam.map((c) => c === 'cpf' ? 'CPF' : 'nome').join(' e ') + '.', true);
  else msg('✓ Salvo neste Chrome' + (final ? '. Recarregue o sistema (F5).' : '.'));
}

chrome.storage.local.get('pessoa').then(({ pessoa = {} }) => {
  for (const c of CAMPOS) if (pessoa[c]) el(c).value = pessoa[c];
  msg(pessoa.cpf ? '✓ Dados carregados. Confira e altere se precisar.' : 'Nada salvo ainda. Preencha: salva sozinho a cada campo.', !pessoa.cpf);
});
el('cpf').addEventListener('input', () => { el('cpf').value = fmtCpf(el('cpf').value); });
let t;
for (const c of CAMPOS) {
  el(c).addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => salvar(false), 500); });
  el(c).addEventListener('change', () => salvar(false));
}
el('salvar').addEventListener('click', () => salvar(true));
