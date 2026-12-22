"""ตัววัดผลสคริปต์ลงบิล bill-entry.py (RSI เฟส 3 · 22/12/2569 · โครงเดียวกับ inspection-backtest.py — docs/reference-9arm-live-ai-rsi.md)
เล่นซ้ำบิลซื้อเก่าทุกใบตั้งแต่ --start (ค่าเริ่มต้น 01/10/2569) ผ่าน build() + plan_photos() ของ bill-entry.py — เฉลย = ชีท รับยา + Master + _ดัชนีบิล.csv
  python -B scripts/bill-backtest.py [--only <เลขบิลบางส่วน>] [--start 01/10/2569] [--no-history] [--note "ลองอะไร"]
                                     [--out <txt> รายงานเต็ม] [--history <csv> ทดสอบตัวตรวจ]
อ่านอย่างเดียว: สำเนา Excel 3 ไฟล์ไป temp · รูปเป็นไฟล์ว่างใน temp · ไม่แตะ DB/ไฟล์จริง/โฟลเดอร์พัก (INBOX ของ bill-entry ชี้ temp ระหว่างรัน)
รอบ = บล็อกแถวติดกันในชีท รับยา ที่วันรับ (O) เดียวกัน — ตามตำแหน่งที่ลงจริง (มีรอบลงย้อนหลังแทรก)
  สภาพก่อนรอบ: รับยา/รับเข้า = แถวก่อนบล็อก · Master = ตัดแถวที่ (รหัส,lot,บิล) อยู่ในบล็อกนี้หรือหลังจากนั้น · ดัชนี = บิลที่ลงก่อนบล็อก
  เล่นทีละบิลซื้อ (บิล+บริษัท) · ไม่ใส่วันแจ้งสั่ง ให้สคริปต์หาเอง
สถานะบิล: ผ่าน (ทุกช่องตรง) · ไม่ตรง · หยุดถูก (สคริปต์หยุดให้ทำมือ และเฉลยเป็นยาใหม่/เปลี่ยนบริษัท S≠R จริง) · หยุดผิด · เฉลยใช้ไม่ได้
เทียบ: A วันแจ้งสั่ง · C รูปแบบ · D ชื่อยา · K หน่วย · S บริษัทก่อนหน้า · แถวต้นแบบ Master · ชื่อรูปปลายทาง · ดัชนีบิล 11 ช่องแรก
คะแนน (บิลผ่าน+หยุดถูก, แถวตรง, -ช่องกรอกเอง) · แย่กว่าครั้งที่ดีที่สุด = exit 1 (loop ใช้ตัดสินว่าทิ้งการแก้นั้น)
  แถวตรง = รายการที่ A/C/D/K/S/ต้นแบบ ตรงหมด (ไม่นับบิลหยุดถูก) · ช่องกรอกเอง = label · codes · lot · name · short · req ที่สคริปต์หาไม่ได้
นับตรงแบบเปิดเผย (รายงานจำนวนทุกครั้ง ไม่ซ่อน): ประเภทดัชนี "การซื้อ" = "ซื้อ" (ดัชนีเก่า) · ชื่อย่อในชื่อรูปเฉลยที่เป็น "ชื่อที่เคยใช้" = ชื่อมาตรฐาน
ทดสอบไม่ได้: ด่านยอดรวมบิล (เฉลยไม่มียอดบิลแยก) · เขียน Excel/xlsm_verify/นำเข้า/ใบส่งบิล/po_match — ตรวจในรอบบิลจริง
"""
import csv, datetime, importlib.util, os, re, shutil, subprocess, sys, tempfile
from collections import Counter

sys.stdout.reconfigure(encoding='utf-8')
HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('bill_entry', os.path.join(HERE, 'bill-entry.py'))
be = importlib.util.module_from_spec(spec)
spec.loader.exec_module(be)
ie, k, Stop = be.ie, be.k, be.Stop
from bill_handover import arg, short  # noqa: E402

