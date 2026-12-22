"""รายการยาปัจจุบันส่งกรมบัญชีกลาง (หัวหน้าขอ 17/12/2569) — อ่านอย่างเดียว"""
import json, re, sys, collections, datetime
import openpyxl
from openpyxl.styles import Font, Alignment, PatternFill, Border, Side
from openpyxl.utils import get_column_letter

S = (sys.argv[2].rstrip('/\\') + '/') if len(sys.argv) > 2 else sys.exit('usage: cgd_list.py <out.xlsx> <โฟลเดอร์งาน>  (ต้องมี stock_ro.xlsm · tpu_ro.xlsx · tpu_db.json)')
DRUGLIST = r'C:/Users/PRH0000484/Desktop/ยอดคงคลัง/INVS/03b_ไฟล์ที่ส่ง_งวดต.ค.69_ส่ง4.11.69_หัวหน้าส่งมา14.12.69/1.DrugList_filled_fixed_ส่งข้อมูล4.11.2026.xlsx'
OUT = sys.argv[1]

clean = lambda v: re.sub(r'\s+', ' ', str(v if v is not None else '')).strip()

def num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return 0.0

def code_of(v):
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return clean(v)

# ---- Master ----
wb = openpyxl.load_workbook(S + 'stock_ro.xlsm', read_only=True, data_only=True)
rows = list(wb['Master'].iter_rows(values_only=True))
H = {clean(h): i for i, h in enumerate(rows[0]) if h}
def col(name_start):
    for h, i in H.items():
        if h.startswith(name_start):
            return i
    raise KeyError(name_start)
cA, cF, cG, cH, cI, cJ, cM, cO, cQ, cU = (col('ผลการพิจารณา'), col('รหัสHosxp'), col('ชนิด'), col('รายการยา'),
    col('หน่วย'), col('ราคา/หน่วย'), col('ชนิดรายการ'), col('วันที่รับเข้า'), col('บริษัท'), col('คงเหลือหลังจ่าย'))
cAQ, cAR = 42, 43  # AQ packsize · AR หน่วยย่อย (ยืนยันจากหัวตารางด้านล่าง)
print('AQ/AR header:', clean(rows[0][cAQ])[:20], '|', clean(rows[0][cAR])[:20])

by_code = collections.defaultdict(list)
for idx, r in enumerate(rows[1:], 2):
    code = code_of(r[cF])
    if not code:
        continue
    by_code[code].append((idx, r))

def odate(r):
    v = r[cO]
    return v if isinstance(v, datetime.datetime) else datetime.datetime(1900, 1, 1)

# ---- TPU (DB drug_tpu_map) ----
tpu = {}
for t in json.load(open(S + 'tpu_db.json', encoding='utf-8')):
    tpu[(clean(t['drug_code']), clean(t['company']))] = t
tpu_by_code = collections.defaultdict(list)
for (c, comp), t in tpu.items():
    tpu_by_code[c].append(t)

# ---- GPU: ฐานข้อมูลส่วนกลางคลังยา.xlsx (รหัส+บริษัท) → DrugList ที่ส่ง DMSIC (รหัส) ----
gpu_cc, gpu_c = {}, {}
ws = openpyxl.load_workbook(S + 'tpu_ro.xlsx', read_only=True, data_only=True)['GPU_TPU']
hdr = None
for r in ws.iter_rows(values_only=True):
    if hdr is None:
        if 'GPUID' in [clean(x) for x in r]:
            hdr = {clean(x): i for i, x in enumerate(r) if x}
        continue
    c, comp, g = code_of(r[hdr['รหัส']]), clean(r[hdr['บริษัท']]), clean(r[hdr['GPUID']])
    if c and g and g not in ('-', '0', '99'):
        g = g[:-2] if g.endswith('.0') else g
        gpu_cc[(c, comp)] = g
        gpu_c.setdefault(c, g)
dl = openpyxl.load_workbook(DRUGLIST, read_only=True, data_only=True).worksheets[0]
gpu_dl = {}
for r in dl.iter_rows(min_row=2, values_only=True):
    c, g = code_of(r[1]), clean(r[3])
    if c and g and g not in ('-', '0', '99', 'None'):
        gpu_dl.setdefault(c, g[:-2] if g.endswith('.0') else g)

