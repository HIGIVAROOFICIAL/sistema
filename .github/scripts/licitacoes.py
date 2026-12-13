#!/usr/bin/env python3
"""Coletor de licitações em aberto (PNCP) para o módulo Licitações do sistema HIGIVARO.

Roda no GitHub Actions (workflow "Licitações"). Busca no PNCP os editais e avisos com proposta aberta
que citam as palavras-chave do Admin, em todo o Brasil e em todas as esferas (federal, estadual,
municipal e distrital), completa cada edital novo com o link da plataforma e o valor estimado e grava
em public.licitacoes pelo Supabase. O que a equipe marcou (interesse, participando, descartada) nunca
é sobrescrito.

Variáveis: SUPABASE_ACCESS_TOKEN (segredo), PROJETO (ref do Supabase), SECO=1 para testar sem gravar.
"""
import json, os, random, string, sys, time, urllib.parse, urllib.request
from datetime import datetime, timezone

PROJETO = os.environ.get('PROJETO', 'mhwilrexiplamaziufmm')
TOKEN = os.environ.get('SUPABASE_ACCESS_TOKEN', '')
SECO = os.environ.get('SECO') == '1'
MAX_DETALHES = int(os.environ.get('MAX_DETALHES', '900'))  # editais novos completados por rodada; o resto fica para a próxima
TEMPO_DETALHES = int(os.environ.get('TEMPO_DETALHES', '1800'))  # segundos no máximo completando editais (o PNCP limita o ritmo)
PAUSA = float(os.environ.get('PAUSA', '2'))  # segundos entre um detalhe e outro
INICIO = time.monotonic()
UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36'
PNCP = 'https://pncp.gov.br'
CONFIG_PADRAO = {
    'ufs_prioridade': ['PB', 'BA', 'PI', 'TO', 'DF', 'MG'],
    'palavras': ['material de limpeza', 'produtos de limpeza', 'materiais de limpeza', 'material de higiene', 'produtos de higiene',
                 'higiene pessoal', 'higienização', 'saneantes', 'copos descartáveis', 'copo descartável', 'copa e cozinha', 'papel higiênico', 'papel toalha',
                 'detergente', 'desinfetante', 'água sanitária', 'sacos de lixo', 'saco de lixo', 'álcool em gel', 'sabonete líquido'],
    'exclusoes': ['limpeza urbana', 'coleta de lixo', 'resíduos sólidos', 'prestação de serviços de limpeza', 'serviços de limpeza',
                  'serviço de limpeza', 'serviços continuados de limpeza', 'limpeza de fossa', 'limpeza de caixa', 'dedetização',
                  'terceirização', 'mão de obra', 'limpeza e conservação', 'limpeza de vias', 'roçagem'],
}


def http_json(url, dados=None, cabecalhos=None, tentativas=3, espera=30):
    erro = None
    for t in range(tentativas):
        try:
            req = urllib.request.Request(url, data=json.dumps(dados).encode() if dados is not None else None,
                                         headers={'User-Agent': UA, 'Accept': 'application/json', **(cabecalhos or {})})
            if dados is not None:
                req.add_header('Content-Type', 'application/json')
            with urllib.request.urlopen(req, timeout=espera) as r:
                corpo = r.read()
                return json.loads(corpo) if corpo else None
        except urllib.error.HTTPError as e:
            if e.code == 204:
                return None
            erro = f'HTTP {e.code}: {e.read()[:300]!r}'
            if e.code in (400, 401, 403, 404):
                break
        except Exception as e:  # rede instável: tenta de novo
            erro = repr(e)
        if t < tentativas - 1:
            time.sleep(2 * (t + 1))
    raise RuntimeError(f'{url[:120]} -> {erro}')


def sql(consulta):
    return http_json(f'https://api.supabase.com/v1/projects/{PROJETO}/database/query', {'query': consulta},
                     {'Authorization': f'Bearer {TOKEN}'})