RSI = r'C:\Users\PRH0000484\Desktop\ยอดคงคลัง\RSI'
HISTORY = arg('--history') or os.path.join(RSI, 'ลงบิล_backtest.csv')
REPORT = os.path.join(RSI, 'ลงบิล_backtest_ล่าสุด.txt')
TRIED = os.path.join(RSI, 'ลงบิล_ลองแล้ว.md')   # ลองอะไรแล้วได้/ไม่ได้ — อ่านก่อนแก้ จดหลังรัน
COLS = ['วันที่รับ', 'เลขที่บิล', 'บริษัท', 'รหัส', 'รายการยา', 'Lot', 'Exp', 'จำนวน', 'หน่วย', 'ประเภท', 'เอกสาร']
POLICY_S = datetime.date(2026, 12, 22)   # วันเริ่มกติกา สลับบริษัท = S บริษัทเดิม
NEW_STOP, CHANGE_STOP = ('ไม่มีใน Master',), ('≠ Master!Q', 'ไม่เคยมีแถว')


def norm(v):
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return str(v if v is not None else '').strip()


def iso(v):
    if isinstance(v, datetime.datetime):
        return v.date().isoformat()
    s = k(v)
    return '-' if s == '-' else None


def parts_of(bn):
    """<ปปปป-ดด-วว>_<บิล>_<ชื่อย่อ>[_<label>]_<ท้าย>.<นามสกุล> → dict · แบบอื่น = None"""
    stem, ext = os.path.splitext(bn)
    p = stem.split('_')
    if len(p) not in (4, 5):
        return None
    return {'short': p[2], 'label': p[3] if len(p) == 5 else '', 'tail': p[-1], 'stem': p}


def blocks(recv, start_day):
    """[(แถวแรก, วันรับ, [แถว…])] บล็อกแถวติดกันวันรับเดียวกัน ตั้งแต่แถวแรกที่วันรับ ≥ start_day"""
    rows = [i for i in sorted(recv) if recv[i][3] not in (None, '')]
    first = next((i for i in rows if isinstance(recv[i][14], datetime.datetime) and recv[i][14].date() >= start_day), None)
    out = []
    for i in rows:
        if first is None or i < first:
            continue
        d = recv[i][14].date() if isinstance(recv[i][14], datetime.datetime) else None
        if out and d and out[-1][1] == d and out[-1][2][-1] == i - 1:
            out[-1][2].append(i)
        elif d:
            out.append((i, d, [i]))
    return out


