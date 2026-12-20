"""Prospecção (script 78): empresas ativas num raio de até 400 km de Barreiras, a partir dos dados abertos do CNPJ.

Roda todo mês pelo workflow "Prospecção (Receita)". Baixa a base mais recente da Receita Federal (compartilhamento público
arquivos.receitafederal.gov.br), separa os estabelecimentos ATIVOS das cidades de prospeccao_cidades.csv (MEI incluído),
junta razão social, porte e MEI, classifica o ramo pela CNAE e grava com public.prospeccao_importar.
O repositório é público: o log mostra só contagens, nunca nome, telefone ou documento.
O CPF que a Receita põe no fim do nome do empresário individual (MEI) é cortado antes de gravar.
Lista de cidades: coordenadas do IBGE (kelvins/municipios-brasileiros), código SIAFI = código de município da Receita.
"""
import csv, io, json, os, random, re, string, subprocess, sys, tempfile, time, urllib.request, zipfile
from concurrent.futures import ThreadPoolExecutor

PROJETO = os.environ.get('PROJETO', 'mhwilrexiplamaziufmm')
TOKEN = os.environ.get('SUPABASE_ACCESS_TOKEN', '')
FORCAR = os.environ.get('FORCAR', '0') == '1'
RAIO = int(os.environ.get('RAIO_KM', '400') or 400)
SHARE = 'YggdBLfdninEJX9'
DAV = 'https://arquivos.receitafederal.gov.br/public.php/webdav/'
UA = 'Mozilla/5.0 (HIGIVARO sistema; prospeccao)'
AQUI = os.path.dirname(os.path.abspath(__file__))


def campos(l):
    """Separa uma linha "a";"b";"" da Receita sem estragar o último campo vazio."""
    l = l.strip()
    if l.startswith('"'):
        l = l[1:]
    if l.endswith('"'):
        l = l[:-1]
    return l.split('";"')


TESTE_DIR = os.environ.get('ZIPS_LOCAIS')  # teste local: pasta com os zips; não grava nada


def http(url, dados=None, cab=None, tentativas=3, espera=120, metodo=None):
    erro = None
    for t in range(tentativas):
        try:
            req = urllib.request.Request(url, data=json.dumps(dados).encode() if dados is not None else None,
                                         headers={'User-Agent': UA, **(cab or {})}, method=metodo)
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
        time.sleep(5 * (t + 1))
    raise RuntimeError(f'falha ao acessar {url.split("?")[0][:90]}: {erro}')


def sql(consulta):
    corpo = http(f'https://api.supabase.com/v1/projects/{PROJETO}/database/query', {'query': consulta},
                 {'Authorization': f'Bearer {TOKEN}'}, espera=300)
    return json.loads(corpo) if corpo else None


def literal(texto):
    while True:
        tag = 'p' + ''.join(random.choices(string.ascii_lowercase, k=10))
        if f'${tag}$' not in texto:
            return f'${tag}${texto}${tag}$'


def listar(pasta=''):
    import base64
    auth = base64.b64encode(f'{SHARE}:'.encode()).decode()
    xml = http(DAV + pasta, cab={'Depth': '1', 'Authorization': 'Basic ' + auth}, metodo='PROPFIND').decode('utf-8', 'replace')
    itens = []
    for bloco in re.findall(r'<d:response>(.*?)</d:response>', xml, re.S):
        href = re.search(r'<d:href>([^<]+)</d:href>', bloco)
        tam = re.search(r'<d:getcontentlength>(\d+)</d:getcontentlength>', bloco)
        if href:
            itens.append((href.group(1).rstrip('/').split('/')[-1], int(tam.group(1)) if tam else 0))
    return itens


def ultima_base():
    meses = sorted(n for n, _ in listar() if re.fullmatch(r'20\d\d-\d\d', n))
    for mes in reversed(meses[-3:]):  # a mais nova pode estar subindo
        arqs = dict(listar(mes + '/'))
        est = [n for n in arqs if n.startswith('Estabelecimentos') and n.endswith('.zip')]
        emp = [n for n in arqs if n.startswith('Empresas') and n.endswith('.zip')]
        if len(est) >= 10 and len(emp) >= 10 and all(arqs[n] > 1000 for n in est + emp) and 'Simples.zip' in arqs and 'Cnaes.zip' in arqs:
            return mes, sorted(est), sorted(emp)
    raise RuntimeError('nenhuma base completa nos últimos meses')


