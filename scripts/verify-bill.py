# -*- coding: utf-8 -*-
# verify-bill: เทียบทะเบียนส่งบัญชีของจัดซื้อ (สรุปยอด <เดือน>) กับ Master + เช็ค PO (user สั่ง 01/12/2569 · skill /verify-bill)
# อ่านอย่างเดียว — เขียน B ด้วย scripts/mark-bills-sent.ps1 หลัง user ยืนยัน
#   python -B scripts/verify-bill.py --month พ.ย.69 [--register <ไฟล์สรุปยอด>] [--stock <xlsm>] [--plan <out.json>]
# ต้องรัน python -B scripts/po_match.py --no-docs ก่อน (ได้ _POจัดซื้อ_จับคู่บิล.csv ล่าสุด)
# ได้: (1) จับคู่บิล ✅/⚠/ไม่พบ + บิลที่จะติ๊กส่งแล้ว (2) PO ทะเบียน vs PO คลัง (Master AW) vs PO ระบบจัดซื้อ
#      (3) ตรวจรับแล้วแต่ไม่อยู่ในทะเบียน → PO ครบ = แจ้งจัดซื้อส่งเดือนนี้ · ไม่ครบ = ยกไปเดือนหน้า (4) tie-out AA หลังติ๊ก
import argparse, collections, csv, datetime, glob, io, json, os, re, sys, warnings
import openpyxl

warnings.filterwarnings('ignore')
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8')
HOME = os.path.expanduser('~')
STOCK = os.path.join(HOME, r'OneDrive\ยอดคลังยา_69.xlsm')
REG_GLOBS = [os.path.join(HOME, r'Downloads\สุรปยอด ส่งบัญชี*.xlsx'), os.path.join(HOME, r'OneDrive\Documents\สุรปยอด ส่งบัญชี*.xlsx')]
PO_CSV = os.path.join(HOME, r'Desktop\ยอดคงคลัง\ส่งบิลให้พี่โก้\_POจัดซื้อ_จับคู่บิล.csv')

ap = argparse.ArgumentParser()
ap.add_argument('--month', required=True, help='เช่น พ.ย.69')
ap.add_argument('--register')
ap.add_argument('--stock', default=STOCK)
ap.add_argument('--plan', help='เซฟแถว Master ที่จะติ๊ก ส่งแล้ว (ให้ mark-bills-sent.ps1)')
A = ap.parse_args()

BS = chr(92)
bill_key = lambda s: re.sub(r'[\s\-/]', '', str(s).replace(BS, '')).upper()
sheet_key = lambda s: re.sub(r'[\s.]', '', str(s))
money = lambda x: f'{x:,.2f}'


def po_key(p):
    m = re.search(r'0*(\d+)\.+(\d+)', str(p or ''))
    return f'{int(m.group(1))}.{m.group(2)}' if m else ''


def co_key(s):
    s = str(s or '').replace('ํา', 'ำ').replace('์', '')  # จํากัด → จำกัด · ทะเบียนพิมพ์การันต์ตก (เบอรลี่ ยุคเกอร = เบอร์ลี่ ยุคเกอร์)
    s = re.sub(r'บริษัท|ห้างหุ้นส่วนจำกัด|หจก\.?|จำกัด|\(มหาชน\)|\(สำนักงานใหญ่\)', ' ', s)
    s = re.sub(r'[\s.,()ฯ\-]', '', s).lower()
    if s.startswith('dksh'):
        return 'ดีเคเอสเอช'  # ทะเบียน ธ.ค.69 พิมพ์ DKSH · Master = ดีเคเอสเอช (ประเทศไทย)
    return 'องคการเภสัชกรรม' if s in ('gpo', 'อภ') else s  # ไม่มีการันต์ เพราะตัดออกข้างบนแล้ว


def same_co(a, b):
    a, b = co_key(a), co_key(b)
    return bool(a) and bool(b) and (a.startswith(b[:5]) or b.startswith(a[:5]))


def thai_date(v):
    return v.strftime('%d/%m/') + str(v.year + 543) if isinstance(v, datetime.datetime) else '-'


# ── 1. ทะเบียนส่งบัญชี (หลายรอบส่งในชีทเดียว · แถวบิลย่อยใต้ PO เดียวกัน A–D ว่าง)
reg_path = A.register or max((p for g in REG_GLOBS for p in glob.glob(g)), key=os.path.getmtime)
reg = openpyxl.load_workbook(reg_path, data_only=True)
names = [s for s in reg.sheetnames if sheet_key(A.month) in sheet_key(s)]
if len(names) != 1:
    sys.exit(f'หาชีทเดือน {A.month} ไม่ได้: {names} · ไฟล์ {reg_path}')