def replay_bill(day, bill, co, trows, st, ctx, tmp):
    """เล่นบิลเดียว → dict ผล"""
    res = {'day': day, 'bill': bill, 'co': co, 'manual': 0, 'mk': Counter(), 'rows': len(trows), 'rows_ok': 0, 'cols': Counter(),
           'skipped': 0, 'alias': 0, 'spell': 0, 'nolabel': 0, 'policy_s': 0, 'free': 0, 'switch_old': 0, 'why': []}
    std, alias = ctx['table']
    lines = []
    for _, r in trows:
        exp = r[6].date().isoformat() if isinstance(r[6], datetime.datetime) else k(r[6])
        lines.append({'code': k(r[1]), 'lot': k(r[5]), 'exp': exp, 'qty': r[9], 'price': r[11], 'total': r[12]})
    if any(x['qty'] in (None, '') or x['price'] in (None, '') or x['total'] in (None, '') for x in lines):
        res.update(status='เฉลยใช้ไม่ได้', why=['จำนวน/ราคา/ยอดว่างในชีท รับยา'])
        return res
    b = {'bill': bill, 'company': co, 'po': k(trows[0][1][8]), 'type': 'ซื้อ', 'note': 'เทียบ (backtest)', 'lines': lines,
         'total': round(sum(float(x['total']) for x in lines), 2)}

    # รูปเฉลย: แถวดัชนีของบิลนี้ วันรับนี้ ไม่ใช่รูปตรวจรับ
    keys = {(x['code'], x['lot']) for x in lines}
    truth = [r for r in ctx['index'] if r['เลขที่บิล'].strip() == bill and r['วันที่รับ'].strip() == short(day)
             and r['เอกสาร'].strip() != 'รูปตรวจรับ' and (r['รหัส'].strip(), r['Lot'].strip()) in keys]
    # แถวของแถมในบิลซื้อ (รหัส+lot เดียวกับแถวซื้อ เช่น ยูนีซัน 80+16) ไม่ใช่ขอบเขตสคริปต์ลงบิล (ทำใบของแถม) → ไม่นับ แจ้งจำนวน
    res['free'] = sum(1 for r in truth if r['ประเภท'].strip() not in ('ซื้อ', 'การซื้อ'))
    truth = [r for r in truth if r['ประเภท'].strip() in ('ซื้อ', 'การซื้อ')]
    by_photo = {}
    for r in truth:
        by_photo.setdefault(os.path.basename(r['ไฟล์รูป'].strip()), []).append(r)
    bdir = os.path.join(tmp, f'b{ctx["n"]}')
    inbox, dest = os.path.join(bdir, 'inbox'), os.path.join(bdir, 'dest')
    os.makedirs(inbox)
    photos, want_names, kept, labels, need_label, multi, single = [], [], [], {}, set(), [], []
    codes_b = {x['code'] for x in lines}
    pm = re.match(r'(\d+\.\d+)/', b['po'])
    for bn, rs in by_photo.items():
        pp = parts_of(bn)
        if not pp:
            res['skipped'] += 1
            continue
        kept += rs
        src = os.path.join(inbox, bn)
        open(src, 'wb').close()
        doc = rs[0]['เอกสาร'].strip()
        p = {'file': src, 'doc': doc}
        lp = {(r['รหัส'].strip(), r['Lot'].strip()) for r in rs}
        cp = {c for c, _ in lp}
        if cp != codes_b:
            p['codes'] = sorted(cp)
            res['manual'] += 1
            res['mk']['codes'] += 1
        sel = {(x['code'], x['lot']) for x in lines if x['code'] in cp}
        lots = {lot for _, lot in lp}
        # lot: จำเป็นเมื่อต้องกรองรายการ · หรือ COA ที่เฉลยตั้งชื่อท้าย COA-<lot> (ใส่ lot ได้ชื่ออัตโนมัติ — ส่วนใหญ่เฉลยท้ายแค่ COA)
        if len(lots) == 1 and (sel != lp or (doc == 'COA' and pp['tail'] == f'COA-{next(iter(lots))}')):
            p['lot'] = next(iter(lots))
            res['manual'] += 1
            res['mk']['lot'] += 1
        auto = f'PO{pm.group(1)}' if doc == 'PO' and pm else f'COA-{p["lot"]}' if doc == 'COA' and p.get('lot') else doc
        if pp['tail'] != auto and not (doc == 'COA' and p.get('lot')):   # COA+lot คนใส่ lot แล้วได้ชื่ออัตโนมัติ — เฉลยแบบอื่นนับชื่อรูปไม่ตรง
            p['name'] = pp['tail']
            res['manual'] += 1
            res['mk']['name'] += 1
        if len(cp) == 1:
            c = next(iter(cp))
            need_label.add(c)
            single.append((p, c, pp['label']))
        else:
            multi.append((p, [x['code'] for x in lines if x['code'] in cp], pp))
        photos.append(p)
        s = pp['short']
        if co in std and s != std[co] and s in alias.get(co, ()):
            pp['stem'][2] = std[co]
            res['alias'] += 1
        want_names.append('_'.join(pp['stem']) + os.path.splitext(bn)[1])
    # label รายการ = label ที่รูปยาเดียวของรหัสนั้นใช้บ่อยสุด · รูปที่ใช้ label อื่น = ใส่ "label" ที่รูป (กรอกเอง +1)
    for c in dict.fromkeys(c for _, c, _ in single):
        got = Counter(lb for _, c2, lb in single if c2 == c and lb)
        if got:
            labels[c] = got.most_common(1)[0][0]
    for p, c, lb in single:
        if lb and lb != labels.get(c):
            p['label'] = lb
            res['manual'] += 1
            res['mk']['label'] += 1
    # รูปหลายยา (user ตัดสิน 22/12/2569 = ใส่ label รวมแบบเดิม): สคริปต์ต่อ label รายการด้วย - (≤4 ยา) / <n>รายการ (≥5)
    # ต่อแล้วได้เฉลย = ไม่ต้องกรอก · ไม่ได้ = ใส่ "label" ที่รูป (กรอกเอง +1) · เฉลยไม่มี label (สคริปต์รุ่นก่อนตั้ง ธ.ค.) = ใส่ label รวมตามกติกา
    #   แล้วนับตรงแบบเปิดเผย (nolabel) ไม่ปรับเฉลย
    for p, cs, pp in multi:
        cs = list(dict.fromkeys(cs))
        auto = f'{len(cs)}รายการ' if len(cs) >= 5 else '-'.join(labels[c] for c in cs) if all(c in labels for c in cs) else None
        if not pp['label']:
            res['nolabel'] += 1
            want_names[photos.index(p)] = ('ไม่มี label', '_'.join(pp['stem']) + os.path.splitext(p['file'])[1])
            if auto is None:
                for c in cs:
                    need_label.add(c)
        elif auto != pp['label']:
            p['label'] = pp['label']
            res['manual'] += 1
            res['mk']['label'] += 1
    for x in lines:
        if x['code'] in need_label:
            x['label'] = labels.get(x['code']) or x['code']
    res['manual'] += len(need_label)
    res['mk']['label'] += len(need_label)
    if photos:
        b['photos'] = photos
        if co not in std and co not in ctx['hist']:
            b['short'] = parts_of(os.path.basename(kept[0]['ไฟล์รูป'].strip()))['short']
            res['manual'] += 1
            res['mk']['short'] += 1

    inp = {'date': short(day), 'bills': [b]}
    tA = {(x['code'], x['lot']): iso(r[0]) for x, (_, r) in zip(lines, trows)}
    try:
        for _ in range(len(lines) + 1):
            try:
                out = be.build(inp, day, st['recv'], st['recv_last'], ctx['names'], st['master'], ctx['master_last'],
                               st['inrows'], ctx['reqs'], ctx['po_rows'], ctx['vx_rows'])
                break
            except Stop as e:
                msg = str(e)
                c = msg.split(' ')[0].rstrip(':')
                if 'ไม่พบวันที่แจ้งสั่ง' in msg and not any(x.get('req') for x in lines if x['code'] == c):
                    for x in lines:
                        if x['code'] == c:
                            x['req'] = short(datetime.date.fromisoformat(tA[(c, x['lot'])])) \
                                if tA[(c, x['lot'])] not in (None, '-') else '-'
                    res['manual'] += 1
                    res['mk']['req'] += 1
                    continue
                new = any(s in msg for s in NEW_STOP) and c not in st['codes']
                chg = any(s in msg for s in CHANGE_STOP) and any(k(r[1]) == c and k(r[18]) != k(r[17]) for _, r in trows)
                # เฉลยก่อนกติกา 22/12 ไม่ติดธง (S=R) แต่บริษัทบนบิลไม่เคยส่งรหัสนี้มาก่อน = สลับบริษัทจริง หยุดถูก (นับแบบเปิดเผย)
                if not chg and day < POLICY_S and 'เปลี่ยนบริษัท ทำมือ' in msg and 'หน่วยครั้งก่อน' not in msg \
                        and not any(k(r[1]) == c and be.co_key(r[17]) == be.co_key(co) for r in st['recv'].values()):
                    chg = True
                    res['switch_old'] += 1
                res.update(status='หยุดถูก' if new or chg else 'หยุดผิด', why=[msg[:160]])
                return res
        else:
            res.update(status='หยุดผิด', why=['วนถามวันแจ้งสั่งเกินจำนวนรายการ'])
            return res
        be.INBOX = {'ซื้อ': inbox, 'คืน': inbox}
        ph_out, idx_out = [], []
        if photos:
            try:
                ph_out, idx_out, _ = be.plan_photos(inp, out['lines'], day, st['index_path'], dest, shorts=std)
            except Stop as e:
                res.update(status='หยุดผิด', why=[f'รูป: {str(e).replace(inbox + os.sep, "")[:150]}'])
                return res
    except (ValueError, KeyError, TypeError) as e:   # สคริปต์จริงก็ล้มแบบนี้ (เช่น exp "-" ของถุงซิป) = หยุดผิด ไม่ใช่เฉลยเสีย
        res.update(status='หยุดผิด', why=[f'สคริปต์ error {type(e).__name__}: {str(e)[:120]}'])
        return res

    # เทียบรายการ
    for ln, (_, r) in zip(out['lines'], trows):
        pos = ctx['mpos'].get((ln['code'], ln['lot'], ln['bill']))
        ttpl = max((i for i in ctx['mrows'].get(ln['code'], []) if pos and i < pos and i in st['master']), default=None)
        checks = {'A วันแจ้งสั่ง': (ln['req'], tA[(ln['code'], ln['lot'])]), 'C รูปแบบ': (ln['form'], k(r[2])),
                  'D ชื่อยา': (ln['name'], k(r[3])), 'K หน่วย': (ln['unit'], k(r[10])), 'S บริษัทก่อนหน้า': (ln['prev'], k(r[18])),
                  'ต้นแบบ Master': (ln['tpl'], ttpl)}
        bad = [c for c, (g, w) in checks.items() if w is not None and g != w]
        # กติกาใหม่ 22/12/2569 (user สั่งแจ้งในระบบว่าเปลี่ยนบริษัท): สลับบริษัท → S = บริษัทเดิม · เฉลยก่อนหน้านั้นลง S = R ไว้
        if 'S บริษัทก่อนหน้า' in bad and ln['prev'] != ln['co'] and k(r[18]) == ln['co'] and day < POLICY_S:
            bad.remove('S บริษัทก่อนหน้า')
            res['policy_s'] += 1
        for c in bad:
            res['cols'][c] += 1
            res['why'].append(f'{ln["code"]} {c}: {checks[c][0]!r}→เฉลย {checks[c][1]!r}')
        res['rows_ok'] += not bad
    # เทียบรูป + ดัชนี
    got_names = [os.path.basename(p['dst']) for p in ph_out]
    for i, w in enumerate(want_names):   # เฉลยไม่มี label: เทียบส่วนอื่นของชื่อ (ตัด label ที่สคริปต์ใส่ออก)
        if isinstance(w, tuple) and i < len(got_names):
            g = os.path.splitext(got_names[i])
            gp = g[0].split('_')
            want_names[i] = got_names[i] if len(gp) == 5 and '_'.join(gp[:3] + gp[4:]) + g[1] == w[1] else w[1]
    if got_names != want_names:
        res['cols']['ชื่อรูป'] += sum(1 for a, w in zip(got_names, want_names) if a != w) + abs(len(got_names) - len(want_names))
        res['why'] += [f'รูป {a}→เฉลย {w}' for a, w in zip(got_names, want_names) if a != w][:2]

    def tup(row):
        t = [norm(v) for v in row[:11]]
        return tuple(t)

    want = []
    for r in kept:
        t = list(tup([r[c] for c in COLS]))
        if t[9] == 'การซื้อ':
            t[9] = 'ซื้อ'
            res['spell'] += 1
        want.append(tuple(t))
    got = [tup(x) for x in idx_out]
    if Counter(want) != Counter(got):
        wk = {(t[3], t[5], t[10]): t for t in want}
        gk = {(t[3], t[5], t[10]): t for t in got}
        for key in wk.keys() | gk.keys():
            if key not in gk or key not in wk:
                res['cols']['ดัชนีแถวขาด/เกิน'] += 1
                res['why'].append(f'ดัชนี {key[0]} lot {key[1]} {"เกิน" if key in gk else "ขาด"} · {os.path.basename(key[2])[:70]}')
                continue
            for j in range(11):
                if wk[key][j] != gk[key][j]:
                    res['cols'][f'ดัชนี:{COLS[j]}'] += 1
                    res['why'].append(f'ดัชนี {key[0]} {COLS[j]}: {gk[key][j]!r}→เฉลย {wk[key][j]!r}')
    res['status'] = 'ผ่าน' if not res['cols'] else 'ไม่ตรง'
    return res