def baixar(mes, nome, pasta):
    destino = os.path.join(pasta, nome)
    if TESTE_DIR:
        return os.path.join(TESTE_DIR, nome)
    for t in range(4):
        r = subprocess.run(['curl', '-sS', '--fail', '-L', '-C', '-', '--retry', '5', '--retry-delay', '20', '--speed-time', '120',
                            '--speed-limit', '20000', '-u', SHARE + ':', '-A', UA, '-o', destino, DAV + mes + '/' + nome])
        if r.returncode == 0:
            return destino
        time.sleep(30 * (t + 1))
    raise RuntimeError(f'não baixou {nome}')


def filtrar(caminho, awk_prog, chaves, saida):
    """unzip -p | awk: só as linhas que interessam (rápido mesmo com arquivos de vários GB)."""
    p1 = subprocess.Popen(['unzip', '-p', caminho], stdout=subprocess.PIPE)
    with open(saida, 'ab') as f:
        p2 = subprocess.run(['mawk' if subprocess.run(['which', 'mawk'], capture_output=True).returncode == 0 else 'awk',
                             '-F', '";"', awk_prog, chaves, '-'], stdin=p1.stdout, stdout=f, env={**os.environ, 'LC_ALL': 'C'})
    p1.wait()
    if p1.returncode not in (0, 1) or p2.returncode != 0:
        raise RuntimeError(f'falha ao ler {os.path.basename(caminho)}')


# Ramo pela CNAE principal: (prefixo, ramo, prioridade). O prefixo mais longo vence. 1 = compra muita limpeza.
RAMOS = [
    ('5611', 'Restaurantes e lanchonetes', 1), ('5612', 'Restaurantes e lanchonetes', 1), ('5620', 'Restaurantes e lanchonetes', 1),
    ('551', 'Hotéis e pousadas', 1), ('559', 'Hotéis e pousadas', 1),
    ('85', 'Escolas e creches', 1), ('86', 'Clínicas e saúde', 1), ('87', 'Clínicas e saúde', 1), ('75', 'Veterinárias e pet', 1),
    ('9602', 'Salões e estética', 1), ('9313', 'Academias e esportes', 1), ('931', 'Academias e esportes', 2),
    ('812', 'Empresas de limpeza', 1), ('8111', 'Empresas de limpeza', 1), ('8112', 'Condomínios', 1), ('9601', 'Lavanderias', 1),
    ('4711', 'Mercados e padarias', 1), ('4712', 'Mercados e padarias', 1), ('4721', 'Mercados e padarias', 1), ('4722', 'Mercados e padarias', 1),
    ('4723', 'Mercados e padarias', 1), ('4724', 'Mercados e padarias', 1), ('4729', 'Mercados e padarias', 1), ('1091', 'Mercados e padarias', 1),
    ('4520005', 'Lava-jatos e oficinas', 1), ('452', 'Lava-jatos e oficinas', 2), ('45', 'Lava-jatos e oficinas', 2),
    ('84', 'Órgãos públicos', 1), ('9491', 'Igrejas e associações', 1), ('94', 'Igrejas e associações', 2),
    ('9609', 'Serviços', 2), ('4789004', 'Veterinárias e pet', 1),
    ('4649408', 'Distribuidor de limpeza (concorrente)', 9), ('4686902', 'Distribuidor de embalagens', 3), ('4772', 'Comércio', 2),
    ('47', 'Comércio', 2), ('46', 'Atacado', 3),
    ('69', 'Escritórios', 2), ('70', 'Escritórios', 2), ('71', 'Escritórios', 2), ('72', 'Escritórios', 2), ('73', 'Escritórios', 2), ('74', 'Escritórios', 2),
    ('64', 'Escritórios', 2), ('65', 'Escritórios', 2), ('66', 'Escritórios', 2), ('68', 'Escritórios', 2),
    ('01', 'Agro e fazendas', 2), ('02', 'Agro e fazendas', 2), ('03', 'Agro e fazendas', 2),
    ('10', 'Indústria de alimentos', 2), ('11', 'Indústria de alimentos', 2),
    ('41', 'Construção', 3), ('42', 'Construção', 3), ('43', 'Construção', 3),
    ('49', 'Transporte', 3), ('50', 'Transporte', 3), ('51', 'Transporte', 3), ('52', 'Transporte', 3), ('53', 'Transporte', 3),
    ('77', 'Serviços', 3), ('78', 'Serviços', 3), ('79', 'Turismo', 2), ('80', 'Serviços', 2), ('82', 'Serviços', 3),
    ('90', 'Lazer e eventos', 2), ('91', 'Lazer e eventos', 2), ('92', 'Lazer e eventos', 2), ('93', 'Lazer e eventos', 2),
    ('95', 'Serviços', 3), ('96', 'Serviços', 2), ('88', 'Assistência social', 1), ('97', 'Serviços', 3),
]
RAMOS.sort(key=lambda x: -len(x[0]))