# ---- เลือกแถวปัจจุบันต่อรหัส ----
out, no_price, skipped_nondrug = [], [], 0
for code, lst in by_code.items():
    rs = [r for _, r in lst]
    if not any(clean(r[cA]) == 'คงไว้' for r in rs):
        continue  # ตัดออกจากบัญชีทุกแถว
    kind = clean(rs[-1][cG])
    if kind == 'เวชภัณฑ์มิใช่ยา':
        skipped_nondrug += 1
        continue
    bought = [(i, r) for i, r in lst if num(r[cJ]) > 0 and clean(r[cQ]) not in ('', '-')]
    stock = sum(num(r[cU]) for r in rs)
    if not bought:
        r = rs[-1]
        no_price.append([code, clean(r[cH]), clean(r[cI]), clean(r[cQ]), clean(r[cM]), stock])
        continue
    i, r = max(bought, key=lambda x: (odate(x[1]), x[0]))
    comp = clean(r[cQ])
    t = tpu.get((code, comp))
    tpu_id = clean(t['tpu_code']) if t else ''
    tpu_note = ''
    if not t and tpu_by_code.get(code):
        others = sorted({f"{clean(x['tpu_code'])} ({clean(x['company'])})" for x in tpu_by_code[code]})
        tpu_note = 'TPU ของบริษัทอื่น: ' + ', '.join(others)
    g = gpu_cc.get((code, comp)) or gpu_c.get(code) or gpu_dl.get(code, '')
    pack = num(r[cAQ])
    price = num(r[cJ])
    other = collections.OrderedDict()
    for _, x in lst:
        xc = clean(x[cQ])
        if xc and xc != '-' and xc != comp and num(x[cU]) > 0:
            other[xc] = other.get(xc, 0) + num(x[cU])
    out.append({
        'hospcode': code, 'ชื่อยา': clean(r[cH]), 'หน่วยบรรจุ': clean(r[cI]),
        'ราคาต่อหน่วย': round(price, 2), 'บ.': comp, 'TPUID': tpu_id, 'GPUID': g,
        'จำนวนต่อหน่วยบรรจุ': int(pack) if pack.is_integer() else pack, 'หน่วยย่อย': clean(r[cAR]),
        'ราคาต่อหน่วยย่อย': round(price / pack, 4) if pack else None,
        'ชนิด': kind, 'คงเหลือ (หน่วยบรรจุ)': stock,
        'วันที่รับล่าสุด': odate(r).strftime('%d/%m/') + str(odate(r).year + 543) if odate(r).year > 1900 else '',
        'หมายเหตุ': ' · '.join(x for x in ['รหัสชั่วคราว (ยังไม่มีรหัส HosXP)' if len(code) <= 3 else '', tpu_note,
            ('บริษัทอื่นที่ยังมีของ: ' + ', '.join(f'{k} {v:g}' for k, v in other.items())) if other else ''] if x),
    })

out.sort(key=lambda d: (d['ชื่อยา'].lower(), d['hospcode']))
print('ยาในบัญชีมีราคาซื้อ', len(out), '· ไม่มีราคาซื้อ', len(no_price), '· เวชภัณฑ์มิใช่ยาข้าม', skipped_nondrug)
print('มี TPU', sum(1 for d in out if d['TPUID']), '· มี GPU', sum(1 for d in out if d['GPUID']))
print('packsize=1 แต่หน่วยมีตัวเลข', sum(1 for d in out if d['จำนวนต่อหน่วยบรรจุ'] == 1 and re.match(r'^\d', d['หน่วยบรรจุ'])))

