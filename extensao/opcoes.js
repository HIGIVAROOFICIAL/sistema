// Tela de dados da pessoa física: guarda só no chrome.storage.local deste computador.
const CAMPOS = ['cpf', 'nome', 'rg', 'orgao', 'nacionalidade', 'estadoCivil', 'endereco', 'nomeMae', 'nomePai'];
const el = (id) => document.getElementById(id);
const fmtCpf = (v) => { const d = v.replace(/\D/g, '').slice(0, 11); return d.replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2'); };
const cpfValido = (v) => {
  const d = v.replace(/\D/g, ''); if (d.length !== 11 || /^(\d)\1+$/.test(d)) return false;
  const dv = (n) => { let s = 0; for (let i = 0; i < n; i++) s += +d[i] * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return dv(9) === +d[9] && dv(10) === +d[10];
};
chrome.storage.local.get('pessoa').then(({ pessoa = {} }) => { for (const c of CAMPOS) if (pessoa[c]) el(c).value = pessoa[c]; });
el('cpf').addEventListener('input', () => { el('cpf').value = fmtCpf(el('cpf').value); });
el('salvar').addEventListener('click', async () => {
  const pessoa = {}; for (const c of CAMPOS) pessoa[c] = el(c).value.trim();
  if (pessoa.cpf && !cpfValido(pessoa.cpf)) { el('ok').style.color = '#8a1f11'; el('ok').textContent = 'CPF inválido: confira os números.'; return; }
  await chrome.storage.local.set({ pessoa });
  el('ok').style.color = '#1f5d06'; el('ok').textContent = '✓ Salvo neste Chrome. Recarregue o sistema (F5).';
});
