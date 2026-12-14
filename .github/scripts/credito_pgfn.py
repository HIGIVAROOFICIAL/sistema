"""Dívida ativa da União (PGFN) na análise de crédito (script 63).

Baixa os dados abertos mais recentes da PGFN (dadosabertos.pgfn.gov.br: tributos, previdenciário e FGTS), procura os
CPF/CNPJ dos clientes e grava só os achados com public.credito_registrar_pgfn. Roda toda semana pelo workflow
"Crédito (PGFN)". O repositório é público: o log mostra só contagens, nunca nome nem documento.
CNPJ: compara a raiz (8 primeiros dígitos), porque a dívida é da empresa. CPF: a PGFN publica só os 6 dígitos do meio,
então só vale com o nome igual.
Script 64: confere também o responsável de cada ficha cadastral recebida (CPF + nome), gravado com
public.credito_registrar_pgfn_resp.
"""
import csv, io, json, os, random, re, string, subprocess, sys, tempfile, time, unicodedata, urllib.request

PROJETO = os.environ.get('PROJETO', 'mhwilrexiplamaziufmm')
TOKEN = os.environ.get('SUPABASE_ACCESS_TOKEN', '')
FORCAR = os.environ.get('FORCAR', '0') == '1'
BASE = 'https://dadosabertos.pgfn.gov.br/'
UA = 'Mozilla/5.0 (HIGIVARO sistema; consulta de credito)'
# Teste local: CLIENTES_JSON (lista [{id,nome,doc}]), FICHAS_JSON (lista [{id,nome,cpf}]) e ZIPS_LOCAIS (caminhos separados
# por vírgula); não grava nada.
TESTE_CLIENTES = os.environ.get('CLIENTES_JSON')
TESTE_FICHAS = os.environ.get('FICHAS_JSON')
TESTE_ZIPS = os.environ.get('ZIPS_LOCAIS')


def http(url, dados=None, cab=None, tentativas=3, espera=60):
    erro = None
    for t in range(tentativas):
        try:
            req = urllib.request.Request(url, data=json.dumps(dados).encode() if dados is not None else None,
                                         headers={'User-Agent': UA, **(cab or {})})
            if dados is not None:
                req.add_header('Content-Type', 'application/json')
            with urllib.request.urlopen(req, timeout=espera) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            erro = f'HTTP {e.code}'
            if e.code in (400, 401, 403, 404):
                break
        except Exception as e:
            erro = type(e).__name__
        time.sleep(3 * (t + 1))
    raise RuntimeError(f'falha ao acessar {url.split("?")[0][:80]}: {erro}')


def sql(consulta):
    corpo = http(f'https://api.supabase.com/v1/projects/{PROJETO}/database/query', {'query': consulta},
                 {'Authorization': f'Bearer {TOKEN}'})
    return json.loads(corpo) if corpo else None


def literal(texto):
    while True:
        tag = 'p' + ''.join(random.choices(string.ascii_lowercase, k=10))
        if f'${tag}$' not in texto:
            return f'${tag}${texto}${tag}$'


def norm(t):
    t = unicodedata.normalize('NFKD', t or '').encode('ascii', 'ignore').decode().upper()
    t = re.sub(r'[^A-Z0-9 ]', ' ', t)
    return re.sub(r'\s+', ' ', t).strip()


def ultimo_trimestre():
    html = http(BASE).decode('latin-1')
    tris = sorted(set(re.findall(r'(\d{4}_trimestre_\d{2})/', html)))
    if not tris:
        raise RuntimeError('lista de trimestres da PGFN vazia')
    for tri in reversed(tris[-3:]):  # o mais novo pode estar vazio enquanto sobe
        pag = http(BASE + tri + '/').decode('latin-1')
        zips = sorted(set(re.findall(r'href="([^"/]+\.zip)"', pag)))
        if zips:
            return tri, zips
    raise RuntimeError('nenhum arquivo nos últimos trimestres da PGFN')


