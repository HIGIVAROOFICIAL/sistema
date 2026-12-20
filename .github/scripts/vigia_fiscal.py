#!/usr/bin/env python3
"""Vigia fiscal (script 92): acompanha as regras da nota fiscal e da reforma tributária e diz o que muda para a HIGIVARO.

Toda semana lê:
- a lista de Notas Técnicas do Portal da NF-e (www.nfe.fazenda.gov.br);
- a data de atualização das páginas de documentação técnica da NFS-e nacional (gov.br/nfse);
- as notícias da Receita Federal sobre Simples Nacional, MEI, reforma tributária (CBS/IBS) e documentos fiscais.
Grava em public.vigia_fiscal (o que já existe não duplica). Na primeira carga nada vira aviso; depois, cada novidade vai para o
celular pela função "avisos". O texto "Para a HIGIVARO" sai de regras fixas daqui (sem IA).
Repositório público: o log mostra só contagens.
Variáveis: SUPABASE_ACCESS_TOKEN (segredo), PROJETO, SECO=1 para testar sem gravar.
"""
import html, http.cookiejar, json, os, random, re, ssl, string, sys, time, unicodedata, urllib.request
from datetime import date, datetime

PROJETO = os.environ.get('PROJETO', 'mhwilrexiplamaziufmm')
TOKEN = os.environ.get('SUPABASE_ACCESS_TOKEN', '')
SECO = os.environ.get('SECO') == '1'
UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36'
AQUI = os.path.dirname(os.path.abspath(__file__))
NFE = 'https://www.nfe.fazenda.gov.br/portal/'
NFE_NT = NFE + 'listaConteudo.aspx?tipoConteudo=04BIflQt1aY='
NFSE = [('nfse-doc', 'https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica', 'Documentação técnica da NFS-e nacional'),
        ('nfse-via', 'https://www.gov.br/nfse/pt-br/nfs-e-via/documentacao-tecnica', 'Documentação técnica da NFS-e Via (emissão por sistema próprio)'),
        ('nfse-noticias', 'https://www.gov.br/nfse/pt-br/noticias', 'Página de notícias da NFS-e nacional')]
RECEITA = 'https://www.gov.br/receitafederal/pt-br/assuntos/noticias'
PALAVRAS_RECEITA = ['simples nacional', 'mei', 'microempreendedor', 'reforma tributaria', 'cbs', 'ibs', 'nota fiscal', 'nf-e', 'nfs-e',
                    'nfc-e', 'documento fiscal', 'documentos fiscais', 'split payment', 'pgdas', 'das-mei', 'dasn', 'cclasstrib', 'imposto seletivo']


def nrm(s):
    s = unicodedata.normalize('NFD', str(s or '').lower())
    return ''.join(c for c in s if unicodedata.category(c) != 'Mn')


def tem(t, *palavras):
    return any(re.search(r'(?<![a-z0-9])' + re.escape(p) + r'(?![a-z0-9])', t) for p in palavras)


def contexto():
    """Confere o certificado normalmente; só acrescenta a raiz nova do Let's Encrypt (ISRG Root YR, pública), que o portal da NF-e usa
    e que alguns sistemas ainda não trazem."""
    ctx = ssl.create_default_context()
    extra = os.path.join(AQUI, 'certs', 'isrg-root-yr.pem')
    if os.path.exists(extra):
        ctx.load_verify_locations(extra)
    return ctx


ABRIR = urllib.request.build_opener(urllib.request.HTTPSHandler(context=contexto()),
                                    urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))


def pegar(url):
    for t in range(3):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': 'text/html', 'Accept-Language': 'pt-BR'})
            with ABRIR.open(req, timeout=60) as r:
                return r.read().decode('utf-8', 'replace')
        except Exception as e:
            erro = type(e).__name__
            time.sleep(10 * (t + 1))
    print(f'  não abriu ({erro})')
    return ''


def limpo(s):
    return re.sub(r'\s+', ' ', html.unescape(re.sub(r'<[^>]+>', ' ', s or ''))).strip()


