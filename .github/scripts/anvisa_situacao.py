#!/usr/bin/env python3
"""Situação ANVISA (script 92): confere toda semana o registro/notificação de cada produto nos dados abertos da ANVISA.

Lê os números que estão em Produtos › Documentos (tipo ANVISA) dos produtos ativos, baixa a planilha pública de saneantes
(dados.anvisa.gov.br, atualizada pela ANVISA) e grava em public.anvisa_alertas a situação de cada um:
ok, vencendo (até 60 dias), vencido, cancelado (produto inativo na ANVISA) ou nao_encontrado.
O aviso no celular sai pela função "avisos" (só quando a situação muda).
Repositório público: o log mostra só contagens, nunca nome de produto nem número.
Variáveis: SUPABASE_ACCESS_TOKEN (segredo), PROJETO, SECO=1 para testar sem gravar, CSV=arquivo local (teste).
"""
import csv, io, json, os, random, string, sys, time, urllib.request
from datetime import date, datetime, timedelta

PROJETO = os.environ.get('PROJETO', 'mhwilrexiplamaziufmm')
TOKEN = os.environ.get('SUPABASE_ACCESS_TOKEN', '')
SECO = os.environ.get('SECO') == '1'
URL = 'https://dados.anvisa.gov.br/dados/CONSULTAS/PRODUTOS/TA_CONSULTA_SANEANTES.CSV'
UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36'
VENCENDO = 60


def http_json(url, dados, cab):
    req = urllib.request.Request(url, data=json.dumps(dados).encode(), headers={'User-Agent': UA, 'Content-Type': 'application/json', **cab})
    for t in range(3):
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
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


def dig(v):
    return ''.join(c for c in str(v or '') if c.isdigit())


def data_us(v):
    """DT_VENCIMENTO / DT_ATUALIZACAO vêm como MM/DD/AAAA hh:mm:ss."""
    try:
        return datetime.strptime(str(v).strip()[:10], '%m/%d/%Y').date()
    except Exception:
        return None


def baixar():
    if os.environ.get('CSV'):
        return open(os.environ['CSV'], 'rb').read()
    for t in range(4):
        try:
            req = urllib.request.Request(URL, headers={'User-Agent': UA})
            with urllib.request.urlopen(req, timeout=300) as r:
                b = r.read()
            if len(b) > 1_000_000:
                return b
        except Exception as e:
            print(f'Tentativa {t + 1}: falhou ({type(e).__name__})')
        time.sleep(30 * (t + 1))
    raise RuntimeError('não consegui baixar a planilha da ANVISA')


def main():
    if not TOKEN and not SECO:
        sys.exit('Falta o segredo SUPABASE_ACCESS_TOKEN.')
    if SECO and os.environ.get('NUMEROS'):
        nossos = json.loads(open(os.environ['NUMEROS']).read())
    else:
        r = sql('select public.anvisa_numeros() as n')
        nossos = (r or [{}])[0].get('n') or []
        if isinstance(nossos, str):
            nossos = json.loads(nossos)
    print(f'Números ANVISA cadastrados nos produtos ativos: {len(nossos)}')
    if not nossos:
        print('Nada a conferir.')
        return

    try:
        bruto = baixar()
    except RuntimeError as e:
        # Site da ANVISA fora do ar ou lento: não é erro do sistema. Avisa no log e tenta de novo na próxima rodada (segunda e quinta).
        print(f'::warning::{e}: o site de dados abertos não respondeu agora; a conferência fica para a próxima rodada.')
        return
    texto = bruto.decode('latin1')
    leitor = csv.reader(io.StringIO(texto), delimiter=';')
    cab = [c.strip().upper() for c in next(leitor)]
    i = {c: cab.index(c) for c in ('NO_PRODUTO', 'NU_PROCESSO', 'NO_RAZAO_SOCIAL_EMPRESA', 'ST_PRODUTO_ATIVO', 'NU_REGISTRO_PRODUTO',
                                   'DT_VENCIMENTO_PRODUTO', 'DT_ATUALIZACAO')}
    por_proc, por_reg, linhas = {}, {}, 0
    for row in leitor:
        if len(row) < len(cab):
            continue
        linhas += 1
        reg = {'nome': row[i['NO_PRODUTO']].strip(), 'empresa': row[i['NO_RAZAO_SOCIAL_EMPRESA']].strip(),
               'ativo': row[i['ST_PRODUTO_ATIVO']].strip().upper() == 'S', 'venc': data_us(row[i['DT_VENCIMENTO_PRODUTO']]),
               'atual': data_us(row[i['DT_ATUALIZACAO']])}
        for chave, d in ((dig(row[i['NU_PROCESSO']]), por_proc), (dig(row[i['NU_REGISTRO_PRODUTO']]), por_reg)):
            if chave:
                d.setdefault(chave, []).append(reg)
    print(f'Linhas da planilha da ANVISA: {linhas}')
    if linhas < 10000:
        raise RuntimeError('planilha da ANVISA veio incompleta: não gravei nada')

    hoje = date.today()
    saida, conta = [], {}
    for x in nossos:
        n = dig(x.get('n'))
        cands = por_proc.get(n) or por_reg.get(n)
        if not cands and len(n) > 9:  # registro com apresentação (13 dígitos) ou com dígito: tenta os 9 e 11 primeiros
            cands = por_reg.get(n[:11]) or por_reg.get(n[:9])
        if not cands:
            sit, r = 'nao_encontrado', {}
        else:
            # o mais "vivo": ativo primeiro, depois o vencimento mais longe
            r = sorted(cands, key=lambda c: (c['ativo'], c['venc'] or date.min, c['atual'] or date.min), reverse=True)[0]
            if not r['ativo']:
                sit = 'vencido' if r['venc'] and r['venc'] < hoje else 'cancelado'
            elif r['venc'] and r['venc'] < hoje:
                sit = 'vencido'
            elif r['venc'] and r['venc'] <= hoje + timedelta(days=VENCENDO):
                sit = 'vencendo'
            else:
                sit = 'ok'
        conta[sit] = conta.get(sit, 0) + 1
        saida.append({'p': x.get('p'), 'n': n, 'situacao': sit, 'vencimento': r.get('venc').isoformat() if r.get('venc') else None,
                      'nome': r.get('nome'), 'empresa': r.get('empresa'), 'atualizado': r.get('atual').isoformat() if r.get('atual') else None})
    print('Situação: ' + ', '.join(f'{k} {v}' for k, v in sorted(conta.items())))
    if SECO:
        print('SECO=1: não gravei.')
        return
    res = sql(f'select public.anvisa_gravar({literal(json.dumps(saida, ensure_ascii=False))}::jsonb) as r')
    r = (res or [{}])[0].get('r') or {}
    if isinstance(r, str):
        r = json.loads(r)
    print(f'Gravado: {r.get("conferidos")} conferidos, {r.get("alertas")} com alerta.')


if __name__ == '__main__':
    main()