# MEI com estas CNAEs não entra (decisões do dono, 17/12): 0161-0/03 = serviço de preparação de terreno, cultivo e colheita;
# 8599-6/04 = treinamento em desenvolvimento profissional e gerencial; 8599-6/99 = outras atividades de ensino não especificadas.
EXCLUIR_MEI = {'0161003', '8599604', '8599699'}


# Concorrentes (script 91, lote 5): quem vende o que a HIGIVARO vende, no mesmo raio. CNAE principal ou secundária.
CONC_DIRETO = {'4649408', '4649409', '4789005'}  # atacado de higiene e limpeza (com ou sem fracionamento) e varejo de saneantes
CONC_FABRICA = {'2061400', '2062200'}            # fábrica de sabões/detergentes e de produtos de limpeza
CONC_EMBALAGEM = {'4686902'}                    # atacado de embalagens (descartáveis)


def nivel_concorrente(principal, secundarias):
    if principal in CONC_DIRETO:
        return 'direto'
    if principal in CONC_FABRICA:
        return 'fabricante'
    if principal in CONC_EMBALAGEM:
        return 'embalagens'
    if CONC_DIRETO & set(secundarias):
        return 'tambem'
    return None


def secundarias(campo):
    return [x for x in re.split(r'\D+', campo or '') if len(x) == 7]


def interessa(cnae):
    """Decisão do dono (17/12): só prioridade 1 e 2 e o transporte; o resto não entra no banco."""
    nome, pri = ramo(cnae)
    return pri in (1, 2) or nome == 'Transporte'


def ramo(cnae):
    for pre, nome, pri in RAMOS:
        if cnae.startswith(pre):
            return nome, pri
    if cnae[:2].isdigit() and 5 <= int(cnae[:2]) <= 33:
        return 'Indústria', 3
    return 'Outros', 3


def fone(ddd, num):
    ddd, num = re.sub(r'\D', '', ddd or ''), re.sub(r'\D', '', num or '')
    if len(num) < 8 or not ddd:
        return None
    ddd = ddd[-2:]
    if len(num) == 8 and num[0] in '6789':
        num = '9' + num  # celular antigo sem o 9
    return f'({ddd}) {num[:-4]}-{num[-4:]}'


def limpa_nome(t):
    t = re.sub(r'\s+', ' ', (t or '').strip())
    t = re.sub(r'\s*\d{11}$', '', t)  # CPF no fim do nome do empresário individual
    return t or None


def data(t):
    t = (t or '').strip()
    return f'{t[:4]}-{t[4:6]}-{t[6:8]}' if re.fullmatch(r'(19|20)\d{6}', t) and t[4:6] != '00' and t[6:8] != '00' else None


SO_CONC = [False]