def para_nos(titulo, resumo, fonte):
    """Relevância e o que muda para a HIGIVARO (MEI, vende produtos com NF-e modelo 55 e emite NFS-e às vezes)."""
    t = nrm(titulo + ' ' + resumo)
    datas = re.findall(r'\b(\d{2}/\d{2}/\d{4})\b', resumo or '')
    quando = f' Datas citadas: {", ".join(dict.fromkeys(datas))}.' if datas else ''
    if tem(t, 'nfc-e', 'nfcom', 'ct-e', 'cte', 'mdf-e', 'bp-e', 'nf3e', 'nfgas', 'dc-e') and not tem(t, 'nf-e'):
        return 'baixa', 'É de outro documento fiscal (não é a NF-e modelo 55 que a HIGIVARO emite).' + quando
    if tem(t, 'imposto seletivo'):
        return 'baixa', 'Imposto Seletivo vale para produtos como bebidas, cigarros e veículos: não deve afetar produtos de limpeza. Só conferir se o programa da NF-e aceita o novo leiaute.' + quando
    if tem(t, 'combustivel', 'combustiveis', 'energia eletrica', 'telecomunicacao', 'medicamento', 'cana', 'agropecuario', 'importacao', 'exportacao'):
        return 'baixa', 'Trata de um setor que não é o da HIGIVARO.' + quando
    if fonte == 'nfe' and tem(t, 'rtc', 'reforma tributaria', 'ibs', 'cbs', 'cclasstrib', 'cst'):
        return 'alta', ('Muda o leiaute da NF-e com os campos do IBS e da CBS (reforma tributária). O programa HIGIVARO-NFe (T.I.) precisa aceitar '
                        'o novo leiaute antes de ficar obrigatório; para o MEI, confira na nota se os campos já são exigidos.') + quando
    if fonte == 'nfe' and tem(t, 'danfe'):
        return 'media', 'Muda o desenho do DANFE (o PDF da nota): o programa HIGIVARO-NFe pode precisar de ajuste.' + quando
    if fonte == 'nfe' and tem(t, 'nf-e', 'leiaute', 'schema', 'validacao', 'rejeicao'):
        return 'media', 'Mudança no leiaute ou nas regras de validação da NF-e: a T.I. confere se o programa HIGIVARO-NFe precisa de ajuste.' + quando
    if fonte == 'nfse':
        return 'media', ('A documentação da NFS-e nacional foi atualizada. A HIGIVARO emite NFS-e pelo emissor nacional: a T.I. confere se '
                         'mudou algo no leiaute ou nas regras para o MEI.') + quando
    if tem(t, 'mei', 'microempreendedor', 'das-mei', 'dasn'):
        return 'alta', 'Assunto do MEI: pode mudar prazo, valor do DAS, teto ou obrigação da HIGIVARO. Leia a notícia.' + quando
    if tem(t, 'simples nacional', 'pgdas'):
        return 'media', 'Assunto do Simples Nacional: importa se a HIGIVARO sair do MEI (veja Financeiro › Sair do MEI).' + quando
    if tem(t, 'reforma tributaria', 'cbs', 'ibs', 'split payment'):
        return 'media', 'Reforma tributária (CBS/IBS): acompanhar o que muda para o MEI e para a nota fiscal.' + quando
    if tem(t, 'nota fiscal', 'nf-e', 'nfs-e', 'documento fiscal', 'documentos fiscais'):
        return 'media', 'Mudança em documento fiscal: conferir se vale para a NF-e ou a NFS-e da HIGIVARO.' + quando
    return 'baixa', 'Sem efeito direto esperado para a HIGIVARO.' + quando