def git_rev():
    try:
        sha = subprocess.run(['git', 'rev-parse', '--short', 'HEAD'], cwd=HERE, capture_output=True, text=True).stdout.strip()
        dirty = subprocess.run(['git', 'status', '--porcelain', '--', 'scripts/bill-entry.py'], cwd=os.path.dirname(HERE),
                               capture_output=True, text=True).stdout.strip()
        return sha + ('+แก้ค้าง' if dirty else '')
    except OSError:
        return '?'


def main():
    only = arg('--only')
    start = ie.parse_th(arg('--start') or '01/10/2569')
    tmp = tempfile.mkdtemp(prefix='bill-backtest-')
    results, out_scope = [], 0
    try:
        src = {}
        for key, path in (('recv', be.RECV), ('stock', be.STOCK), ('report', be.REPORT)):
            src[key] = os.path.join(tmp, os.path.basename(path))
            shutil.copy2(path, src[key])
        recv, _ = be.read_recv_rows(src['recv'])
        names, master, inrows = be.read_stock(src['stock'])
        master_last = be.table_last_row(src['stock'], 'Master')
        with open(ie.INDEX, encoding='utf-8-sig', newline='') as f:
            rd = csv.DictReader(f)
            fields, index = rd.fieldnames, list(rd)
        mpos, mrows = {}, {}
        for i in range(2, master_last + 1):
            r = master.get(i)
            if r and r[5] not in (None, ''):
                mpos[(k(r[5]), k(r[10]), k(r[17]))] = i
                mrows.setdefault(k(r[5]), []).append(i)
        rkey = {i: (k(r[1]), k(r[5]), k(r[7])) for i, r in recv.items() if r[3] not in (None, '')}
        bill_first = {}
        for i in sorted(recv):
            bill_first.setdefault(k(recv[i][7]), i)
        ctx = {'names': names, 'master_last': master_last, 'reqs': be.req_dates(src['report']), 'po_rows': be.read_csv(be.PO_CSV),
               'vx_rows': be.read_csv(be.VX_CSV), 'table': ie.short_table(), 'index': index, 'mpos': mpos, 'mrows': mrows, 'n': 0}
        for s, day, rows in blocks(recv, start):
            groups = {}
            for i in rows:
                r = recv[i]
                if k(r[4]) == 'การซื้อ':
                    groups.setdefault((k(r[7]), k(r[17])), []).append((i, r))
            if not only:
                out_scope += len({k(recv[i][7]) for i in rows if k(recv[i][4]) != 'การซื้อ'} - {b for b, _ in groups})
            else:
                groups = {g: v for g, v in groups.items() if only in g[0]}
            if not groups:
                continue
            later = {key for i, key in rkey.items() if i >= s}
            mst = {i: r for i, r in master.items() if not (r and (k(r[5]), k(r[10]), k(r[17])) in later)}
            idx_path = os.path.join(tmp, f'index_{s}.csv')

            def known(r):
                bf = bill_first.get(r['เลขที่บิล'].strip())
                if bf is not None:
                    return bf < s
                try:
                    return ie.parse_th(r['วันที่รับ']) < day
                except Exception:
                    return False
            with open(idx_path, 'w', encoding='utf-8-sig', newline='') as f:
                w = csv.DictWriter(f, fieldnames=fields)
                w.writeheader()
                w.writerows(r for r in index if known(r))
            last = max(i for i, r in recv.items() if i < s and r[3] not in (None, ''))
            st = {'recv': {i: r for i, r in recv.items() if i < s}, 'recv_last': last,
                  'inrows': {i: r for i, r in inrows.items() if i < s}, 'master': mst, 'index_path': idx_path,
                  'codes': {k(r[5]) for i, r in mst.items() if r and i <= master_last and r[5] not in (None, '')}}
            ctx['hist'] = ie.short_history(idx_path)
            for (bill, co), trows in groups.items():
                ctx['n'] += 1
                results.append(replay_bill(day, bill, co, trows, st, ctx, tmp))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    usable = [r for r in results if r['status'] != 'เฉลยใช้ไม่ได้']
    st_n = Counter(r['status'] for r in results)
    passed = st_n['ผ่าน'] + st_n['หยุดถูก']
    scored = [r for r in usable if r['status'] != 'หยุดถูก']
    rows_t = sum(r['rows'] for r in scored)
    rows_ok = sum(r['rows_ok'] for r in scored)
    manual = sum(r['manual'] for r in usable)
    cols = sum((r['cols'] for r in usable), Counter())
    stops = Counter(re.sub(r'[\d.,]+|\(.*?\)|\S+ ≠ \S+', '…', r['why'][0].split(': ', 1)[-1])[:50]
                    for r in results if r['status'] == 'หยุดผิด')
    lines = [f'backtest ลงบิล {datetime.datetime.now():%d/%m/%Y %H:%M} · โค้ด {git_rev()} · ตั้งแต่ {short(start)}',
             f'บิลผ่าน {passed}/{len(usable)} (ผ่าน {st_n["ผ่าน"]} · หยุดถูก {st_n["หยุดถูก"]}) · แถวตรง {rows_ok}/{rows_t}'
             f' · ช่องกรอกเอง {manual} · ไม่ตรง {st_n["ไม่ตรง"]} · หยุดผิด {st_n["หยุดผิด"]}'
             + (f' · เฉลยใช้ไม่ได้ {st_n["เฉลยใช้ไม่ได้"]}' if st_n['เฉลยใช้ไม่ได้'] else '')
             + (f' · นอกขอบเขต (ไม่ใช่บิลซื้อ) {out_scope} บิล' if out_scope else ''),
             'นับตรงแบบเปิดเผย: ประเภทดัชนี การซื้อ→ซื้อ {} แถว · ชื่อย่อเฉลยนับตามตาราง {} รูป · รูปชื่อแบบเก่าข้าม {} รูป'
             ' · รูปหลายยาเฉลยไม่มี label (เทียบไม่นับ label) {} รูป · สลับบริษัทเฉลยเก่า S=R (กติกา 22/12 ใส่ S บริษัทเดิม) {} แถว'.format(
                 sum(r['spell'] for r in results), sum(r['alias'] for r in results), sum(r['skipped'] for r in results),
                 sum(r['nolabel'] for r in results), sum(r['policy_s'] for r in results)),
             'ไม่นับแบบเปิดเผย: แถวดัชนีของแถมในบิลซื้อ {} แถว · สลับบริษัทจริงที่เฉลยเก่าไม่ติดธง นับหยุดถูก {} บิล'.format(
                 sum(r['free'] for r in results), sum(r['switch_old'] for r in results)),
             'ช่องกรอกเองแยกชนิด: ' + (' · '.join(f'{c} {n}' for c, n in sum((r['mk'] for r in usable), Counter()).most_common()) or '-'),
             'ไม่ตรงรายช่อง: ' +(' · '.join(f'{c} {n}' for c, n in cols.most_common()) or '-'),
             'หยุดผิดแยกสาเหตุ: ' + (' · '.join(f'{c} {n}' for c, n in stops.most_common()) or '-'), '']
    for r in results:
        if r['status'] != 'ผ่าน':
            lines.append(f'{r["day"]:%d/%m/}{r["day"].year + 543} {r["status"]:<6} {r["bill"]} ({r["co"][:28]}) {r["rows_ok"]}/{r["rows"]} แถว'
                         + (f' · กรอกเอง {r["manual"]}' if r['manual'] else '')
                         + ''.join(f'\n    {w}' for w in r['why'][:3]))
    text = '\n'.join(lines)
    shown = text.split('\n')
    full = arg('--out') or REPORT
    print('\n'.join(shown[:60]) + (f'\n… อีก {len(shown) - 60} บรรทัด ดูเต็มใน {full}' if len(shown) > 60 else ''))
    if arg('--out'):
        with open(full, 'w', encoding='utf-8-sig') as f:
            f.write(text + '\n')
    if only or '--no-history' in sys.argv:
        return 0
    os.makedirs(os.path.dirname(HISTORY), exist_ok=True)
    if not arg('--history'):
        with open(REPORT, 'w', encoding='utf-8-sig') as f:
            f.write(text + '\n')
    prev = []
    if os.path.exists(HISTORY):
        with open(HISTORY, encoding='utf-8-sig', newline='') as f:
            prev = list(csv.DictReader(f))
    score = (passed, rows_ok, -manual)
    best = max(((int(p['บิลผ่าน']), int(p['แถวตรง']), -int(p['ช่องกรอกเอง'])) for p in prev), default=None)
    new = not os.path.exists(HISTORY)
    with open(HISTORY, 'a', encoding='utf-8-sig', newline='') as f:
        w = csv.writer(f, lineterminator='\r\n')
        if new:
            w.writerow(['เวลา', 'โค้ด', 'บิลผ่าน', 'บิลทั้งหมด', 'แถวตรง', 'แถวทั้งหมด', 'ช่องกรอกเอง', 'หมายเหตุ'])
        w.writerow([f'{datetime.datetime.now():%Y-%m-%d %H:%M}', git_rev(), passed, len(usable), rows_ok, rows_t, manual, arg('--note') or ''])
    if best is None:
        print('\nบันทึกคะแนนแรก →', HISTORY)
    elif score < best:
        print(f'\n⛔ แย่กว่าครั้งที่ดีที่สุด {best} → ทิ้งการแก้ครั้งนี้ แล้วจดลงหมวด ❌ ใน {TRIED}')
        return 1
    else:
        print(f'\n{"ดีขึ้น" if score > best else "เท่าเดิม"} (ดีสุดเดิม บิลผ่าน {best[0]} · แถวตรง {best[1]} · กรอกเอง {-best[2]})')
        print(f'รอบนี้แก้โค้ด หรือมีบิลไม่ผ่านใหม่ → จดเหตุผลลง {TRIED}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