rs = reg[names[0]]
bills, typed_sub = [], []
comp = po = None
rnd, rnd_no, sec, seq = '', 0, '', None
for r in range(1, rs.max_row + 1):
    a, b, c, d, e, f, g = (rs.cell(r, i).value for i in range(1, 8))
    m = re.search(r'\d{1,2}\s*/\s*\d{1,2}\s*/\s*\d{2,4}', str(a or ''))  # ธ.ค.69 พิมพ์ "28 /12/69"
    # หัวรอบมี 2 แบบ: "เวชภัณฑ์ยา 11/11/69" · "วันที่ ส่งเอกสาร 02/12/69" (รอบนี้ไม่มีหัวเวชภัณฑ์ยา — 02/12/2569 เคยสืบหมวดมิใช่ยาจากรอบก่อน)
    if m and ('เวชภัณฑ์' in str(a) or 'ส่งเอกสาร' in str(a)):
        rnd, rnd_no, sec, seq = re.sub(r'\s', '', m.group()), rnd_no + 1, '', None
        continue
    if str(d or '').strip() == 'มิใช่ยา' and e in (None, ''):
        sec, seq = 'มิใช่ยา', None
        continue
    if str(e or '').strip() in ('เลขที่ บิล', 'เลขที่บิล') or str(d or '').strip() == 'บริษัท':
        continue
    if re.search(r'ยอดรวม|รวมยอด', str(e or '')) and isinstance(f, (int, float)):
        typed_sub.append(f)
        continue
    if isinstance(a, (int, float)) and not isinstance(a, bool):
        seq = int(a)
    if d not in (None, ''):
        comp = str(d).strip()
    if c not in (None, ''):
        po = str(c).strip()
    if e in (None, '') or not isinstance(f, (int, float)):
        continue
    cat = 'มิใช่ยา' if (sec or 'มิใช่ยา' in str(g or '')) else 'ยา'
    bills.append(dict(row=r, bill=str(e).strip(), amt=float(f), comp=comp, po=po, cat=cat,
                      ref=f"รอบที่ {rnd_no} ({rnd}){' มิใช่ยา' if sec else ''} ลำดับที่ {seq}"))
reg_tot = collections.Counter()
for b in bills:
    reg_tot[b['cat']] += b['amt']
print(f'ทะเบียน: {os.path.basename(reg_path)} ชีท "{names[0]}" · {len(bills)} บิล · ยา {money(reg_tot["ยา"])} · มิใช่ยา {money(reg_tot["มิใช่ยา"])}')
if typed_sub and abs(sum(typed_sub) - reg_tot['ยา'] - reg_tot['มิใช่ยา']) >= 1 and abs(sum(typed_sub) - reg_tot['ยา']) >= 1:
    print(f'  ⚠ ยอดรวมย่อยที่พิมพ์ในไฟล์ {money(sum(typed_sub))} ไม่ตรงผลรวมแถวบิล')
dup = collections.Counter(bill_key(b['bill']) for b in bills)
for k, n in dup.items():
    if n > 1:
        print(f'  ⚠ เลขบิลซ้ำในทะเบียน {k} × {n}: ' + ' · '.join(f"{b['ref']} {money(b['amt'])}" for b in bills if bill_key(b['bill']) == k))

# ── 2. Master (เดือนปัจจุบัน)
ws = openpyxl.load_workbook(A.stock, data_only=True)['Master']
hdr = [c.value for c in next(ws.iter_rows(min_row=1, max_row=1))]
col = {h: i for i, h in enumerate(hdr) if h}
iPO = col.get('เลขที่ PO')
aa_head = hdr[26]
if A.month.replace('.', '')[:3] not in str(aa_head).replace('.', ''):
    print(f'  ⛔ หัวคอลัมน์ AA = "{aa_head}" ไม่ใช่เดือน {A.month} — ขึ้นเดือนไปแล้ว? ใช้หัวข้อ "ส่งบัญชีหลังขึ้นเดือน" ใน verify-bill-v2')
M = []
for i, row in enumerate(ws.iter_rows(min_row=2, values_only=True), 2):
    if row[5] is None:
        continue
    M.append(dict(row=i, B=row[1], C=row[2], code=str(row[5]), G=row[6], H=row[7], J=row[9] or 0, lot=str(row[10]),
                  M=str(row[12] or ''), O=row[14], P=row[15] or 0, Q=row[16], R=row[17], AA=row[26],
                  PO=row[iPO] if iPO is not None else None))