def nfe():
    s = pegar(NFE_NT)
    itens = re.findall(r'<a[^>]*href="(exibirArquivo\.aspx\?conteudo=[^"]+)"[^>]*>\s*<span class="tituloConteudo">(.*?)</span>\s*</a>\s*<br\s*/?>(.*?)</p>', s, re.S)
    saida = []
    for href, tit, desc in itens[:60]:
        tit, desc = limpo(tit), limpo(desc)
        m = re.search(r'Publicada em (\d{2})/(\d{2})/(\d{4})', tit)
        dia = f'{m.group(3)}-{m.group(2)}-{m.group(1)}' if m else None
        nome = re.sub(r'\s*-\s*Publicada em.*$', '', tit).strip()
        rel, nos = para_nos(nome, desc, 'nfe')
        saida.append({'chave': 'nfe:' + nrm(nome), 'fonte': 'nfe', 'titulo': nome, 'data': dia, 'resumo': desc,
                      'link': NFE + html.unescape(href), 'relevancia': rel, 'para_nos': nos})
    print(f'NF-e: {len(itens)} notas técnicas na lista, {len(saida)} conferidas')
    return saida


def nfse():
    saida = []
    for chave, url, nome in NFSE:
        s = pegar(url)
        m = re.search(r'<span>Modificado em (\d{2})/(\d{2})/(\d{4})', s)
        if not m:
            continue
        dia = f'{m.group(3)}-{m.group(2)}-{m.group(1)}'
        rel, nos = para_nos(nome, '', 'nfse')
        saida.append({'chave': f'nfse:{chave}:{dia}', 'fonte': 'nfse', 'titulo': f'{nome} atualizada em {m.group(1)}/{m.group(2)}/{m.group(3)}',
                      'data': dia, 'resumo': None, 'link': url, 'relevancia': rel, 'para_nos': nos})
    print(f'NFS-e: {len(saida)} de {len(NFSE)} páginas com data')
    return saida


def receita():
    s = pegar(RECEITA)
    links = re.findall(r'<a[^>]+href="(https://www\.gov\.br/receitafederal/pt-br/assuntos/noticias/20\d\d/[^"#?]+)"[^>]*>(.*?)</a>', s, re.S)
    saida, vistos = [], set()
    for url, tit in links:
        tit = limpo(tit)
        if not tit or url in vistos:
            continue
        vistos.add(url)
        if not tem(nrm(tit), *PALAVRAS_RECEITA):
            continue
        rel, nos = para_nos(tit, '', 'receita')
        saida.append({'chave': 'receita:' + url.rstrip('/').rsplit('/', 1)[-1][:200], 'fonte': 'receita', 'titulo': tit, 'data': None,
                      'resumo': None, 'link': url, 'relevancia': rel, 'para_nos': nos})
    print(f'Receita: {len(vistos)} notícias na página, {len(saida)} do assunto')
    return saida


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


def literal(texto):
    while True:
        tag = 'h' + ''.join(random.choices(string.ascii_lowercase, k=10))
        if f'${tag}$' not in texto:
            return f'${tag}${texto}${tag}$'


def main():
    if not TOKEN and not SECO:
        sys.exit('Falta o segredo SUPABASE_ACCESS_TOKEN.')
    itens = nfe() + nfse() + receita()
    conta = {}
    for x in itens:
        conta[x['relevancia']] = conta.get(x['relevancia'], 0) + 1
    print(f'Total: {len(itens)} (' + ', '.join(f'{k} {v}' for k, v in sorted(conta.items())) + ')')
    if SECO:
        for x in itens[:6] + [x for x in itens if x['fonte'] != 'nfe'][:6]:
            print(' -', x['relevancia'], x['titulo'][:90], '|', x['para_nos'][:80])
        print('SECO=1: não gravei.')
        return
    if not itens:
        print('Nenhuma fonte respondeu: nada a gravar.')
        return
    res = http_json(f'https://api.supabase.com/v1/projects/{PROJETO}/database/query',
                    {'query': f'select public.vigia_gravar({literal(json.dumps(itens, ensure_ascii=False))}::jsonb) as r'},
                    {'Authorization': f'Bearer {TOKEN}'})
    r = (res or [{}])[0].get('r') or {}
    if isinstance(r, str):
        r = json.loads(r)
    print(f'Gravado: {r.get("novos")} novos, {r.get("total")} no total' + (' (primeira carga: sem aviso)' if r.get('primeira') else ''))


if __name__ == '__main__':
    main()