def main():
    if TESTE_CLIENTES:
        clientes = json.load(open(TESTE_CLIENTES))
        fichas = json.load(open(TESTE_FICHAS)) if TESTE_FICHAS else []
        ref, zips = 'teste', TESTE_ZIPS.split(',')
    else:
        if not TOKEN:
            print('::error::Falta o segredo SUPABASE_ACCESS_TOKEN.')
            sys.exit(1)
        ref, zips = ultimo_trimestre()
        est = sql("""select coalesce(credito_config->>'pgfn_referencia', '') ref,
                            (select count(*) from public.clients c where credito_config->>'pgfn_em' is null
                               or c.created_at > (credito_config->>'pgfn_em')::timestamptz)
                          + (select count(*) from public.credito_fichas f where f.enviada_em is not null
                               and (credito_config->>'pgfn_em' is null or f.enviada_em > (credito_config->>'pgfn_em')::timestamptz)) novos
                       from public.company_settings where id = 1""")[0]
        if not FORCAR and est['ref'] == ref and int(est['novos']) == 0:
            print(f'Lista da PGFN ({ref}) já conferida e nenhum cliente novo: nada a fazer.')
            return
        clientes = sql("""select id, name nome, regexp_replace(coalesce(doc, ''), '\\D', '', 'g') doc from public.clients
                           where length(regexp_replace(coalesce(doc, ''), '\\D', '', 'g')) in (11, 14)""") or []
        # a ficha mais recente de cada cliente, com CPF do responsável
        fichas = sql("""select distinct on (client_id) id, dados->>'responsavel' nome,
                                 regexp_replace(coalesce(dados->>'cpf_responsavel', ''), '\\D', '', 'g') cpf
                            from public.credito_fichas where enviada_em is not null
                           order by client_id, enviada_em desc""") or []
        fichas = [f for f in fichas if len(f['cpf'] or '') == 11 and (f['nome'] or '').strip()]
    print(f'Referência: {ref} · arquivos: {len(zips)} · clientes com CPF/CNPJ: {len(clientes)} · fichas com CPF: {len(fichas)}')
    if not clientes and not fichas:
        return

    por_raiz, por_cpf = {}, {}
    for c in clientes:
        d = c['doc']
        if len(d) == 14:
            por_raiz.setdefault(f'{d[0:2]}.{d[2:5]}.{d[5:8]}/', []).append(c)
        else:
            por_cpf.setdefault(f'XXX{d[3:6]}.{d[6:9]}XX', []).append(c)
    por_resp = {}
    for f in fichas:
        d = f['cpf']
        por_resp.setdefault(f'XXX{d[3:6]}.{d[6:9]}XX', []).append(f)
    padroes = list(por_raiz) + [p + ';' for p in set(por_cpf) | set(por_resp)]
    achados_resp = {}

    achados = {}
    with tempfile.TemporaryDirectory() as tmp:
        arq_pad = os.path.join(tmp, 'padroes.txt')
        with open(arq_pad, 'w', encoding='latin-1') as f:
            f.write('\n'.join(padroes) + '\n')
        for z in zips:
            if TESTE_ZIPS:
                caminho, origem = z, os.path.basename(z)
            else:
                caminho, origem = os.path.join(tmp, z), z
                subprocess.run(['curl', '-sS', '--fail', '--retry', '3', '-A', UA, '-o', caminho, BASE + ref + '/' + z], check=True)
            # unzip -p | grep -F: só as linhas que têm algum dos documentos (rápido mesmo com arquivos de vários GB)
            p1 = subprocess.Popen(['unzip', '-p', caminho], stdout=subprocess.PIPE)
            p2 = subprocess.run(['grep', '-F', '-a', '-f', arq_pad], stdin=p1.stdout, stdout=subprocess.PIPE)
            p1.stdout.close(); p1.wait()
            if p1.returncode not in (0, 1):
                raise RuntimeError(f'falha ao abrir {origem}')
            linhas = p2.stdout.decode('latin-1').splitlines()
            tipo = 'FGTS' if 'FGTS' in origem.upper() else 'Previdenciário' if 'PREVID' in origem.upper() else 'Tributos federais'
            n = 0
            for row in csv.reader(io.StringIO('\n'.join(linhas)), delimiter=';'):
                if len(row) < 15 or row[0] == 'CPF_CNPJ':
                    continue
                doc_f, nome = row[0], norm(row[3])
                alvos = []
                if '/' in doc_f:
                    alvos = por_raiz.get(doc_f[:11], [])
                elif doc_f in por_cpf:
                    alvos = [c for c in por_cpf[doc_f] if norm(c['nome']) == nome]
                try:
                    valor = float(row[14].replace(',', '.'))
                except ValueError:
                    valor = 0.0
                cobra = row[9].strip().lower() == 'em cobrança'
                if '/' not in doc_f:
                    for f in por_resp.get(doc_f, []):
                        if norm(f['nome']) != nome:
                            continue
                        a = achados_resp.setdefault(f['id'], {'ficha_id': f['id'], 'inscricoes': 0, 'valor': 0.0, 'cobranca': 0.0, 'ajuizadas': 0})
                        a['inscricoes'] += 1
                        a['valor'] += valor
                        if cobra:
                            a['cobranca'] += valor
                            a['ajuizadas'] += row[13].strip().upper() == 'SIM'
                        n += 1
                for c in alvos:
                    a = achados.setdefault(c['id'], {'client_id': c['id'], 'inscricoes': 0, 'valor': 0.0, 'cobranca': 0.0, 'ajuizadas': 0, 'detalhes': []})
                    a['inscricoes'] += 1
                    a['valor'] += valor
                    if cobra:
                        a['cobranca'] += valor
                        if row[13].strip().upper() == 'SIM':
                            a['ajuizadas'] += 1
                    a['detalhes'].append({'numero': row[8], 'tipo': tipo, 'situacao': row[10], 'tipo_situacao': row[9], 'receita': row[11],
                                          'data': row[12], 'ajuizado': row[13].strip().upper() == 'SIM', 'valor': round(valor, 2),
                                          'devedor': row[2]})
                    n += 1
            print(f'{origem}: {n} inscrição(ões) de clientes e responsáveis')
            if not TESTE_ZIPS:
                os.remove(caminho)

    lista = []
    for a in achados.values():
        a['valor'], a['cobranca'] = round(a['valor'], 2), round(a['cobranca'], 2)
        a['detalhes'] = sorted(a['detalhes'], key=lambda d: (d['tipo_situacao'] != 'Em cobrança', -d['valor']))[:15]
        lista.append(a)
    resp = [dict(a, valor=round(a['valor'], 2), cobranca=round(a['cobranca'], 2)) for a in achados_resp.values()]
    print(f'Clientes na dívida ativa: {len(lista)} de {len(clientes)} · responsáveis: {len(resp)} de {len(fichas)}')
    if TESTE_CLIENTES:
        print(json.dumps(lista, ensure_ascii=False)[:2000])
        print(json.dumps(resp, ensure_ascii=False)[:2000])
        return
    if fichas:  # antes dos clientes: credito_registrar_pgfn grava a referência que o salto do começo compara
        ids_f = ','.join(str(int(f['id'])) for f in fichas)
        r = sql(f"select public.credito_registrar_pgfn_resp({literal(ref)}, array[{ids_f}]::bigint[], {literal(json.dumps(resp))}::jsonb) r")
        print('Responsáveis gravados, alertas novos:', json.dumps(r[0]['r'] if r else None))
    if clientes:
        ids = ','.join("'" + c['id'] + "'" for c in clientes)
        r = sql(f"select public.credito_registrar_pgfn({literal(ref)}, array[{ids}]::uuid[], {literal(json.dumps(lista, ensure_ascii=False))}::jsonb) r")
        print('Gravado:', json.dumps(r[0]['r'] if r else None))


if __name__ == '__main__':
    main()