cat_of = lambda g: 'มิใช่ยา' if g == 'เวชภัณฑ์มิใช่ยา' else ('สมุนไพร' if 'สมุนไพร' in str(g) else 'ยา')
grp = collections.defaultdict(list)
for x in M:
    if x['R'] not in (None, '', '-') and x['M'].startswith('ซื้อยา'):
        grp[bill_key(x['R'])].append(x)


def summ(rr):
    ds = sorted({x['O'] for x in rr if isinstance(x['O'], datetime.datetime)})
    return dict(val=round(sum(x['P'] * x['J'] for x in rr), 2), comp=rr[0]['Q'],
                cat='มิใช่ยา' if all(cat_of(x['G']) == 'มิใช่ยา' for x in rr) else 'ยา',
                B={str(x['B']) for x in rr}, C={str(x['C']) for x in rr},
                date=thai_date(ds[0]) + (f'–{thai_date(ds[-1])}' if len(ds) > 1 else '') if ds else '-',
                d0=ds[0] if ds else datetime.datetime(1900, 1, 1), po={po_key(x['PO']) for x in rr} - {''})


# ── 3. PO ระบบจัดซื้อ
po_rows = list(csv.DictReader(open(PO_CSV, encoding='utf-8-sig'))) if os.path.exists(PO_CSV) else []
po_csv_age = datetime.datetime.fromtimestamp(os.path.getmtime(PO_CSV)).strftime('%d/%m %H:%M') if po_rows else '-'
po_by_key = {po_key(r['เลขที่PO']): r for r in po_rows}
sys_po_of_bill = {}
for r in po_rows:
    for c in ('บิล(ระบบ)', 'บิล(ชีท)'):
        s = re.sub(r'\([^)]*\)', '', str(r.get(c) or ''))
        for bl in re.split(r'[,;+|]', s):
            if bl.strip() and bl.strip() != '-':
                sys_po_of_bill.setdefault(bill_key(bl), po_key(r['เลขที่PO']))

# ── 4. จับคู่
to_mark, diff, nomaster, catx, po_bad, po_ok = [], [], [], [], [], 0
used = set()
for b in bills:
    k = bill_key(b['bill'])
    rr = grp.get(k)
    if not rr:
        nomaster.append(b)
        continue
    used.add(k)
    s = summ(rr)
    b['m'] = s
    if abs(s['val'] - b['amt']) >= 1 or not same_co(s['comp'], b['comp']):
        diff.append(b)
    elif s['B'] != {'ส่งแล้ว'}:
        to_mark.append(b)
    if s['cat'] != b['cat']:
        catx.append(b)
    reg_po, sys_po = po_key(b['po']), sys_po_of_bill.get(k, '')
    pos = {reg_po, sys_po} | s['po']
    pos.discard('')
    if len(pos) == 1 and reg_po and sys_po and s['po']:
        po_ok += 1
    else:
        po_bad.append((b, reg_po or '-', '/'.join(sorted(s['po'])) or '-', sys_po or 'ไม่พบบิลในระบบ'))

by_date = lambda b: b['m']['d0']
print(f'\n✅ ติ๊ก "ส่งแล้ว" ได้ ({len(to_mark)} บิล · ' + ' · '.join(
    f"{c} {money(sum(b['amt'] for b in to_mark if b['cat'] == c))}" for c in ('ยา', 'มิใช่ยา')) + ')')
for b in sorted(to_mark, key=by_date):
    s = b['m']
    print(f"  {s['date']} | {s['comp']} | {b['bill']} | {money(b['amt'])} | {b['cat']} | ตรวจรับ {'/'.join(s['C'])} | {b['ref']}")
print(f"  (ติ๊กส่งแล้วไว้ก่อนหน้า {sum(1 for b in bills if b.get('m') and b not in diff and b not in to_mark)} บิล)")
if diff:
    print(f'\n⚠ เลขบิลตรงแต่มูลค่า/บริษัทไม่ตรง ({len(diff)}) — ไม่ติ๊ก')
    for b in sorted(diff, key=by_date):
        s = b['m']
        print(f"  {s['date']} | ทะเบียน {b['comp']} {money(b['amt'])} | Master {s['comp']} {money(s['val'])} | {b['bill']} | {b['ref']}")
if nomaster:
    print(f'\n🔴 อยู่ในทะเบียนแต่ไม่พบใน Master ({len(nomaster)}) — ไล่ fuzzy ตาม verify-bill-v2 Step 3')
    for b in nomaster:
        print(f"  {b['ref']} | {b['comp']} | {b['bill']} | {money(b['amt'])} | PO {b['po']}")