def literal(texto):
    """Texto entre $tag$ com uma tag que não aparece no texto (dados vêm de fora)."""
    while True:
        tag = 'h' + ''.join(random.choices(string.ascii_lowercase, k=10))
        if f'${tag}$' not in texto:
            return f'${tag}${texto}${tag}$'


def buscar(palavra):
    """Todas as páginas da busca do PNCP para uma palavra (editais e avisos recebendo proposta)."""
    itens, pagina = [], 1
    while pagina <= 30:
        q = urllib.parse.urlencode({'q': f'"{palavra}"', 'tipos_documento': 'edital', 'ordenacao': '-data',
                                    'pagina': pagina, 'tam_pagina': 100, 'status': 'recebendo_proposta'})
        d = http_json(f'{PNCP}/api/search/?{q}') or {}
        lote = d.get('items') or []
        itens += lote
        if len(lote) < 100 or len(itens) >= (d.get('total') or 0):
            break
        pagina += 1
        time.sleep(0.3)
    return itens


class Limite(Exception):
    pass


def detalhe(cnpj, ano, seq):
    """Dados da contratação na API de consulta do PNCP (link da plataforma, valor, abertura e encerramento).
    O PNCP responde 429 quando o ritmo passa do limite: espera e tenta de novo; se insistir, avisa para parar."""
    url = f'{PNCP}/api/consulta/v1/orgaos/{cnpj}/compras/{ano}/{seq}'
    for espera in (60, 120):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': 'application/json'})
            with urllib.request.urlopen(req, timeout=20) as r:
                corpo = r.read()
                return json.loads(corpo) if corpo else {}
        except urllib.error.HTTPError as e:
            if e.code != 429:
                print(f'  aviso: sem detalhe de {cnpj}/{ano}/{seq}: HTTP {e.code}', flush=True)
                return {}
        except Exception as e:
            print(f'  aviso: sem detalhe de {cnpj}/{ano}/{seq}: {e!r}', flush=True)
            return {}
        time.sleep(espera)
    raise Limite()


def data_br(v):
    if not v:
        return None
    return str(v)[:19]  # PNCP manda o horário de Brasília, sem fuso


