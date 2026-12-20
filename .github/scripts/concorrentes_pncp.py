#!/usr/bin/env python3
"""Concorrentes (script 91): quem ganhou as licitações do nosso ramo na região, pelos resultados publicados no PNCP.

Roda toda semana pelo workflow "Concorrentes (PNCP)". Busca no PNCP as licitações ENCERRADAS com as palavras-chave do Admin
(as mesmas da busca de licitações), nos estados vizinhos, guarda as que são de municípios até RAIO_KM de Barreiras e também
as que a equipe marcou como interesse/participando; depois lê os itens e os resultados (vencedor, porte e preço homologado)
e grava em public.lic_compras / public.lic_resultados. Compra sem resultado completo é conferida de novo na semana seguinte,
por até 240 dias depois do encerramento.
Repositório público: o log mostra só contagens, nunca nome nem CNPJ.
Variáveis: SUPABASE_ACCESS_TOKEN (segredo), PROJETO, RAIO_KM (padrão 500), DIAS (padrão 240), SECO=1 para testar sem gravar.
"""
import json, os, random, string, sys, time, urllib.parse, urllib.request
from datetime import datetime, timedelta, timezone

PROJETO = os.environ.get('PROJETO', 'mhwilrexiplamaziufmm')
TOKEN = os.environ.get('SUPABASE_ACCESS_TOKEN', '')
SECO = os.environ.get('SECO') == '1'
RAIO = int(os.environ.get('RAIO_KM', '500') or 500)
DIAS = int(os.environ.get('DIAS', '240') or 240)
MAX_COMPRAS = int(os.environ.get('MAX_COMPRAS', '400') or 400)
TEMPO = int(os.environ.get('TEMPO', '2700') or 2700)  # segundos lendo resultados (o PNCP limita o ritmo)
UFS = os.environ.get('UFS', 'BA|PI|TO|GO|MG|PE|MA|DF')
UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36'
PNCP = 'https://pncp.gov.br'
AQUI = os.path.dirname(os.path.abspath(__file__))
INICIO = time.monotonic()
PALAVRAS_PADRAO = ['material de limpeza', 'produtos de limpeza', 'materiais de limpeza', 'material de higiene', 'produtos de higiene',
                   'saneantes', 'copa e cozinha', 'papel higiênico', 'detergente', 'desinfetante', 'água sanitária', 'saco de lixo']
EXCLUSOES_PADRAO = ['limpeza urbana', 'coleta de lixo', 'resíduos sólidos', 'prestação de serviços de limpeza', 'serviços de limpeza',
                    'serviço de limpeza', 'terceirização', 'mão de obra', 'limpeza e conservação']


class Limite(Exception):
    pass


def pegar(url, espera=30):
    """GET no PNCP. 429 = ritmo acima do limite: espera e tenta; se insistir, para a rodada (o resto fica para a próxima)."""
    for t, pausa in enumerate((0, 20, 60, 120)):
        if pausa:
            time.sleep(pausa)
        try:
            req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': 'application/json'})
            with urllib.request.urlopen(req, timeout=espera) as r:
                corpo = r.read()
                return json.loads(corpo) if corpo else None
        except urllib.error.HTTPError as e:
            if e.code == 204:
                return None
            if e.code in (400, 404):
                return None
            if e.code != 429 and t >= 1:
                raise RuntimeError(f'HTTP {e.code}')
        except Exception:
            if t >= 2:
                raise
    raise Limite()


def http_json(url, dados, cab):
    req = urllib.request.Request(url, data=json.dumps(dados).encode(), headers={'User-Agent': UA, 'Content-Type': 'application/json', **cab})
    for t in range(3):
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                c = r.read()
                return json.loads(c) if c else None
        except urllib.error.HTTPError as e:
            if e.code in (400, 401, 403):
                raise RuntimeError(f'Supabase HTTP {e.code}: {e.read()[:200]!r}')
        except Exception:
            pass
        time.sleep(5 * (t + 1))
    raise RuntimeError('Supabase não respondeu')


def sql(consulta):
    return http_json(f'https://api.supabase.com/v1/projects/{PROJETO}/database/query', {'query': consulta}, {'Authorization': f'Bearer {TOKEN}'})


def literal(texto):
    while True:
        tag = 'h' + ''.join(random.choices(string.ascii_lowercase, k=10))
        if f'${tag}$' not in texto:
            return f'${tag}${texto}${tag}$'


