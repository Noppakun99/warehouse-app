"""GPUID จาก HosXP → ไฟล์ส่วนกลาง ฐานข้อมูลส่วนกลางคลังยา.xlsx — อ่านอย่างเดียว เขียนแค่ CSV แผนในโฟลเดอร์งาน

    python -X utf8 gpu_central.py --work <โฟลเดอร์งาน> [--hx hx_เก่า.csv,hx_ใหม่.csv]

ไฟล์ที่ต้องมีใน --work (เตรียมตาม SKILL.md §ดึง GPU):
  gpu.csv · gpu2tpu.csv   — TMT Concept GPU + Relationship GPUtoTPU (แปลงจาก .xls ด้วย xls2csv.mjs)
  hx_*.csv                — บัญชีเวชภัณฑ์ HosXP (แปลงจาก .xls) · --hx เรียงเก่า→ใหม่ ตัวหลังทับตัวหน้า
  tpu_ro.xlsx             — สำเนา Desktop\\ยอดคงคลัง\\ฐานข้อมูลส่วนกลางคลังยา.xlsx
  stock_ro.xlsm           — สำเนา OneDrive\\ยอดคลังยา_69.xlsm
อ่านตรง: รายงาน5แฟ้ม_DMSIC\\_TPU_ตรวจ.csv (ผล seed-tpu — TPU ที่ชนะต่อ รหัส+บริษัท)

ผล:
  gpu_plan.csv      — ทุกแถวในไฟล์ส่วนกลาง: กลุ่ม เขียนได้ / ต้องตรวจ / คงเดิม / ไม่มีข้อมูล
  gpu_new_rows.csv  — รหัส Master "คงไว้" (ไม่ใช่เวชภัณฑ์มิใช่ยา) ที่ไม่มีแถวในไฟล์ส่วนกลาง → แถวใหม่ + GPU
  gpu_write.csv     — เฉพาะที่จะเขียน (หัวคอลัมน์ ASCII ให้ gpu_write.ps1 อ่าน)

กฎ (memory gpuid-from-hosxp — HosXP ผิดได้):
  เขียนได้ = HosXP ตรง GPU ของ TPU · หรือ HosXP อย่างเดียวแต่ความแรง+รูปแบบตรงชื่อ/ชนิดใน Master
           · หรือ HosXP ไม่มี/แปลงไม่ได้ ใช้ GPU ของ TPU (TPU ที่ seed-tpu ตรวจผ่าน)
  ต้องตรวจ = ส่วนกลางมีค่าแต่ไม่ตรง HosXP · HosXP ≠ GPU ของ TPU · ความแรง/รูปแบบไม่ตรง → user ตัดสิน ห้ามทับเงียบ
"""
import argparse, csv, collections, datetime, glob, os, re
import openpyxl

DMSIC_TPU = r'C:/Users/PRH0000484/Desktop/ยอดคงคลัง/รายงาน5แฟ้ม_DMSIC/_TPU_ตรวจ.csv'
NON_DRUG = 'เวชภัณฑ์มิใช่ยา'

ap = argparse.ArgumentParser()
ap.add_argument('--work', required=True)
ap.add_argument('--hx', help='ไฟล์ HosXP csv คั่นด้วย , เรียงเก่า→ใหม่ (ดีฟอลต์ hx_*.csv ตามชื่อ)')
a = ap.parse_args()
W = a.work.rstrip('/\\') + '/'

clean = lambda v: re.sub(r'\s+', ' ', str(v if v is not None else '')).strip()


def code_of(v):
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    s = clean(v)
    return s[:-2] if re.fullmatch(r'\d+\.0', s) else s


def rcsv(p):
    return list(csv.DictReader(open(p if os.path.isabs(p) else W + p, encoding='utf-8-sig')))


def wcsv(name, rows):
    if not rows:
        if os.path.exists(W + name):
            os.remove(W + name)  # กันไฟล์รอบก่อนค้าง แล้ว gpu_write.ps1 เขียนซ้ำ
        print('  (ไม่มีแถว)', name)
        return
    with open(W + name, 'w', encoding='utf-8-sig', newline='') as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)


# ---- TMT ----
gpu_of_tpu = collections.defaultdict(set)
for r in rcsv('gpu2tpu.csv'):
    gpu_of_tpu[clean(r['TPUID'])].add(clean(r['GPUID']))
gname = {clean(r['TMTID(GPU)']): clean(r['FSN']) for r in rcsv('gpu.csv')}

# ---- HosXP ----
hx_files = a.hx.split(',') if a.hx else sorted(os.path.basename(p) for p in glob.glob(W + 'hx_*.csv'))
if not hx_files:
    raise SystemExit('ไม่พบ hx_*.csv ใน --work')
