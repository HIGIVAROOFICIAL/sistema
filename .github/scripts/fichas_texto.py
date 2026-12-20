"""Texto das fichas técnicas e FDS dos produtos (script 90, lote 4).

Baixa os PDFs de public.produto_documentos (tipo ficha e fds), tira o texto com o pypdf e grava em
public.produto_fichas_texto. É o texto que o guia de venda e o assistente de dúvidas do link de pedido usam.
Roda toda semana pelo workflow "Fichas (texto)" (e à mão em Actions). Repositório público: o log mostra só contagens.
Ficha escaneada (sem texto) fica de fora. Só relê o PDF que mudou de endereço ou que foi lido há mais de 30 dias.
"""
import io, json, os, random, re, string, sys, time, urllib.request

PROJETO = os.environ.get('PROJETO', 'mhwilrexiplamaziufmm')
TOKEN = os.environ.get('SUPABASE_ACCESS_TOKEN', '')
FORCAR = os.environ.get('FORCAR', '0') == '1'
UA = 'Mozilla/5.0 (HIGIVARO sistema; fichas tecnicas)'
MAX_PDF = 15 * 1024 * 1024
MAX_TEXTO = 60000
# Teste local: DOCS_JSON = lista [{product_id, tipo, url, titulo}]; imprime o que gravaria e não grava nada.
TESTE_DOCS = os.environ.get('DOCS_JSON')


def http(url, dados=None, cab=None, tentativas=3, espera=60, limite=None):
    erro = None
    for t in range(tentativas):
        try:
            req = urllib.request.Request(url, data=json.dumps(dados).encode() if dados is not None else None,
                                         headers={'User-Agent': UA, **(cab or {})})
            if dados is not None:
                req.add_header('Content-Type', 'application/json')
            with urllib.request.urlopen(req, timeout=espera) as r:
                if limite:
                    corpo = r.read(limite + 1)
                    if len(corpo) > limite:
                        raise ValueError('grande demais')
                    return corpo
                return r.read()
        except urllib.error.HTTPError as e:
            erro = f'HTTP {e.code}'
            if e.code in (400, 401, 403, 404, 410):
                break
        except ValueError:
            raise
        except Exception as e:
            erro = type(e).__name__
        time.sleep(3 * (t + 1))
    raise RuntimeError(erro or 'falha')


def sql(consulta):
    corpo = http(f'https://api.supabase.com/v1/projects/{PROJETO}/database/query', {'query': consulta},
                 {'Authorization': f'Bearer {TOKEN}'})
    return json.loads(corpo) if corpo else None


def literal(texto):
    while True:
        tag = 'p' + ''.join(random.choices(string.ascii_lowercase, k=10))
        if f'${tag}$' not in texto:
            return f'${tag}${texto}${tag}$'


def limpar(t):
    t = t.replace('\x00', ' ').replace('\r', '\n')
    t = re.sub(r'[ \t\u00a0]+', ' ', t)
    t = re.sub(r' *\n *', '\n', t)
    t = re.sub(r'\n{3,}', '\n\n', t)
    return t.strip()


def texto_pdf(dados):
    from pypdf import PdfReader
    leitor = PdfReader(io.BytesIO(dados))
    partes = []
    for pg in leitor.pages[:40]:
        try:
            partes.append(pg.extract_text() or '')
        except Exception:
            partes.append('')
    return limpar('\n'.join(partes)), len(leitor.pages)


def main():
    if TESTE_DOCS:
        docs, ja = json.loads(TESTE_DOCS), {}
    else:
        if not TOKEN:
            sys.exit('sem SUPABASE_ACCESS_TOKEN')
        docs = sql("""select distinct on (d.product_id, d.tipo) d.product_id::text, d.tipo, d.url, d.titulo
                        from public.produto_documentos d join public.products p on p.id = d.product_id
                       where d.tipo in ('ficha', 'fds') and d.url ~* '^https://' and coalesce(p.active, true)
                       order by d.product_id, d.tipo, d.criado_em desc""") or []
        ja = {(r['product_id'], r['tipo']): r for r in (sql("""select product_id::text, tipo, url,
                  (atualizado_em > now() - interval '30 days') recente from public.produto_fichas_texto""") or [])}
    cont = {'docs': len(docs), 'lidos': 0, 'iguais': 0, 'sem_texto': 0, 'falhas': 0, 'gravados': 0}
    cache = {}
    lote = []
    for d in docs:
        chave = (d['product_id'], d['tipo'])
        antigo = ja.get(chave)
        if antigo and antigo['url'] == d['url'] and antigo.get('recente') and not FORCAR:
            cont['iguais'] += 1
            continue
        try:
            if d['url'] not in cache:
                cache[d['url']] = texto_pdf(http(d['url'], espera=45, tentativas=2, limite=MAX_PDF))
                time.sleep(0.3)
            texto, pags = cache[d['url']]
            cont['lidos'] += 1
        except Exception:
            cont['falhas'] += 1
            continue
        if len(re.sub(r'\s', '', texto)) < 150:
            cont['sem_texto'] += 1
            continue
        lote.append((d, texto[:MAX_TEXTO], pags))
        if len(lote) >= 20:
            cont['gravados'] += gravar(lote)
            lote = []
    if lote:
        cont['gravados'] += gravar(lote)
    print('Fichas:', ', '.join(f'{k} {v}' for k, v in cont.items()))


def gravar(lote):
    if TESTE_DOCS:
        for d, texto, pags in lote:
            print(f"[teste] {d['tipo']} {pags} pág. {len(texto)} letras: {texto[:120]!r}")
        return len(lote)
    valores = ',\n'.join(
        f"({literal(d['product_id'])}::uuid, {literal(d['tipo'])}, {literal(d['url'])}, {literal(d.get('titulo') or '')}, {literal(texto)}, {int(pags)}, now())"
        for d, texto, pags in lote)
    sql(f"""insert into public.produto_fichas_texto (product_id, tipo, url, titulo, texto, paginas, atualizado_em) values {valores}
            on conflict (product_id, tipo) do update set url = excluded.url, titulo = excluded.titulo, texto = excluded.texto,
            paginas = excluded.paginas, atualizado_em = excluded.atualizado_em""")
    return len(lote)


if __name__ == '__main__':
    main()