def buscar(palavra, desde):
    """Licitações encerradas com a palavra, das mais novas para as mais antigas, até a data 'desde'."""
    itens, pagina = [], 1
    while pagina <= 15:
        q = urllib.parse.urlencode({'q': f'"{palavra}"', 'tipos_documento': 'edital', 'ordenacao': '-data', 'pagina': pagina,
                                    'tam_pagina': 100, 'status': 'encerradas', 'ufs': UFS})
        d = pegar(f'{PNCP}/api/search/?{q}') or {}
        lote = d.get('items') or []
        itens += lote
        velhas = [x for x in lote if str(x.get('data_publicacao_pncp') or '')[:10] and str(x.get('data_publicacao_pncp'))[:10] < desde]
        if len(lote) < 100 or len(velhas) == len(lote):
            break
        pagina += 1
        time.sleep(0.3)
    return itens


def num(v):
    try:
        return float(v) if v is not None else None
    except Exception:
        return None


def ler_compra(cnpj, ano, seq):
    """Itens da compra e, dos que têm resultado, o vencedor. Devolve (itens, com_resultado, completo, resultados)."""
    base = f'{PNCP}/api/pncp/v1/orgaos/{cnpj}/compras/{ano}/{seq}'
    itens = []
    for p in range(1, 21):
        lote = pegar(f'{base}/itens?pagina={p}&tamanhoPagina=500') or []
        itens += lote
        if len(lote) < 500:
            break
    res, com, abertos = [], 0, 0
    for it in itens:
        sit = int(it.get('situacaoCompraItem') or 0)
        if sit == 1:  # em andamento
            abertos += 1
        if not it.get('temResultado'):
            continue
        rs = pegar(f"{base}/itens/{it.get('numeroItem')}/resultados") or []
        time.sleep(0.12)
        validos = [r for r in rs if not r.get('dataCancelamento')]
        if validos:
            com += 1
        for r in validos:
            res.append({
                'item': it.get('numeroItem'), 'seq': r.get('sequencialResultado') or 1,
                'descricao': (it.get('descricao') or '')[:2000], 'unidade': it.get('unidadeMedida'),
                'quantidade': num(it.get('quantidade')), 'valor_estimado': num(it.get('valorUnitarioEstimado')),
                'fornecedor_cnpj': r.get('niFornecedor'), 'fornecedor_nome': r.get('nomeRazaoSocialFornecedor'),
                'porte': r.get('porteFornecedorNome'), 'me_epp': bool(r.get('aplicacaoBeneficioMeEpp')),
                'quantidade_homologada': num(r.get('quantidadeHomologada')), 'valor_unitario': num(r.get('valorUnitarioHomologado')),
                'valor_total': num(r.get('valorTotalHomologado')), 'data_resultado': (r.get('dataResultado') or '')[:10] or None,
            })
    return len(itens), com, abertos == 0 and len(itens) > 0, res