def main():
    if not SECO and not TOKEN:
        sys.exit('Falta SUPABASE_ACCESS_TOKEN.')
    cfg = dict(CONFIG_PADRAO)
    existentes = set()
    if not SECO:
        r = sql("select licitacoes_config as c from public.company_settings where id = 1")
        if r and r[0].get('c'):
            cfg.update({k: v for k, v in r[0]['c'].items() if v})
        existentes = {x['chave'] for x in (sql("select chave from public.licitacoes where fonte = 'pncp'") or [])}
        # Rodada de reserva (às 10h40 e 15h40): só busca se a das 10h/15h não deu certo.
        if os.environ.get('RESERVA') == '1':
            c = (sql("select licitacoes_coleta as c from public.company_settings where id = 1") or [{}])[0].get('c') or {}
            if c.get('em') and not c.get('erros') and (datetime.now(timezone.utc) - datetime.fromisoformat(c['em'])).total_seconds() < 3 * 3600:
                print('A busca anterior deu certo; a rodada de reserva não precisa buscar.')
                return
    palavras = [p.strip() for p in cfg.get('palavras', []) if p.strip()]
    exclusoes = [p.strip().lower() for p in cfg.get('exclusoes', []) if p.strip()]

    achados, erros, seguidas = {}, [], 0
    for p in palavras:
        try:
            lote = buscar(p)
            seguidas = 0
        except Exception as e:
            erros.append(f'busca "{p}": {e}')
            print('ERRO', erros[-1], flush=True)
            seguidas += 1
            if seguidas >= 2 and not achados:
                # O PNCP às vezes não responde a alguns servidores do GitHub: para logo, registra e deixa para a rodada de reserva.
                msg = 'O PNCP não respondeu a este servidor do GitHub; a busca tenta de novo na rodada de reserva (40 min depois).'
                print(msg, flush=True)
                if not SECO:
                    sql(f"update public.company_settings set licitacoes_coleta = coalesce(licitacoes_coleta, '{{}}'::jsonb) || {literal(json.dumps({'erros': [msg], 'falhou_em': datetime.now(timezone.utc).isoformat(timespec='seconds')}, ensure_ascii=False))}::jsonb where id = 1")
                sys.exit(msg)
            continue
        print(f'"{p}": {len(lote)} ({time.monotonic() - INICIO:.0f}s)', flush=True)
        for it in lote:
            chave = it.get('numero_controle_pncp')
            if not chave or it.get('cancelado'):
                continue
            a = achados.setdefault(chave, {'it': it, 'palavras': set()})
            a['palavras'].add(p)
        time.sleep(0.3)

    prioridade = [u.upper() for u in cfg.get('ufs_prioridade', [])]
    linhas = []
    for chave, a in achados.items():
        it = a['it']
        texto = f"{it.get('title') or ''} {it.get('description') or ''}"
        cnpj, ano, seq = it.get('orgao_cnpj'), it.get('ano'), it.get('numero_sequencial')
        linhas.append({
            'fonte': 'pncp', 'chave': chave,
            'orgao': it.get('orgao_nome'), 'orgao_cnpj': cnpj, 'unidade': it.get('unidade_nome'),
            'esfera': it.get('esfera_id'), 'uf': it.get('uf'), 'municipio': it.get('municipio_nome'),
            'codigo_ibge': it.get('codigo_ibge'), 'modalidade': it.get('modalidade_licitacao_nome'),
            'numero': it.get('numero') or it.get('title'), 'objeto': (it.get('description') or it.get('title') or '')[:4000],
            'valor_estimado': it.get('valor_global'), 'data_publicacao': it.get('data_publicacao_pncp'),
            'abertura_proposta': data_br(it.get('data_inicio_vigencia')), 'encerramento_proposta': data_br(it.get('data_fim_vigencia')),
            'situacao': it.get('situacao_nome'),
            'link_pncp': f'{PNCP}/app/editais/{cnpj}/{ano}/{seq}' if cnpj and ano and seq else None,
            'link_origem': it.get('link_sistema_origem') or it.get('link_processo_eletronico'), 'srp': it.get('srp'),
            'palavras': sorted(a['palavras']),
            'provavel_servico': any(x in texto.lower() for x in exclusoes),
            '_alvo': (cnpj, ano, seq) if cnpj and ano and seq else None,
        })

    # Completa os editais novos com o link da plataforma e o valor: primeiro os estados prioritários, depois o resto;
    # serviços prováveis por último. Um por vez e com limite de quantidade e de tempo por rodada.
    def ordem(l):
        uf = (l['uf'] or '').upper()
        return (l['provavel_servico'], prioridade.index(uf) if uf in prioridade else len(prioridade))
    fila = sorted((l for l in linhas if l['_alvo'] and l['chave'] not in existentes), key=ordem)[:MAX_DETALHES]
    print(f'completando {len(fila)} editais novos ({time.monotonic() - INICIO:.0f}s)', flush=True)

    completos, limite = 0, time.monotonic() + TEMPO_DETALHES
    if fila:
        time.sleep(30)  # a busca acabou de consumir a cota do PNCP
    for linha in fila:
        if time.monotonic() > limite:
            print('tempo de completar esgotado: o resto fica para a próxima rodada', flush=True)
            break
        try:
            d = detalhe(*linha['_alvo'])
        except Limite:
            print('o PNCP segue limitando o ritmo: o resto fica para a próxima rodada', flush=True)
            break
        if d:
            completos += 1
            linha['link_origem'] = d.get('linkSistemaOrigem') or d.get('linkProcessoEletronico') or linha['link_origem']
            linha['valor_estimado'] = d.get('valorTotalEstimado') or linha['valor_estimado']
            linha['abertura_proposta'] = data_br(d.get('dataAberturaProposta')) or linha['abertura_proposta']
            linha['encerramento_proposta'] = data_br(d.get('dataEncerramentoProposta')) or linha['encerramento_proposta']
            linha['situacao'] = d.get('situacaoCompraNome') or linha['situacao']
            linha['objeto'] = (d.get('objetoCompra') or linha['objeto'])[:4000]
        time.sleep(PAUSA)
    print(f'completos: {completos} de {len(fila)} ({time.monotonic() - INICIO:.0f}s)', flush=True)
    for l in linhas:
        l.pop('_alvo', None)

    resumo = {'em': datetime.now(timezone.utc).isoformat(timespec='seconds'), 'encontradas': len(linhas),
              'novas': sum(1 for l in linhas if l['chave'] not in existentes), 'palavras': len(palavras),
              'completadas': completos, 'segundos': round(time.monotonic() - INICIO), 'erros': erros[:10]}
    print(json.dumps(resumo, ensure_ascii=False))
    if SECO:
        por_uf = {}
        for l in linhas:
            por_uf[l['uf']] = por_uf.get(l['uf'], 0) + 1
        print('por UF:', dict(sorted(por_uf.items(), key=lambda x: -x[1])))
        print('serviços prováveis:', sum(1 for l in linhas if l['provavel_servico']))
        for l in linhas[:3]:
            print(json.dumps(l, ensure_ascii=False)[:900])
        return

    colunas = ('fonte text, chave text, orgao text, orgao_cnpj text, unidade text, esfera text, uf text, municipio text, codigo_ibge text, '
               'modalidade text, numero text, objeto text, valor_estimado numeric, data_publicacao timestamptz, abertura_proposta timestamp, '
               'encerramento_proposta timestamp, situacao text, link_pncp text, link_origem text, palavras text[], provavel_servico boolean, srp boolean')
    nomes = [c.split()[0] for c in colunas.split(', ')]
    for i in range(0, len(linhas), 150):
        lote = json.dumps(linhas[i:i + 150], ensure_ascii=False)
        sql(f"""insert into public.licitacoes ({', '.join(nomes)})
          select {', '.join(nomes)} from jsonb_to_recordset({literal(lote)}::jsonb) as x({colunas})
          on conflict (chave) do update set
            orgao = excluded.orgao, unidade = excluded.unidade, esfera = excluded.esfera, uf = excluded.uf, municipio = excluded.municipio,
            modalidade = excluded.modalidade, numero = excluded.numero,
            objeto = coalesce(nullif(excluded.objeto, ''), licitacoes.objeto),
            valor_estimado = coalesce(excluded.valor_estimado, licitacoes.valor_estimado),
            abertura_proposta = coalesce(excluded.abertura_proposta, licitacoes.abertura_proposta),
            encerramento_proposta = coalesce(excluded.encerramento_proposta, licitacoes.encerramento_proposta),
            situacao = coalesce(excluded.situacao, licitacoes.situacao),
            link_origem = coalesce(excluded.link_origem, licitacoes.link_origem),
            palavras = array(select distinct unnest(licitacoes.palavras || excluded.palavras)),
            provavel_servico = excluded.provavel_servico, srp = coalesce(excluded.srp, licitacoes.srp), atualizada_em = now()""")
    # Faxina (pedido do dono, 13/12/2026): apaga todas as que encerraram há mais de 30 dias, marcadas ou não,
    # para o banco gratuito não encher.
    r = sql("delete from public.licitacoes where encerramento_proposta < now() - interval '30 days' returning 1") or []
    resumo['apagadas'] = len(r)
    print(f'faxina: {len(r)} encerradas há mais de 30 dias apagadas', flush=True)
    sql(f"update public.company_settings set licitacoes_coleta = {literal(json.dumps(resumo, ensure_ascii=False))}::jsonb where id = 1")
    if erros and not linhas:
        sys.exit('Nenhuma licitação coletada: ' + '; '.join(erros))


if __name__ == '__main__':
    main()