hx = {}
for fn in hx_files:
    for r in rcsv(fn):
        c = code_of(r['รหัสเวชภัณฑ์'])
        if c:
            hx[c] = dict(r, _file=fn)
print('HosXP', ' → '.join(hx_files), '·', len(hx), 'รหัส')


def hx_gpu(c):
    r = hx.get(c)
    if not r:
        return None, set(), ''
    ids = [clean(r['SKS Code'])] + [clean(x) for x in re.split(r'[,;\s]+', clean(r['TPU List'])) if clean(x)]
    g = set()
    for i in ids:
        if i in gname:
            g.add(i)
        g |= gpu_of_tpu.get(i, set())
    return r, g, ','.join(dict.fromkeys(i for i in ids if i))


# ---- TPU ที่ seed-tpu ตรวจผ่าน (รหัส+บริษัท) ----
seed_tpu = {}
for r in rcsv(DMSIC_TPU):
    if r.get('สถานะ') == 'ผ่าน' and clean(r.get('TPU')):
        seed_tpu[(clean(r['รหัส']), clean(r['บริษัท']))] = (clean(r['TPU']), clean(r.get('ที่มา')))


# ---- ตัวตรวจ ----
def nums(s):
    return {n.rstrip('0').rstrip('.') if '.' in n else n for n in re.findall(r'\d+(?:\.\d+)?', s)}


def strength_ok(name, fsn):
    """ตัวเลขความแรงในชื่อ Master ต้องอยู่ใน FSN ของ GPU (ไม่นับขนาดบรรจุ เช่น 1000เม็ด)"""
    name = re.sub(r'\d+\s*(เม็ด|แคปซูล|cap|tab|ซอง|amp|vial|หลอด|ขวด)', '', name, flags=re.I)
    want = {n for n in nums(name) if n != '0'}
    have = nums(fsn.replace(',', ''))
    return bool(want) and want <= have, want - have


SOLID = r'tablet|capsule|pill|lozenge'
FORM_RULES = {  # ชนิดใน Master → (ต้องมี, ห้ามมี) ใน FSN
    'Tablet': (SOLID, r'injection|syrup|suspension|oral solution|cream|ointment|eye'),
    'Syrup': (None, SOLID + r'|injection|cream|ointment'),
    'Injection': (None, SOLID + r'|syrup|oral|cream|ointment'),
    'Saline': (None, SOLID + r'|syrup|oral solution'),
    'Apply': (None, SOLID + r'|injection|syrup'),
    'Inhaler': (None, SOLID + r'|injection|syrup'),
}


def form_ok(kind, fsn):
    need, bad = FORM_RULES.get(kind, (None, None))
    f = fsn.lower()
    if kind == 'Apply' and re.search(r'vaginal|pessary', f):
        return True  # ยาเหน็บช่องคลอดชนิดเม็ดอยู่หมวด Apply
    if need and not re.search(need, f):
        return False
    return not (bad and re.search(bad, f))


def decide(cur, hxg, own, name, kind):
    """cur = GPU ที่มีอยู่ · hxg = set จาก HosXP · own = set GPU ของ TPU → (กลุ่ม, GPU ที่จะลง, เหตุผล)"""
    single = next(iter(hxg)) if len(hxg) == 1 else ''
    fsn = gname.get(single, '')
    if cur:
        if single == cur or (not single and cur in own):
            return 'คงเดิม', '', 'ตรงกับ HosXP/TPU'
        if not single:
            return 'คงเดิม', '', 'HosXP ไม่มี/หลาย GPU'
        return 'ต้องตรวจ', single, 'ส่วนกลางกับ HosXP ไม่ตรงกัน'
    if single:
        s_ok, miss = strength_ok(name, fsn)
        f_ok = form_ok(kind, fsn)
        if own and single in own:
            return ('เขียนได้' if f_ok else 'ต้องตรวจ'), single, 'HosXP = GPU ของ TPU' + ('' if f_ok else ' · รูปแบบไม่ตรงชนิด ' + kind)
        if own:
            return 'ต้องตรวจ', single, 'HosXP ≠ GPU ของ TPU (' + ','.join(sorted(own)) + ')'
        if s_ok and f_ok:
            return 'เขียนได้', single, 'HosXP · ความแรง+รูปแบบตรง'
        why = []
        if not s_ok:
            why.append('ความแรงไม่ตรง ' + ','.join(sorted(miss)))
        if not f_ok:
            why.append('รูปแบบไม่ตรงชนิด ' + kind)
        return 'ต้องตรวจ', single, 'HosXP · ' + ' · '.join(why)
    if len(own) == 1:
        g = next(iter(own))
        if form_ok(kind, gname.get(g, '')):
            return 'เขียนได้', g, 'HosXP ไม่มี/แปลงไม่ได้ · ใช้ GPU ของ TPU (TMT)'
        return 'ต้องตรวจ', g, 'GPU ของ TPU รูปแบบไม่ตรงชนิด ' + kind
    if len(hxg) > 1:
        return 'ต้องตรวจ', '', 'HosXP ได้หลาย GPU ' + ','.join(sorted(hxg))
    return 'ไม่มีข้อมูล', '', 'ไม่มีใน HosXP' if code_hx_missing else 'HosXP ไม่มี SKS/แปลง GPU ไม่ได้'