def main():
    if not SECO and not TOKEN:
        sys.exit('Falta SUPABASE_ACCESS_TOKEN.')
    dist = json.load(open(os.path.join(AQUI, '..', '..', 'dados', 'distancias-barreiras.json')))
    km = lambda ibge: (abs(dist[str(ibge)]) if dist.get(str(ibge)) is not None else None)
    hoje = datetime.now(timezone.utc).date()
    desde = (hoje - timedelta(days=DIAS)).isoformat()
    palavras, exclusoes, conhecidas, nossas = PALAVRAS_PADRAO, EXCLUSOES_PADRAO, {}, {}
    if not SECO:
        r = sql("select licitacoes_config c from public.company_settings where id = 1") or [{}]
        c = (r[0] or {}).get('c') or {}
        palavras = [p.strip() for p in c.get('palavras') or palavras if p.strip()]
        exclusoes = [p.strip().lower() for p in c.get('exclusoes') or exclusoes if p.strip()]
        conhecidas = {x['chave']: x for x in sql(f"select chave, completo, verificado_em, encerramento from public.lic_compras where coalesce(encerramento::date, current_date) >= {literal(desde)}::date") or []}
        nossas = {x['chave']: x for x in sql("select chave, orgao, orgao_cnpj, unidade, municipio, uf, codigo_ibge, modalidade, numero, objeto, encerramento_proposta, link_pncp "
                                             "from public.licitacoes where status in ('interesse', 'participando') and encerramento_proposta < now()") or []}

    if os.environ.get('PALAVRAS'):  # teste: só estas palavras (separadas por |)
        palavras = os.environ['PALAVRAS'].split('|')
    achadas = {}
    for p in palavras:
        try:
            for it in buscar(p, desde):
                ch = it.get('numero_controle_pncp')
                texto = f"{it.get('title') or ''} {it.get('description') or ''}".lower()
                if not ch or it.get('cancelado') or any(e in texto for e in exclusoes):
                    continue
                if str(it.get('data_publicacao_pncp') or '')[:10] < desde:
                    continue
                k = km(it.get('codigo_ibge'))
                if k is None or k > RAIO:
                    continue
                achadas[ch] = {'chave': ch, 'orgao': it.get('orgao_nome'), 'orgao_cnpj': it.get('orgao_cnpj'), 'unidade': it.get('unidade_nome'),
                               'municipio': it.get('municipio_nome'), 'uf': it.get('uf'), 'codigo_ibge': it.get('codigo_ibge'), 'km': k,
                               'modalidade': it.get('modalidade_licitacao_nome'), 'numero': it.get('numero') or it.get('title'),
                               'objeto': (it.get('description') or it.get('title') or '')[:4000],
                               'encerramento': (it.get('data_fim_vigencia') or '').replace('T', ' ')[:19] or None,
                               'ano': it.get('ano'), 'seq': it.get('numero_sequencial')}
        except Limite:
            print('O PNCP pediu pausa na busca; segue com o que achou.', flush=True)
            break
        except Exception as e:
            print(f'busca falhou numa palavra: {str(e)[:60]}', flush=True)
        time.sleep(0.3)
    for ch, l in nossas.items():
        if ch in achadas:
            continue
        m = ch.split('-')
        if len(m) >= 3 and '/' in m[2]:
            achadas[ch] = {'chave': ch, 'orgao': l.get('orgao'), 'orgao_cnpj': l.get('orgao_cnpj'), 'unidade': l.get('unidade'), 'municipio': l.get('municipio'),
                           'uf': l.get('uf'), 'codigo_ibge': l.get('codigo_ibge'), 'km': km(l.get('codigo_ibge')), 'modalidade': l.get('modalidade'),
                           'numero': l.get('numero'), 'objeto': l.get('objeto'), 'encerramento': l.get('encerramento_proposta'),
                           'ano': m[2].split('/')[1], 'seq': str(int(m[2].split('/')[0]))}
    print(f'Licitações do ramo encerradas até {RAIO} km nos últimos {DIAS} dias: {len(achadas)} (marcadas pela equipe: {len(nossas)})', flush=True)

    # Fila: nunca lidas primeiro; depois as incompletas que não foram conferidas há 6 dias.
    agora = datetime.now(timezone.utc)
    def precisa(ch):
        k = conhecidas.get(ch)
        if not k:
            return 0
        if k.get('completo'):
            return None
        v = k.get('verificado_em')
        if v and (agora - datetime.fromisoformat(str(v).replace('Z', '+00:00'))).days < 6:
            return None
        return 1
    fila = sorted((x for x in achadas.values() if precisa(x['chave']) is not None), key=lambda x: (precisa(x['chave']), str(x.get('encerramento') or '')))
    lidas = gravadas = com_res = itens_res = 0
    for x in fila[:MAX_COMPRAS]:
        if time.monotonic() - INICIO > TEMPO:
            print('Tempo da rodada acabou; o resto fica para a próxima.', flush=True)
            break
        cnpj = x.get('orgao_cnpj') or x['chave'].split('-')[0]
        try:
            n, com, completo, res = ler_compra(cnpj, x['ano'], x['seq'])
        except Limite:
            print('O PNCP pediu pausa; o resto fica para a próxima rodada.', flush=True)
            break
        except Exception:
            continue
        lidas += 1
        if com:
            com_res += 1
            itens_res += len(res)
        if SECO:
            continue
        p = {k: v for k, v in x.items() if k not in ('ano', 'seq')}
        p.update({'itens': n, 'com_resultado': com, 'completo': completo or (n > 0 and com == n),
                  'link_pncp': f"{PNCP}/app/editais/{cnpj}/{x['ano']}/{x['seq']}", 'resultados': res})
        sql(f"select public.lic_resultados_gravar({literal(json.dumps(p, ensure_ascii=False))}::jsonb)")
        gravadas += 1
        time.sleep(0.2)
    print(f'Na fila: {len(fila)} · lidas: {lidas} · com resultado: {com_res} · itens com vencedor: {itens_res} · gravadas: {gravadas} · '
          f'tempo: {int(time.monotonic() - INICIO)} s', flush=True)


if __name__ == '__main__':
    main()