if catx:
    print(f'\n⚠ หมวดไม่ตรง ({len(catx)})')
    for b in catx:
        print(f"  {b['bill']} ทะเบียน {b['cat']} · Master {b['m']['cat']}")

# ── 5. PO ทะเบียน ↔ คลัง ↔ ระบบจัดซื้อ
print(f'\n■ เทียบ PO (ทะเบียนจัดซื้อ ↔ Master AW ของคลัง ↔ ระบบจัดซื้อ snapshot {po_csv_age})')
print(f'  ✓ ตรงกันทั้ง 3 แหล่ง {po_ok}/{len(bills) - len(nomaster)} บิล')
for b, rp, mp, sp in po_bad:
    print(f"  ✗ {b['ref']} บิล {b['bill']} {b['comp']}: ทะเบียน {rp} · คลัง {mp} · ระบบ {sp}")

# ── 6. ตรวจรับแล้ว ยังไม่ส่ง ไม่อยู่ในทะเบียน → เช็ค PO ครบไหม
print('\n■ ตรวจรับแล้วแต่ไม่อยู่ในทะเบียนเดือนนี้ (Master ซื้อยา · ยังไม่ได้ส่ง)')
chase, carry, wait = [], [], 0
for k, rr in grp.items():
    if k in used:
        continue
    s = summ(rr)
    if s['B'] == {'ส่งแล้ว'}:
        continue
    if s['C'] != {'ตรวจรับแล้ว'}:
        wait += 1
        continue
    pk = sys_po_of_bill.get(k) or next(iter(s['po']), '')
    pr = po_by_key.get(pk, {})
    res, st = str(pr.get('ผล') or ''), str(pr.get('สถานะในระบบ') or 'ไม่พบ PO ในระบบ')
    full = bool(pr) and res == 'ตรงกัน' and 'ส่งบางส่วน' not in res
    (chase if full else carry).append((s, rr[0]['R'], pk, st, res, pr.get('ยอดPO')))
for title, lst in (('PO ครบแล้ว → แจ้งจัดซื้อให้รีบส่งบัญชีเดือนนี้', chase), ('PO ยังไม่ครบ/ไม่พบ PO → ยกไปเดือนหน้าได้', carry)):
    print(f'  {title} ({len(lst)} บิล {money(sum(x[0]["val"] for x in lst))})')
    for s, bill, pk, st, res, tot in sorted(lst, key=lambda x: x[0]['d0']):
        print(f"    {s['date']} | {s['comp']} | {bill} | {money(s['val'])} | PO {pk or '-'} ยอด PO {tot or '-'} | ระบบ: {st} · {res or '-'}")
print(f'  (ยังรอตรวจรับ {wait} บิล — ไม่อยู่ในรอบนี้ตามปกติ)')

# ── 7. tie-out
cur = collections.Counter()
for x in M:
    if isinstance(x['AA'], (int, float)):
        cur[cat_of(x['G'])] += x['AA']
print('\n■ tie-out AA (Master) กับทะเบียน')
# AA แยกหมวดตาม Master G ไม่ใช่หัวหมวดในทะเบียน — ทะเบียนลงผิดหมวด (ธ.ค.69 ถุงซิบใต้ "เวชภัณฑ์ยา") ต้องขึ้น ⚠
for c in ('ยา', 'มิใช่ยา'):
    add = sum(b['amt'] for b in to_mark if b['m']['cat'] == c)
    after = cur[c] + add
    ok = '✅' if abs(after - reg_tot[c]) < 1 else '⚠ ไม่ตรง'
    print(f'  {c}: ตอนนี้ {money(cur[c])} + ติ๊ก {money(add)} = {money(after)} · ทะเบียน {money(reg_tot[c])} {ok}')
if catx:
    after_all = cur['ยา'] + cur['มิใช่ยา'] + sum(b['amt'] for b in to_mark)
    reg_all = reg_tot['ยา'] + reg_tot['มิใช่ยา']
    ok = '✅' if abs(after_all - reg_all) < 1 else '⚠ ไม่ตรง'
    print(f'  รวม 2 หมวด: {money(after_all)} · ทะเบียน {money(reg_all)} {ok} (ต่างหมวดเพราะ "หมวดไม่ตรง" ข้างบน)')

if A.plan:
    keys = {bill_key(b['bill']) for b in to_mark}
    plan = [dict(row=x['row'], code=x['code'], lot=x['lot'], bill=str(x['R'])) for k in keys for x in grp[k] if str(x['B']) != 'ส่งแล้ว']
    json.dump(plan, open(A.plan, 'w', encoding='utf-8'), ensure_ascii=False)
    print(f'\nแผน {len(plan)} แถว → {A.plan}')