def evidence(r, ids, group_why, tpu, tpu_src):
    if not r and not tpu:
        return ''
    parts = []
    if r:
        m = re.match(r'hx_(\d\d)(\d\d)(\d\d)', r['_file'])  # hx_ปปดดวว.csv → วว.ดด.ปป
        label = f'{m.group(3)}.{m.group(2)}.{m.group(1)}' if m else r['_file']
        parts.append(f"HosXP {label} SKS/TPU {ids} → TMT GPUtoTPU")
    if tpu and 'TPU' in group_why:
        parts.append(f'TPU {tpu}' + (f' ({tpu_src})' if tpu_src else ''))
    return ' · '.join(parts) + f' · {datetime.date.today().strftime("%d/%m/")}{datetime.date.today().year + 543}'


# ---- ไฟล์ส่วนกลาง ----
ws = openpyxl.load_workbook(W + 'tpu_ro.xlsx', read_only=True, data_only=True)['GPU_TPU']
hdr, central = None, []
for i, r in enumerate(ws.iter_rows(values_only=True), 1):
    if hdr is None:
        if 'GPUID' in [clean(x) for x in r]:
            hdr = {clean(x): j for j, x in enumerate(r) if x}
            HDR_ROW = i
        continue
    c = code_of(r[hdr['รหัส']])
    if not c:
        continue
    central.append({'row': i, 'code': c, 'kind': clean(r[hdr['ชนิด']]), 'name': clean(r[hdr['รายการยา']]),
                    'unit': clean(r[hdr['หน่วย']]), 'company': clean(r[hdr['บริษัท']]),
                    'gpu': code_of(r[hdr['GPUID']]), 'tpu': code_of(r[hdr['TPUID']])})
GPU_EV = next((h for h in hdr if h.startswith('หลักฐาน GPU')), None)
print('ไฟล์ส่วนกลาง', len(central), 'แถว ·', len({x['code'] for x in central}), 'รหัส · คอลัมน์หลักฐาน GPU:', GPU_EV or 'ยังไม่มี')


def own_tpu(code, comp, k_tpu):
    if k_tpu and k_tpu != '99':
        return k_tpu, 'TPUID ส่วนกลาง'
    return seed_tpu.get((code, comp), ('', ''))


plan, write = [], []
for x in central:
    r, g, ids = hx_gpu(x['code'])
    code_hx_missing = r is None
    tpu, tsrc = own_tpu(x['code'], x['company'], x['tpu'])
    own = gpu_of_tpu.get(tpu, set()) if tpu else set()
    grp, new, why = decide(x['gpu'], g, own, x['name'], x['kind'])
    ev = evidence(r, ids, why, tpu, tsrc) if grp == 'เขียนได้' else ''
    plan.append({'แถว': x['row'], 'รหัส': x['code'], 'ชนิด': x['kind'], 'รายการยา': x['name'], 'หน่วย': x['unit'],
                 'บริษัท': x['company'], 'GPU ส่วนกลาง': x['gpu'], 'GPU จาก HosXP': ','.join(sorted(g)),
                 'TPU ที่ใช้': tpu, 'ที่มา TPU': tsrc, 'GPU จาก TPU': ','.join(sorted(own)),
                 'HosXP ชื่อ': clean(r['ชื่อเวชภัณฑ์']) if r else '', 'HosXP SKS/TPU': ids,
                 'กลุ่ม': grp, 'GPU ที่จะลง': new, 'ชื่อ GPU ที่จะลง': gname.get(new, ''), 'เหตุผล': why, 'หลักฐาน GPU': ev})
    if grp == 'เขียนได้':
        write.append({'op': 'set', 'row': x['row'], 'code': x['code'], 'kind': '', 'name': '', 'unit': '', 'lot': '',
                      'exp': '', 'company': x['company'], 'gpu': new, 'ev': ev})