def main():
    cidades = {}
    with open(os.path.join(AQUI, 'prospeccao_cidades.csv'), encoding='utf-8') as f:
        for r in csv.DictReader(f, delimiter=';'):
            if int(r['km']) <= RAIO:
                cidades[r['siafi'].zfill(4)] = (r['cidade'], r['uf'], int(r['km']))
    if TESTE_DIR:
        mes, est, emp = 'teste', sorted(n for n in os.listdir(TESTE_DIR) if n.startswith('Estabelecimentos')), \
            sorted(n for n in os.listdir(TESTE_DIR) if n.startswith('Empresas'))
    else:
        mes, est, emp = ultima_base()
        cfg = (sql("select coalesce(prospeccao_config->>'base', '') base, coalesce(prospeccao_config->>'concorrentes_base', '') cb "
                   "from public.company_settings where id = 1") or [{}])[0]
        if cfg.get('base') == mes and not FORCAR:
            if cfg.get('cb') == mes:
                print(f'Base {mes} já importada. Nada a fazer.')
                return
            SO_CONC[0] = True
            print(f'Base {mes} já importada na prospecção; falta só a lista de concorrentes.')
    print(f'Base da Receita: {mes} · cidades no raio de {RAIO} km: {len(cidades)} · arquivos: {len(est)} + {len(emp)}')

    tmp = tempfile.mkdtemp()
    cod = os.path.join(tmp, 'municipios.txt')
    open(cod, 'w').write('\n'.join(cidades) + '\n')
    est_ok = os.path.join(tmp, 'est.txt')
    open(est_ok, 'wb').close()
    t0 = time.time()

    def um_est(nome):
        z = baixar(mes, nome, tmp)
        # $6 = situação cadastral (02 = ativa), $21 = município (código da Receita)
        filtrar(z, 'NR==FNR{m[$1];next} ($6=="02") && ($21 in m)', cod, est_ok + '.' + nome)
        if not TESTE_DIR:
            os.remove(z)
        return nome

    with ThreadPoolExecutor(3) as ex:
        for n in ex.map(um_est, est):
            print(f'  lido {n} ({int(time.time() - t0)} s)')
    linhas = []
    for n in est:
        with open(est_ok + '.' + n, 'rb') as f:
            linhas += f.read().decode('latin-1').splitlines()
    print(f'Estabelecimentos ativos no raio: {len(linhas)}')
    conc = []
    for l in linhas:
        c = campos(l)
        if len(c) >= 28:
            nv = nivel_concorrente(c[11].strip(), secundarias(c[12]))
            if nv:
                conc.append((l, nv))
    print(f'Concorrentes no raio (CNAE de limpeza, fábrica ou embalagens): {len(conc)}')
    linhas = [] if SO_CONC[0] else [l for l in linhas if interessa(campos(l)[11].strip())]
    print(f'Dos ramos que interessam (prioridade 1 e 2 + transporte): {len(linhas)}')

    basicos = sorted({l.split('";"', 1)[0].lstrip('"') for l in linhas} | {l.split('";"', 1)[0].lstrip('"') for l, _ in conc})
    chaves = os.path.join(tmp, 'basicos.txt')
    open(chaves, 'w').write('\n'.join(basicos) + '\n')
    emp_ok = os.path.join(tmp, 'emp.txt')

    def um_emp(nome):
        z = baixar(mes, nome, tmp)
        filtrar(z, 'NR==FNR{b["\\""$1];next} ($1 in b)', chaves, emp_ok + '.' + nome)
        if not TESTE_DIR:
            os.remove(z)
        return nome

    with ThreadPoolExecutor(3) as ex:
        list(ex.map(um_emp, emp))
    empresas = {}
    for n in emp:
        with open(emp_ok + '.' + n, 'rb') as f:
            for l in f.read().decode('latin-1').splitlines():
                c = campos(l)
                if len(c) >= 6:
                    empresas[c[0]] = (limpa_nome(c[1]), c[2], c[5])
    mei = set()
    if not TESTE_DIR or os.path.exists(os.path.join(TESTE_DIR, 'Simples.zip')):
        z = baixar(mes, 'Simples.zip', tmp)
        sim_ok = os.path.join(tmp, 'simples.txt')
        filtrar(z, 'NR==FNR{b["\\""$1];next} ($1 in b)', chaves, sim_ok)
        with open(sim_ok, 'rb') as f:
            for l in f.read().decode('latin-1').splitlines():
                c = campos(l)
                if len(c) >= 5 and c[4] == 'S' and not (len(c) >= 7 and c[6].strip('0 ')):
                    mei.add(c[0])
    cnaes = {}
    z = baixar(mes, 'Cnaes.zip', tmp)
    with zipfile.ZipFile(z) as zz:
        for l in zz.read(zz.namelist()[0]).decode('latin-1').splitlines():
            c = campos(l)
            if len(c) == 2:
                cnaes[c[0]] = c[1]
    print(f'Empresas com razão social: {len(empresas)} · MEI: {len(mei)} · CNAEs: {len(cnaes)}')

    PORTE = {'01': 'ME', '03': 'EPP', '05': 'DEMAIS'}
    regs = []
    fora_mei = 0
    for l in linhas:
        c = campos(l)
        if len(c) < 28:
            continue
        b = c[0]
        cid = cidades.get(c[20])
        if not cid:
            continue
        rz, nat, porte = empresas.get(b, (None, '', ''))
        cn = c[11].strip()
        if b in mei and cn in EXCLUIR_MEI:
            fora_mei += 1
            continue
        rm, pri = ramo(cn)
        tipo = c[13].strip()
        regs.append({
            'cnpj': b + c[1] + c[2], 'razao': rz, 'fantasia': (re.sub(r'\s+', ' ', c[4]).strip() or None),
            'cnae': cn, 'cnae_desc': cnaes.get(cn), 'ramo': rm, 'prioridade': pri,
            'mei': b in mei, 'porte': 'MEI' if b in mei else PORTE.get(porte), 'matriz': c[3] == '1',
            'logradouro': ' '.join(x for x in (tipo, c[14].strip()) if x) or None, 'numero': c[15].strip() or None,
            'complemento': re.sub(r'\s+', ' ', c[16]).strip() or None, 'bairro': c[17].strip() or None, 'cep': c[18].strip() or None,
            'cidade': cid[0], 'uf': cid[1], 'municipio': c[20], 'km': cid[2],
            'fone1': fone(c[21], c[22]), 'fone2': fone(c[23], c[24]),
            'email': (c[27].strip().lower() if '@' in c[27] else None), 'abertura': data(c[10]),
        })
    regs_conc = []
    for l, nv in conc:
        c = campos(l)
        b = c[0]
        cid = cidades.get(c[20])
        if not cid:
            continue
        rz, nat, porte = empresas.get(b, (None, '', ''))
        cn = c[11].strip()
        regs_conc.append({
            'cnpj': b + c[1] + c[2], 'razao': rz, 'fantasia': (re.sub(r'\s+', ' ', c[4]).strip() or None), 'cnae': cn, 'cnae_desc': cnaes.get(cn),
            'secundarias': secundarias(c[12]), 'nivel': nv, 'porte': 'MEI' if b in mei else PORTE.get(porte), 'mei': b in mei, 'matriz': c[3] == '1',
            'cidade': cid[0], 'uf': cid[1], 'municipio': c[20], 'km': cid[2], 'abertura': data(c[10]),
            'fone': fone(c[21], c[22]), 'email': (c[27].strip().lower() if '@' in c[27] else None),
        })
    print(f'Concorrentes para gravar: {len(regs_conc)} · diretos: {sum(1 for r in regs_conc if r["nivel"] == "direto")}')
    if not TESTE_DIR:
        for i in range(0, len(regs_conc), 1500):
            lote = json.dumps(regs_conc[i:i + 1500], ensure_ascii=False, separators=(',', ':'))
            sql(f"select public.concorrentes_importar({literal(mes)}, {literal(lote)}::jsonb) r")
        r = sql(f"select public.concorrentes_concluir({literal(mes)}) r")[0]['r']
        r = json.loads(r) if isinstance(r, str) else r
        print(f'Concorrentes gravados; saíram (não estão mais ativos ou mudaram de ramo): {r["sairam"]}')
        if SO_CONC[0]:
            return
    from collections import Counter
    print(f'MEI de CNAE excluída: {fora_mei}')
    print(f'Para gravar: {len(regs)} · com telefone: {sum(1 for r in regs if r["fone1"])} · prioridade 1: {sum(1 for r in regs if r["prioridade"] == 1)}')
    print('Por anel: ' + ', '.join(f'até {k} km: {v}' for k, v in sorted(Counter(min(x for x in (50, 100, 200, 300, 400) if r['km'] <= x) for r in regs).items())))
    if TESTE_DIR:
        json.dump(regs[:50], open(os.path.join(tmp, 'amostra.json'), 'w'), ensure_ascii=False, indent=1)
        print('Teste: nada gravado. Amostra em', os.path.join(tmp, 'amostra.json'))
        return
    novas = total = 0
    for i in range(0, len(regs), 1500):
        lote = json.dumps(regs[i:i + 1500], ensure_ascii=False, separators=(',', ':'))
        r = sql(f"select public.prospeccao_importar({literal(mes)}, {literal(lote)}::jsonb) r")[0]['r']
        r = json.loads(r) if isinstance(r, str) else r
        novas += r['novas']; total += r['total']
    info = json.dumps({'raio_km': RAIO, 'cidades': len(cidades), 'lidas': len(regs), 'novas_rodada': novas})
    r = sql(f"select public.prospeccao_concluir({literal(mes)}, array[{','.join(literal(x) for x in cidades)}]::text[], {literal(info)}::jsonb) r")[0]['r']
    r = json.loads(r) if isinstance(r, str) else r
    print(f'Gravadas: {total} · novas na fila: {novas} · saíram (não estão mais ativas): {r["baixadas"]} · tempo: {int(time.time() - t0)} s')


if __name__ == '__main__':
    try:
        main()
    except Exception as e:
        print('ERRO:', str(e)[:300])
        sys.exit(1)