# ---- เขียน Excel ----
thin = Side(style='thin', color='999999')
B = Border(left=thin, right=thin, top=thin, bottom=thin)
HEAD = PatternFill('solid', fgColor='DDEBF7')
EXTRA = PatternFill('solid', fgColor='F2F2F2')
F = 'TH Sarabun New'
wbo = openpyxl.Workbook()
s = wbo.active
s.title = 'สรุป'
today = datetime.date.today()
lines = [
    ('รายการยาปัจจุบัน คลังเวชภัณฑ์ยา โรงพยาบาลประชาธิปัตย์ (สำหรับกรมบัญชีกลาง)', True),
    (f'ข้อมูล ณ {today.day:02d}/{today.month:02d}/{today.year + 543} จากไฟล์ยอดคลังยา_69.xlsm ชีท Master', False),
    ('', False),
    (f'ยาในบัญชีที่มีราคาซื้อ: {len(out)} รายการ (ชีท "รายการยา")', False),
    (f'มี TPUID: {sum(1 for d in out if d["TPUID"])} รายการ · ไม่มี {sum(1 for d in out if not d["TPUID"])} รายการ', False),
    (f'มี GPUID: {sum(1 for d in out if d["GPUID"])} รายการ · ไม่มี {sum(1 for d in out if not d["GPUID"])} รายการ', False),
    (f'ยาในบัญชีที่ไม่มีราคาซื้อ (ยาสนับสนุน/บริจาค/ยกยอดราคา 0): {len(no_price)} รายการ (ชีท "ไม่มีราคาซื้อ")', False),
    ('', False),
    ('วิธีเลือกข้อมูล', True),
    ('• รายการ = รหัสยาใน Master ที่ผลการพิจารณา "คงไว้" (ไม่รวมยาตัดออกจากบัญชี และเวชภัณฑ์มิใช่ยา)', False),
    ('• hospcode = รหัสยาของโรงพยาบาล (รหัส HosXP)', False),
    ('• หน่วยบรรจุ · ราคาต่อหน่วย · บริษัท = จากการซื้อครั้งล่าสุดของรหัสนั้น (ราคาต่อ 1 หน่วยบรรจุ รวม VAT ตามบิล)', False),
    ('• TPUID = ตาราง TPU ในแอป (รหัสยา + บริษัท) · GPUID = ไฟล์ ฐานข้อมูลส่วนกลางคลังยา.xlsx หรือแฟ้ม DrugList ที่ส่ง DMSIC งวด ต.ค.69', False),
    ('• คอลัมน์พื้นเทา (H เป็นต้นไป) เป็นข้อมูลเสริม ตัดออกได้ก่อนส่ง', False),
    ('• ยาที่มีหลายบริษัทยังมีของ ระบุบริษัทอื่นในหมายเหตุ', False),
    ('• รหัส 1–3 หลัก = รหัสชั่วคราวของคลัง (ยาสนับสนุน/นอกบัญชี) ยังไม่มีรหัส HosXP', False),
]
for i, (t, b) in enumerate(lines, 1):
    c = s.cell(i, 1, t)
    c.font = Font(name=F, size=16 if i == 1 else 14, bold=b)
s.column_dimensions['A'].width = 120

def sheet(name, headers, data, extra_from=None, widths=None):
    ws = wbo.create_sheet(name)
    for j, h in enumerate(headers, 1):
        c = ws.cell(1, j, h)
        c.font = Font(name=F, size=14, bold=True)
        c.fill = EXTRA if extra_from and j >= extra_from else HEAD
        c.alignment = Alignment(horizontal='center', vertical='center', wrap_text=True)
        c.border = B
    for i, row in enumerate(data, 2):
        for j, v in enumerate(row, 1):
            c = ws.cell(i, j, v)
            c.font = Font(name=F, size=14)
            c.border = B
            if headers[j - 1] in ('hospcode', 'TPUID', 'GPUID'):
                c.number_format = '@'
            if headers[j - 1] == 'ราคาต่อหน่วย':
                c.number_format = '#,##0.00'
            if headers[j - 1] == 'ราคาต่อหน่วยย่อย':
                c.number_format = '#,##0.0000'
    for j, w in enumerate(widths or [], 1):
        ws.column_dimensions[get_column_letter(j)].width = w
    ws.freeze_panes = 'A2'
    ws.auto_filter.ref = ws.dimensions
    return ws

hdrs = list(out[0].keys())
sheet('รายการยา', hdrs, [[d[h] for h in hdrs] for d in out], extra_from=8,
      widths=[11, 38, 14, 13, 40, 11, 11, 12, 11, 13, 14, 12, 14, 60])
sheet('ไม่มีราคาซื้อ', ['hospcode', 'ชื่อยา', 'หน่วยบรรจุ', 'บริษัท/แหล่ง', 'ชนิดรายการ', 'คงเหลือ'], no_price,
      widths=[11, 38, 14, 40, 16, 10])
wbo.save(OUT)
print('saved', OUT)