# ---- รหัส Master ที่ไม่มีแถวในส่วนกลาง ----
wb = openpyxl.load_workbook(W + 'stock_ro.xlsm', read_only=True, data_only=True)
rows = list(wb['Master'].iter_rows(values_only=True))
H = {clean(h): i for i, h in enumerate(rows[0]) if h}
col = lambda p: next(i for h, i in H.items() if h.startswith(p))
cA, cF, cG, cH, cI, cJ, cK, cL, cO, cQ = (col('ผลการพิจารณา'), col('รหัสHosxp'), col('ชนิด'), col('รายการยา'), col('หน่วย'),
                                          col('ราคา/หน่วย'), col('Lot'), col('Exp'), col('วันที่รับเข้า'), col('บริษัท'))
num = lambda v: float(v) if isinstance(v, (int, float)) else 0.0
odate = lambda r: r[cO] if isinstance(r[cO], datetime.datetime) else datetime.datetime(1900, 1, 1)
by_code = collections.defaultdict(list)
for i, r in enumerate(rows[1:], 2):
    c = code_of(r[cF])
    if c:
        by_code[c].append((i, r))
have = {x['code'] for x in central}
new_rows, no_company = [], []
for code, lst in by_code.items():
    rs = [r for _, r in lst]
    if code in have or not any(clean(r[cA]) == 'คงไว้' for r in rs) or clean(rs[-1][cG]) == NON_DRUG:
        continue
    bought = [(i, r) for i, r in lst if num(r[cJ]) > 0 and clean(r[cQ]) not in ('', '-')] or lst
    _, m = max(bought, key=lambda t: (odate(t[1]), t[0]))
    comp, kind, name = clean(m[cQ]), clean(m[cG]), clean(m[cH])
    if comp in ('', '-'):
        no_company.append(f'{code} {name}')  # ไม่เคยซื้อ/ไม่รู้บริษัท → ไม่มีคีย์ รหัส+บริษัท ให้ seed-tpu
        continue
    r, g, ids = hx_gpu(code)
    code_hx_missing = r is None
    tpu, tsrc = seed_tpu.get((code, comp), ('', ''))
    own = gpu_of_tpu.get(tpu, set()) if tpu else set()
    grp, gnew, why = decide('', g, own, name, kind)
    ev = evidence(r, ids, why, tpu, tsrc) if grp == 'เขียนได้' else ''
    exp = m[cL].strftime('%Y-%m-%d') if isinstance(m[cL], datetime.datetime) else clean(m[cL])
    new_rows.append({'รหัส': code, 'ชนิด': kind, 'รายการยา': name, 'หน่วย': clean(m[cI]), 'Lot.': clean(m[cK]), 'Exp.': exp,
                     'บริษัท': comp, 'TPU (seed-tpu ไม่ลงไฟล์)': tpu, 'ที่มา TPU': tsrc, 'GPU จาก HosXP': ','.join(sorted(g)),
                     'GPU จาก TPU': ','.join(sorted(own)), 'HosXP ชื่อ': clean(r['ชื่อเวชภัณฑ์']) if r else '',
                     'กลุ่ม': grp, 'GPU ที่จะลง': gnew, 'ชื่อ GPU ที่จะลง': gname.get(gnew, ''), 'เหตุผล': why, 'หลักฐาน GPU': ev})
    write.append({'op': 'add', 'row': '', 'code': code, 'kind': kind, 'name': name, 'unit': clean(m[cI]), 'lot': clean(m[cK]),
                  'exp': exp, 'company': comp, 'gpu': gnew if grp == 'เขียนได้' else '', 'ev': ev})

wcsv('gpu_plan.csv', plan)
wcsv('gpu_new_rows.csv', new_rows)
wcsv('gpu_write.csv', write)
print('แถวเดิม:', dict(collections.Counter(p['กลุ่ม'] for p in plan)))
print('  เหตุผล (เขียนได้/ต้องตรวจ):', dict(collections.Counter(p['เหตุผล'].split(' (')[0].split(' ,')[0][:40] for p in plan if p['กลุ่ม'] in ('เขียนได้', 'ต้องตรวจ'))))
print('ข้าม (ไม่มีบริษัทใน Master):', len(no_company), ' · '.join(no_company))
print('แถวใหม่:', len(new_rows), dict(collections.Counter(p['กลุ่ม'] for p in new_rows)))
print('gpu_write.csv: set', sum(1 for w in write if w['op'] == 'set'), '· add', sum(1 for w in write if w['op'] == 'add'),
      '· แถวหัวตาราง', HDR_ROW)
