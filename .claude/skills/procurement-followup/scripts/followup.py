"""ข้อความทวงงานในกลุ่มไลน์ "จัดซื้อยา" — แยกตามขั้นที่ค้างในระบบจัดซื้อ 1 ข้อความ = 1 คน (อ่านอย่างเดียว)

    python -B scripts/po_match.py                      # dry-run ก่อนทุกครั้ง ให้ _POจัดซื้อ_จับคู่บิล.csv เป็นปัจจุบัน
    python -B .claude/skills/procurement-followup/scripts/followup.py [--date YYYY-MM-DD] [--only ชมพู่|พี่โก้|พี่โบว์]

แหล่งข้อมูล 2 ฝั่ง (user สั่ง 23/11/2569 — เช็คระบบจัดซื้อ + คลังของเราก่อนทวง):
  ระบบจัดซื้อ = _POจัดซื้อ_จับคู่บิล.csv (สถานะในระบบ · ผล) · คลัง = ยอดคลังยา_69.xlsm ชีท Master (C สถานะตรวจรับ · U คงเหลือ)
  + ชีท 'เบิก ' (W จำนวนที่ขอ · X เหตุผลจ่ายไม่ครบ ใน URGENT_REQ_DAYS วัน) + ชีท วิเคราะห์สั่งซื้อ (Avg/วัน · Lead Time)
  + _ทะเบียนตามยา.csv (ทวงล่าสุดเมื่อไร)
ส่งถึง: รอตรวจรับ → ชมพู่ · รอส่งทำชุดตรวจรับ / PO ไม่ตรงบิล → พี่โก้ · รอยามาส่ง → พี่โบว์
ด่วน = ไม่มีจ่าย (จ่ายได้ 0) · จ่ายไม่พอ (หน่วยงานได้ไม่ครบใน 14 วัน) · ใกล้หมด (พอใช้ ≤ 7 วัน หรือน้อยกว่าใบเบิกใหญ่สุด 1 ใบใน 90 วัน) · ที่เหลือ = ตามปกติ
"""
import argparse, csv, datetime as dt, os, re, shutil, sys, tempfile, warnings
from collections import defaultdict

warnings.filterwarnings('ignore')
import openpyxl

sys.stdout.reconfigure(encoding='utf-8')
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', 'purchase-request-report', 'scripts'))
import pr  # noqa: E402  — ใช้ po_match / load_po / PO_CSV / NOT_URGENT ตัวเดียวกับไลน์ตามยารายสัปดาห์
sys.path.insert(0, os.path.join(HERE, '..', '..', '..', '..', 'scripts'))
import po_docs  # noqa: E402  — รายการ/ยอดจากใบเสนอราคาที่ดึงจากระบบจัดซื้อ (po_match.py ดึงให้ทุกรอบ)

HOME = r'C:\Users\PRH0000484'
STOCK = os.path.join(HOME, r'OneDrive\ยอดคลังยา_69.xlsm')
FOLLOW = os.path.join(HOME, r'Desktop\ยอดคงคลัง\รายงานขอซื้อยา\_ทะเบียนตามยา.csv')
URGENT_REQ_DAYS = 14        # หน่วยงานขอเบิกภายใน N วันแล้วได้ไม่ครบ = ด่วน (เท่า pr.URGENT_REQ_DAYS)
INSPECT_LIMIT = 2           # ชุดตรวจรับ/ตรวจรับไม่ควรเกิน 2 วันทำการ (user สั่ง 11/12/2569 · เดิม 5 ตามหัวหน้า 20/11/2569)
LOW_DAYS = 7                # คงเหลือจ่ายได้พอใช้ ≤ N วัน = ด่วน (ของจะหมดก่อนตรวจรับ/ส่งเสร็จ) — ไม่ใช้ Lead Time: ยาส่วนใหญ่ต่ำกว่า LT ด่วนจะล้น
BIG_REQ_DAYS = 90           # คงเหลือจ่ายได้ < ใบเบิกใหญ่สุด 1 ใบใน N วัน = ด่วน (ใบหน้ามาก็จ่ายไม่ครบ · user ยืนยันกฎถาวร 14/12/2569)
PARTIAL_DAYS = 7           # PO ส่งมาบางส่วน ยังค้างส่ง เกิน N วันนับจากวันออก PO = ทวง พร้อมบิลที่ได้/ของที่ได้/ยอดที่ขาด (user สั่ง 30/11/2569)
FOLLOW_CHANNEL = 'ไลน์กลุ่มจัดซื้อยา'   # "ทวงแล้ว" นับเฉพาะที่ทวงในกลุ่มนี้
SKIP_HEAD = {'1650097': 'Remdesivir หัวหน้าซื้อเอง'}   # memory remdesivir-head-buys

ap = argparse.ArgumentParser()
ap.add_argument('--date')
ap.add_argument('--only')
ap.add_argument('--all', action='store_true', help='ตามปกติ รวมบิลที่ยังอยู่ในกำหนด 2 วันทำการด้วย')
a = ap.parse_args()
today = dt.datetime.strptime(a.date, '%Y-%m-%d') if a.date else dt.datetime.now().replace(hour=0, minute=0, second=0, microsecond=0)


def dm(d):
    return f'{d.day}/{d.month}'


def workdays(d0, d1):
    """วันทำการ (จ.–ศ.) หลังวันของมา ถึง d1 — ยังไม่หักวันหยุดราชการ"""
    n, d = 0, d0
    while d < d1:
        d += dt.timedelta(days=1)
        n += d.weekday() < 5
    return n


def num(v):
    return v if isinstance(v, (int, float)) else 0


def qf(v):
    return f'{v:,.0f}' if float(v).is_integer() else f'{v:,.2f}'


def key_bill(s):
    return re.sub(r'\s', '', str(s or '')).upper()


# ── คลัง: Master + เบิก + วิเคราะห์ (สำเนา temp — ไฟล์เปิดใน Excel อยู่ openpyxl เปิดไม่ได้)
tmp = tempfile.mkdtemp()
src = os.path.join(tmp, 'stock.xlsm')
shutil.copy2(STOCK, src)
saved = dt.datetime.fromtimestamp(os.path.getmtime(STOCK))
wb = openpyxl.load_workbook(src, read_only=True, data_only=True)


def header(ws, row):
    h = next(ws.iter_rows(min_row=row, max_row=row, values_only=True))
    return {str(x).strip(): i for i, x in enumerate(h) if x}


def need(h, name):
    for k, i in h.items():
        if k.startswith(name):
            return i
    raise SystemExit(f'ไม่พบคอลัมน์ "{name}" — โครงชีทเปลี่ยน หยุดก่อน')


ws = wb['Master']
H = header(ws, 1)
MC = {k: need(H, n) for k, n in (('status', 'สถานะตรวจรับ'), ('code', 'รหัสHosxp'), ('name', 'รายการยา'), ('unit', 'หน่วย'),
                                  ('lot', 'Lot Number'), ('exp', 'Exp'), ('recv', 'วันที่รับเข้า'), ('co', 'บริษัท'),
                                  ('bill', 'เลขที่บิลซื้อ'), ('u', 'คงเหลือหลังจ่าย'), ('result', 'ผลการพิจารณา'),
                                  ('qin', 'ปริมาณ (เข้า)'), ('kind', 'ชนิดรายการ'))}
pending = []                       # แถว Master รอตรวจรับ
bill_items = defaultdict(lambda: defaultdict(float))   # เลขบิล → (รหัส, หน่วย) → ปริมาณเข้า (ของที่ได้แล้วของ PO ส่งบางส่วน)
avail = defaultdict(float)         # จ่ายได้ต่อรหัส (ไม่นับรอตรวจรับ · ไม่นับ lot หมดอายุ)
names, units, cut = {}, {}, set()
for r in ws.iter_rows(min_row=2, values_only=True):
    code = str(r[MC['code']] or '').strip()
    if not code or not (code[0].isdigit() or re.match(r'S\d', code)):   # เวชภัณฑ์รหัส S ต้องทวงด้วย (PO 218.05 ถุงซิบหลุด 15/12/2569)
        continue
    names.setdefault(code, str(r[MC['name']] or '').strip())
    units.setdefault(code, str(r[MC['unit']] or '').strip())
    if 'ตัดออก' in str(r[MC['result']] or ''):
        cut.add(code)
    u = num(r[MC['u']])
    if str(r[MC['bill']] or '').strip():
        bill_items[key_bill(r[MC['bill']])][(code, str(r[MC['unit']] or '').strip())] += num(r[MC['qin']])
    st = str(r[MC['status']] or '').strip()
    if st == 'รอตรวจรับ':
        if u > 0:
            pending.append({'code': code, 'lot': str(r[MC['lot']] or ''), 'u': u, 'unit': str(r[MC['unit']] or '').strip(),
                            'bill': str(r[MC['bill']] or '').strip(), 'co': str(r[MC['co']] or '').strip(),
                            'recv': r[MC['recv']] if isinstance(r[MC['recv']], dt.datetime) else None,
                            'kind': str(r[MC['kind']] or '').strip(), 'exp': r[MC['exp']]})
        continue
    exp = r[MC['exp']]
    if u > 0 and not (isinstance(exp, dt.datetime) and exp < today):
        avail[code] += u

ws = wb['วิเคราะห์สั่งซื้อ']
H = header(ws, 3)
XA, XL = need(H, 'Avg/วัน'), need(H, 'Lead Time')
rate, lt = {}, {}
for r in ws.iter_rows(min_row=4, values_only=True):
    c = str(r[0] or '').strip()
    if c:
        rate.setdefault(c, num(r[XA]))
        lt.setdefault(c, num(r[XL]))

ws = wb['เบิก ']
H = header(ws, 6)
DC = {k: need(H, n) for k, n in (('date', 'วันที่เบิก'), ('code', 'รหัส'), ('n', 'ปริมาณ (ออก)'), ('dept', 'หน่วยงานที่เบิก'),
                                  ('w', 'จำนวนที่ขอ'), ('x', 'เหตุผลจ่ายไม่ครบ'), ('no', 'เลขรับใบเบิก'))}
since = today - dt.timedelta(days=URGENT_REQ_DAYS)
since_big = today - dt.timedelta(days=BIG_REQ_DAYS)
asked = defaultdict(lambda: {'w': 0, 'n': 0, 'date': None})    # (รหัส, หน่วยงาน, เลข บย.) → ขอ/จ่าย
later = defaultdict(list)                                        # (รหัส, หน่วยงาน) → วันที่ที่มีการจ่าย > 0
req_qty = defaultdict(float)                                     # (รหัส, หน่วยงาน, เลข บย.) → จ่ายรวมทุก lot ของใบนั้น
req_date = {}
for r in ws.iter_rows(min_row=7, values_only=True):
    d = r[DC['date']]
    if not isinstance(d, dt.datetime) or d < since_big:
        continue
    code, dept = str(r[DC['code']] or '').strip(), str(r[DC['dept']] or '').strip()
    no = str(r[DC['no']] or '').strip()
    if no and dept not in pr.NOT_USE_DEPTS and num(r[DC['n']]) > 0:
        req_qty[(code, dept, no)] += num(r[DC['n']])
        req_date[(code, dept, no)] = d
    if d < since:
        continue
    if num(r[DC['n']]) > 0:
        later[(code, dept)].append(d)
    if r[DC['w']] not in (None, '') and str(r[DC['x']] or '').strip():
        k = (code, dept, str(r[DC['no']] or '').strip())
        asked[k]['w'] = max(asked[k]['w'], num(r[DC['w']]))
        asked[k]['date'] = d
for r in ws.iter_rows(min_row=7, values_only=True):   # รวมยอดจ่ายทุกแถว lot ของใบเดียวกัน
    k = (str(r[DC['code']] or '').strip(), str(r[DC['dept']] or '').strip(), str(r[DC['no']] or '').strip())
    if k in asked:
        asked[k]['n'] += num(r[DC['n']])
wb.close()

short = defaultdict(list)          # รหัส → [(หน่วยงาน, ค้าง, วันที่ขอ)]
for (code, dept, no), v in asked.items():
    gap = v['w'] - v['n']
    if gap > 0 and not any(d > v['date'] for d in later[(code, dept)]):   # มีจ่ายตามทีหลังแล้ว = ไม่นับ
        short[code].append((dept, gap, v['date']))

big = {}                           # รหัส → (จำนวน, หน่วยงาน, วันที่) ใบเบิกใหญ่สุดใน BIG_REQ_DAYS วัน
for (code, dept, no), q in req_qty.items():
    if q > big.get(code, (0,))[0]:
        big[code] = (q, dept, req_date[(code, dept, no)])


def urgency(code):
    """(ด่วนไหม, เหตุผล) จากคลังฝั่งเรา"""
    why = []
    if avail[code] <= 0:
        why.append('คลังจ่ายได้ 0')
    for dept, gap, d in short.get(code, []):
        why.append(f'{dept} ยังค้างจ่าย {qf(gap)} x {units.get(code, "")} (ขอ {dm(d)})')
    days = avail[code] / rate[code] if rate.get(code) else None
    if avail[code] > 0 and days is not None and days <= LOW_DAYS:
        why.append(f'คลังเหลือพอใช้ประมาณ {days:.0f} วัน')
    elif 0 < avail[code] < big.get(code, (0,))[0]:
        q, dept, d = big[code]
        why.append(f'คลังจ่ายได้ {qf(avail[code])} x {units.get(code, "")} น้อยกว่าใบเบิก 1 ใบ ({dept} {qf(q)} เมื่อ {dm(d)})')
    return bool(why), why


# ── ทวงล่าสุด + ข้อสังเกตหัวหน้า (user สั่ง 25/11/2569: คำตอบหัวหน้าในทะเบียนตามยาต้องขึ้นในข้อความทุกครั้ง)
last_follow, head_note, head_rows = {}, {}, []
if os.path.exists(FOLLOW):
    with open(FOLLOW, encoding='utf-8-sig', newline='') as f:
        for r in csv.DictReader(f):
            keys = [k for k in (r.get('รหัส', '').strip(), *re.findall(r'PO \d+\.\d+/\d+', r.get('PO', ''))) if k and k != '-']
            if r.get('ช่องทาง', '').strip().startswith(FOLLOW_CHANNEL):   # รวม "(ฝากหัวหน้าตามยา)"
                for k in keys:
                    last_follow[k] = r.get('วันที่ตาม', '')
            ans = r.get('หัวหน้าตอบ', '').strip()
            if ans and ans not in ('-', 'ไม่ได้ตอบ') and not r.get('สถานะ', '').strip().startswith('ปิด'):
                note =f'หัวหน้าแจ้ง {r.get("วันที่ตอบ", "").strip() or r.get("วันที่ตาม", "")}: {ans}'
                head_rows.append((r, keys))
                for k in keys:
                    head_note[k] = note


def note_for(*keys):
    return next((head_note[k] for k in keys if k in head_note), '')

# ── ระบบจัดซื้อ
po_rows = []
with open(pr.PO_CSV, encoding='utf-8-sig', newline='') as f:
    for r in csv.DictReader(f):
        if r['เลขที่PO'].startswith('PO '):
            po_rows.append(r)
po_saved = dt.datetime.fromtimestamp(os.path.getmtime(pr.PO_CSV))
by_bill = {}
for p in po_rows:
    for b in re.split(r'\s*\+\s*', p['บิล(ชีท)']):
        if b.strip():
            by_bill[key_bill(b)] = p

groups = defaultdict(list)          # (ผู้รับ, PO, บิล) → แถว Master
gpo = {}                            # (ผู้รับ, PO, บิล) → แถวระบบจัดซื้อ
mismatch, nosys, donate = [], [], []
for x in pending:
    if 'บริจาค' in x['kind'] or 'สนับสนุน' in x['kind']:   # ไม่มี PO → ข้อความพี่หนุ่ม (user สั่ง 11/12/2569)
        donate.append(x)
        continue
    p = by_bill.get(key_bill(x['bill']))
    if not p:
        nosys.append(x)
        continue
    st = p['สถานะในระบบ']
    if st == 'รอตรวจรับ':
        who = 'ชมพู่'
    elif st == 'รอส่งทำชุดตรวจรับ' or (st == 'รอยามาส่ง' and p['ผล'].startswith('ยอดบิล')):   # บิลไม่ตรง PO = จัดซื้อแก้
        who = 'พี่โก้'
    elif st in ('รอยามาส่ง', 'รับของบางส่วน (ค้างส่ง)'):          # PO ส่งมาไม่ครบ — ตามบริษัทให้ส่งส่วนที่เหลือ = ข้อความพี่โบว์ (load_po) ไม่ซ้ำที่พี่โก้
        continue
    else:
        mismatch.append((x, p))      # ระบบตรวจรับแล้ว/ส่งบัญชีแล้ว แต่ Master ยังรอตรวจรับ = คลังต้องอัปเดตเอง ไม่ทวง
        continue
    # ขั้นในระบบเป็นราย PO ไม่ใช่รายบิล → PO หลายบิลรวมเป็นข้อเดียว นับวันทำการจากบิลสุดท้าย (วันที่ PO ครบ)
    # เดิมแยกรายบิล นับจากบิลแรก — Losartan 50 บิล 19/10 ขึ้น "31 วันทำการ" ทั้งที่ PO 031.05 เพิ่งครบ 27/11 (user สั่ง 01/12/2569)
    groups[(who, p['เลขที่PO'], p['บิล(ชีท)'])].append(x)
    gpo[(who, p['เลขที่PO'], p['บิล(ชีท)'])] = p


def bill_block(n, po, bill, rows, p):
    by_bill = defaultdict(list)
    for x in rows:
        if x['recv']:
            by_bill[x['bill']].append(x['recv'])
    recv = max((min(v) for v in by_bill.values()), default=None)   # วันที่ PO ครบ = บิลที่มาหลังสุด
    wd = workdays(recv, today) if recv else None
    co = re.sub(r'^บริษัท\s*|\s*จ[ําา]?กัด.*$', '', rows[0]['co']).strip()
    items = defaultdict(float)
    for x in rows:
        items[(x['code'], x['unit'])] += x['u']
    names_txt = ' + '.join(f'{names[c]} {qf(q)} x {u}' for (c, u), q in items.items())
    if len(by_bill) > 1:
        bl = ' + '.join(f'{b} (มา {dm(min(v))})' for b, v in sorted(by_bill.items(), key=lambda kv: min(kv[1])))
        head = f'{n}. {names_txt}\n   {po} ({co}) บิล {bl} · PO ครบ {dm(recv)}'
    else:
        head = f'{n}. {names_txt}\n   บิล {bill} ({po} · {co}) ของมา {dm(recv) if recv else "-"}'
    head += f' · ระบบขึ้น "{p["สถานะในระบบ"]}"'
    if wd is not None:
        head += f' · ถึงวันนี้ {wd} วันทำการ' + (f' (เกิน {INSPECT_LIMIT})' if wd > INSPECT_LIMIT else '')
    if p['ผล'] not in ('ตรงกัน',) and not p['ผล'].startswith('รอยามาส่ง'):
        head += f'\n   ระบบ: {p["ผล"]}'
    lines = [head]
    urgent = False
    for (c, u) in items:
        ok, why = urgency(c)
        if ok:
            urgent = True
            lines.append(f'   - {names[c]}: ' + ' · '.join(why))
    hn = note_for(po, *(c for (c, _) in items))
    if hn:
        lines.append(f'   ({hn})')
    lf = last_follow.get(po) or next((last_follow[c] for (c, _) in items if c in last_follow), '')
    late =wd is None or wd > INSPECT_LIMIT or not p['ผล'].startswith(('ตรงกัน', 'รอยามาส่ง'))
    return urgent, late, '\n'.join(lines), lf


OPEN = {'ชมพู่': 'แจ้งมีรายการตรวจรับตามรายการยาดังนี้ครับ',
        'พี่โก้': 'แจ้งมีรายการรอทำชุดตรวจรับ/แก้ข้อมูล PO ตามรายการยาดังนี้ครับ',
        'พี่โบว์': 'แจ้งมีรายการยายังไม่มาส่ง ตามรายการยาดังนี้ครับ',
        'พี่หนุ่ม': 'แจ้งมีรายการยาบริจาค/สนับสนุนรอตรวจรับดังนี้ครับ'}
ASK = {'ชมพู่': 'รบกวนตรวจรับรายการด่วนก่อนนะครับ ขอบคุณครับ',
       'พี่โก้': 'รบกวนพี่โก้ทำชุดตรวจรับ/แก้ข้อมูลรายการด่วนก่อนนะครับ ขอบคุณครับ',
       'พี่โบว์': 'รบกวนพี่โบว์ช่วยติดตามบริษัทรายการด่วนก่อนนะครับ ขอบคุณครับ',
       'พี่หนุ่ม': 'รบกวนพี่หนุ่มมาตรวจรับด้วยนะครับ ขอบคุณครับ'}


def message(who, blocks):
    """blocks = (ด่วน, ข้อความ, ทวงแล้ว) → (ข้อความที่ส่ง, [(ข้อ, บรรทัดแรก, ทวงแล้ว)])
    "ทวงแล้ว" เป็นเตือนสำหรับ user เท่านั้น ห้ามอยู่ในข้อความที่ส่ง (user สั่ง 22/12/2569) → คืนแยกไปพิมพ์นอกข้อความ"""
    urg = [(b, lf) for u, b, lf in blocks if u]
    norm = [(b, lf) for u, b, lf in blocks if not u]
    if not blocks:
        return None, []
    followed = []
    out = [f'{who} ครับ {OPEN[who]}', f'(สถานะในระบบจัดซื้อ {dm(po_saved)} {po_saved:%H:%M} · คลัง {dm(saved)} {saved:%H:%M})']
    i = 1
    for title, lst in (('【ด่วน】', urg), ('【ตามปกติ】', norm)):
        if lst:
            out.append('')
            out.append(title)
            for b, lf in lst:
                out.append(re.sub(r'^\d+\.', f'{i}.', b))
                if lf:
                    first = re.sub(r'^\d+\.\s*', '', b.split('\n')[0])
                    po = re.search(r'PO \d+\.\d+/\d+', b)
                    label = po.group(0) if first.startswith('PO') else first[:45] + (f' ({po.group(0)})' if po else '')
                    followed.append((i, label, lf))
                i += 1
    out += ['', ASK[who]]
    return '\n'.join(out), followed


msgs, in_window, followed = {}, {}, {}
for who in ('ชมพู่', 'พี่โก้'):
    blocks, n_ok = [], 0
    for (w, po, bill), rows in sorted(groups.items(), key=lambda kv: kv[0][1]):
        if w == who:
            urgent, late, text, lf = bill_block(0, po, bill, rows, gpo[(w, po, bill)])
            if urgent or late or a.all:      # ตามปกติ = เกิน INSPECT_LIMIT วันทำการ — ยังอยู่ในกำหนดไม่ทวง (--all ดูทั้งหมด)
                blocks.append((urgent, text, lf))
            else:
                n_ok += 1
    (msgs[who], followed[who]), in_window[who] = message(who, blocks), n_ok

# พี่โก้: PO ที่ระบบไม่ตรงบิล (ยอดเกิน/ขาด) แต่ของไม่ได้รอตรวจรับในคลังแล้ว
extra, extra_followed = [], []
for p in po_rows:
    if p['ผล'].startswith('ยอดบิล') and not any(k[1] == p['เลขที่PO'] for k in groups):
        lf = last_follow.get(p['เลขที่PO'], '')
        (extra_followed if lf else extra).append(f'- {p["เลขที่PO"]} บิล {p["บิล(ชีท)"]}: {p["ผล"]} · ระบบขึ้น "{p["สถานะในระบบ"]}"'
                                                 + (f' ← ทวงแล้ว {lf}' if lf else ''))

# พี่โบว์: PO รอยามาส่ง (ใช้ตัวจับคู่ชื่อ↔รหัสของ pr.py) — รูปแบบราย PO (user สั่ง 01/12/2569):
#   "PO … มูลค่ารวม … บาท · มียาทั้งหมด N รายการ · มาส่งแล้ว X รายการ (…) · ยังไม่มา Y รายการ" + ยาที่ยังไม่มา จำนวน x ขนาดบรรจุ (มูลค่า)
#   จำนวนรายการ/จำนวน/มูลค่า มาจากใบเสนอราคาที่ po_docs ดึงจากระบบ · วันออก PO ใช้ "วันที่บนใบPO" ที่กรอกจากรูปถ้าต่างจากระบบ
po_paper = {}
if os.path.exists(po_docs.CMP_CSV):
    with open(po_docs.CMP_CSV, encoding='utf-8-sig', newline='') as f:
        for r in csv.DictReader(f):
            if (r.get('วันที่บนใบPO') or '').strip():
                po_paper[r['เลขที่PO']] = pr.be_date(r['วันที่บนใบPO'].strip())


def missing_detail(quote, short_amt):
    """แถวใบเสนอราคาที่มูลค่า = ยอดที่ยังขาด (ยาไม่มา 1 รายการ) → 'จำนวน x ขนาดบรรจุ (มูลค่า บาท)'"""
    hit = [x for x in (quote or {}).get('items', []) if x.get('จำนวนเงิน') is not None and abs(x['จำนวนเงิน'] - short_amt) < 0.01]
    if len(hit) != 1:
        return None
    if not hit[0].get('ขนาดบรรจุ'):   # ใบเสนอราคาบริษัทอื่น (po_docs.read_by_vat) ไม่มีช่องขนาดบรรจุ
        return f'จำนวน {qf(hit[0]["จำนวน"])} ({short_amt:,.2f} บาท)'
    return f'{qf(hit[0]["จำนวน"])} x {hit[0]["ขนาดบรรจุ"]} ({short_amt:,.2f} บาท)'


# ทุกข้อต้องระบุชื่อยาที่ตามทุกรายการ (user สั่ง 09/12/2569) — ใบเสนอราคาบริษัทเอกชนอ่านชื่อ/หน่วยไม่ได้ และชื่อในระบบอาจผิด
# (PO 190.05 ระบบเขียน "ถุงยาขนาด 10g" ใบ PO = ตลับพลาสติก) → ชื่อ/หน่วยที่อ่านจากรูปใบ PO เก็บใน CSV นี้ ใช้ซ้ำทุกรอบ
# มูลค่าในแถวต้องตรงแถวใบเสนอราคาลำดับเดียวกัน ไม่ตรง = ไม่ใช้ชื่อนั้น (กันลำดับเลื่อนหลัง po_docs --redo)
PO_NAMES_CSV = os.path.join(po_docs.DOCS_DIR, '_ชื่อยาจากใบPO.csv')
po_names = {}
if os.path.exists(PO_NAMES_CSV):
    with open(PO_NAMES_CSV, encoding='utf-8-sig', newline='') as f:
        for r in csv.DictReader(f):
            po_names[(r['เลขที่PO'].strip(), int(r['ลำดับ']))] = r


def quote_line(po, i, it, warn, codes=()):
    """'   - ยังไม่มา: <ชื่อ> <จำนวน> x <หน่วย> (<มูลค่า> บาท)' จากแถว i ของใบเสนอราคา + ชื่อ/หน่วยจาก PO_NAMES_CSV
    ไม่มีใน CSV: ชื่อ TMT ของ GPO ขึ้นต้นด้วยคำแรกของชื่อยาใน Master ตัวเดียวใน codes → ใช้ชื่อ Master (สั้นกว่า)"""
    amt = it.get('จำนวนเงิน')
    ov = po_names.get((po, i + 1))
    if ov and amt is not None and abs(float(ov['จำนวนเงิน'].replace(',', '')) - amt) >= 0.01:
        warn.append(f'{po} ลำดับ {i + 1}: มูลค่าใน {os.path.basename(PO_NAMES_CSV)} ({ov["จำนวนเงิน"]}) ไม่ตรงใบเสนอราคา ({amt:,.2f}) — เช็คลำดับ')
        ov = None
    tmt = re.sub(r'[^a-z]', '', str(it.get('ชื่อ') or '').lower())
    keys = [(c, re.match(r'[A-Za-z]+', str(names[c]).strip())) for c in codes]
    same = [c for c, k in keys if k and len(k.group(0)) >= 5 and tmt.startswith(k.group(0).lower()[:6])]
    name = ((ov or {}).get('ชื่อยา', '').strip() or (names[same[0]] if len(same) == 1 else '')
            or str(it.get('ชื่อ') or '').split(',')[0].strip())
    unit = (ov or {}).get('หน่วย', '').strip() or str(it.get('ขนาดบรรจุ') or '').strip()
    if not name:
        name = '[ชื่อยา?]'
        warn.append(f'{po} ลำดับ {i + 1} (จำนวน {qf(it.get("จำนวน") or 0)}' + (f' · {amt:,.2f} บาท' if amt is not None else '')
                    + f'): ใบเสนอราคาไม่มีชื่อ — Read รูปใบ PO แล้วเติมแถวใน {PO_NAMES_CSV} ก่อนส่ง')
    qty = qf(it.get('จำนวน') or 0) + (f' x {unit}' if unit else '')
    return f'   - ยังไม่มา: {name} {qty}' + (f' ({amt:,.2f} บาท)' if amt is not None else '')


pos = [p for p in (pr.load_po() or []) if p['issued'] is not None]
head_blocks, partial_warn = [], []
for p in sorted(pos, key=lambda p: po_paper.get(p['เลขที่PO'], p['issued'])):
    issued = po_paper.get(p['เลขที่PO'], p['issued'])
    days = (today - issued).days
    codes = [c for c in names if c not in SKIP_HEAD and pr.po_match(c, names[c], [p])[0]]
    partial = p['ผล'].startswith('ส่งบางส่วน')
    po_amt, got_amt = float(p['ยอดPO'] or 0), float(p['ยอดบิล(ชีท)'] or 0) if partial else 0.0
    got = defaultdict(float)
    for b in (p['บิล(ชีท)'].split('+') if partial else []):
        for k, q in bill_items.get(key_bill(b), {}).items():
            got[k] += q
    got_codes = list(dict.fromkeys(c for c, _ in got))
    miss = [c for c in codes if c not in got_codes]
    # พี่โบว์ตามบริษัท = ยาที่ยังไม่มา · ยาที่มาแล้วแต่จ่ายไม่ได้เพราะรอตรวจรับ อยู่ในข้อความชมพู่/พี่โก้
    urgent_codes = [(c, urgency(c)[1]) for c in (miss or codes) if c not in pr.NOT_URGENT and c not in cut and urgency(c)[0]]
    if not urgent_codes and days <= (PARTIAL_DAYS if partial else pr.PO_OVERDUE_DAYS):
        continue
    co = re.sub(r'^บริษัท\s*|\s*จ[ําา]?กัด.*$', '', p['บริษัท(ระบบ)']).strip()
    quote = po_docs.load_quotation(p['เลขที่PO'])
    n_all = len(quote['items']) if quote and quote.get('items') else None
    when = f'ออก {dm(issued)}' + (f' (ระบบลง {dm(p["issued"])})' if issued != p['issued'] else '')
    lines = [f'0. {p["เลขที่PO"]} มูลค่ารวม {po_amt:,.2f} บาท ({co}) {when} · ' + (f'ออก PO มาแล้ว {days} วัน' if partial else f'ยังไม่มาส่ง {days} วัน')]
    if n_all is None:
        partial_warn.append(f'{p["เลขที่PO"]}: ไม่มีรายการจากใบเสนอราคา (ยังไม่ดึง/อ่านไม่ได้) — นับรายการจากชื่อในระบบ "{p["label"]}" เปิดใบ PO ดูก่อนส่ง')
    n_total = n_all or len(set(codes) | set(got_codes))
    if not partial:
        lines.append(f'   มียาทั้งหมด {n_total} รายการ · ยังไม่มาทั้ง {n_total} รายการ')
        if n_all:
            lines += [quote_line(p['เลขที่PO'], i, it, partial_warn, codes) for i, it in enumerate(quote['items'])]
        else:
            lines += [f'   - ยังไม่มา: {names[c]}' for c in codes]
    else:
        n_miss = n_total - len(got_codes)
        lines.append(f'   มียาทั้งหมด {n_total} รายการ · มาส่งแล้ว {len(got_codes)} รายการ ('
                     + ' · '.join(names.get(c, c) for c in got_codes) + f') · ยังไม่มา {n_miss} รายการ')
        # จับรหัสยาที่ยังไม่มาไม่ได้ แต่ขาด 1 รายการ = หาแถวใบเสนอราคาที่มูลค่าเท่ายอดที่ยังขาด (PO 196.05 Amikacin 09/12/2569)
        hit = [(i, x) for i, x in enumerate((quote or {}).get('items', []))
               if x.get('จำนวนเงิน') is not None and abs(x['จำนวนเงิน'] - (po_amt - got_amt)) < 0.01] if not miss and n_miss == 1 else []
        if len(hit) == 1:
            lines.append(quote_line(p['เลขที่PO'], hit[0][0], hit[0][1], partial_warn, codes))
        elif len(miss) != n_miss or not miss:   # ชื่อย่อในระบบจัดซื้อจับคู่รหัสไม่ครบ (ISMO 30/11/2569) / มาไม่ครบจำนวน
            partial_warn.append(f'{p["เลขที่PO"]} "{p["label"]}": ยังไม่มา {n_miss} รายการตามใบเสนอราคา แต่จับรหัสได้ {len(miss)} '
                                f'({", ".join(names[c] for c in miss) or "-"}) · ยอดยังขาด {po_amt - got_amt:,.2f} บาท — '
                                'เปิดใบ PO เทียบ แล้วเพิ่ม PO_ALIAS ใน pr.py')
        det = missing_detail(quote, po_amt - got_amt) if len(miss) == 1 else None
        why = dict(urgent_codes)
        for c in miss:
            txt = f'   - ยังไม่มา: {names[c]}' + (f' {det}' if det else '')
            lines.append(txt + (' — ' + ' · '.join(why[c]) if c in why else ''))
        if len(miss) > 1 or (miss and not det):
            lines.append(f'   (ยังขาดรวม {po_amt - got_amt:,.2f} บาท)')
    for c, why in urgent_codes:
        if not (partial and c in miss):
            lines.append(f'   - {names[c]}: ' + ' · '.join(why))
    hn = note_for(p['เลขที่PO'], *codes)
    if hn:
        lines.append(f'   ({hn})')
    head_blocks.append((bool(urgent_codes), '\n'.join(lines), last_follow.get(p['เลขที่PO'], '')))
msgs['พี่โบว์'], followed['พี่โบว์'] = message('พี่โบว์', head_blocks)

# พี่หนุ่ม: ยาบริจาค/สนับสนุน (ชนิดรายการ) รอตรวจรับ — ไม่มี PO ไม่อยู่ในระบบจัดซื้อ · ผู้ตรวจรับ = พี่หนุ่ม (ไลน์ส่วนตัว ไม่อยู่ในกลุ่มจัดซื้อ)
# ทวงทุกรายการที่ค้าง ไม่รอเกินกำหนด (user สั่ง 11/12/2569: ยาบริจาค/สนับสนุนทวงพี่หนุ่มมาตรวจรับด้วย)
dn_blocks, _dg = [], defaultdict(list)
for x in donate:
    _dg[(x['bill'], x['co'])].append(x)
for (bill, co), rows in _dg.items():
    recv = min((x['recv'] for x in rows if x['recv']), default=None)
    wd = workdays(recv, today) if recv else None
    its = ' + '.join(f"{names[x['code']]} {qf(x['u'])} x {x['unit']} (lot {x['lot']}"
                     + (f" exp {x['exp']:%d/%m/%Y}" if isinstance(x['exp'], dt.datetime) else '') + ')' for x in rows)
    head = (f"0. {its}\n   {rows[0]['kind']} · เอกสาร {bill or '-'} ({co}) ของมา {dm(recv) if recv else '-'}"
            + (f' · ถึงวันนี้ {wd} วันทำการ' if wd is not None else ''))
    lines, urgent = [head], False
    for c in dict.fromkeys(x['code'] for x in rows):
        ok, why = urgency(c)
        if ok:
            urgent = True
            lines.append(f'   - {names[c]}: ' + ' · '.join(why))
    lf = next((last_follow[x['code']] for x in rows if x['code'] in last_follow), '')
    dn_blocks.append((urgent, '\n'.join(lines), lf))
msgs['พี่หนุ่ม'], followed['พี่หนุ่ม'] = message('พี่หนุ่ม', dn_blocks)

for who in ('ชมพู่', 'พี่โก้', 'พี่โบว์', 'พี่หนุ่ม'):
    if a.only and a.only != who:
        continue
    print(f'\n━━━━ ถึง {who} ━━━━')
    if who == 'พี่หนุ่ม':
        print('[ส่งไลน์ส่วนตัว — พี่หนุ่มไม่อยู่ในกลุ่มจัดซื้อ]')
    print(msgs[who] or '(ไม่มีรายการ)')
    if followed.get(who):
        print('\n[นอกข้อความ — ทวงแล้ว ไม่อยู่ในข้อความที่ส่ง · ทวงซ้ำวันถัดไปให้ตัดข้อนั้นออก]')
        for n, first, lf in followed[who]:
            print(f'- ข้อ {n} {first}: ทวงแล้ว {lf}')
    if in_window.get(who):
        print(f'\n[นอกข้อความ] ยังอยู่ในกำหนด {INSPECT_LIMIT} วันทำการ {in_window[who]} บิล ไม่ได้ใส่ (--all ดูทั้งหมด)')
    if who == 'พี่โก้' and extra:
        print('\n[PO ระบบไม่ตรงบิล — ยังไม่เคยทวง ใส่ในข้อความถึงพี่โก้ได้]\n' + '\n'.join(extra))
    if who == 'พี่โก้' and extra_followed:
        print('\n[นอกข้อความ — PO ระบบไม่ตรงบิล ที่ทวงแล้ว]\n' + '\n'.join(extra_followed))
    if who == 'พี่โบว์' and partial_warn:
        print('\n[ตรวจเองก่อนส่ง — PO ส่งบางส่วน]\n' + '\n'.join('- ' + w for w in partial_warn))

print('\n━━━━ ข้อสังเกตหัวหน้าในทะเบียนตามยา (สำหรับ user — เทียบกับร่างก่อนส่ง) ━━━━')
for r, keys in head_rows:
    if r.get('สถานะ', '').strip().startswith(('ปิด', 'เสร็จ', 'มาแล้ว')):
        continue
    print(f'- {r.get("วันที่ตอบ") or r.get("วันที่ตาม")} {r.get("รายการ")} [{", ".join(keys) or "-"}]: {r.get("หัวหน้าตอบ")}'
          + (f' → ต้องทำ: {r.get("ต้องทำต่อ")}' if r.get('ต้องทำต่อ', '').strip() else '') + f' · สถานะ {r.get("สถานะ", "-")}')

print('\n━━━━ ไม่ต้องทวง (สำหรับ user) ━━━━')
for x, p in mismatch:
    print(f'- {names[x["code"]]} lot {x["lot"]} บิล {x["bill"]}: ระบบขึ้น "{p["สถานะในระบบ"]}" แต่ Master ยังรอตรวจรับ — คลังลงตรวจรับเอง (เช็ครูปตรวจรับ)')
for x in nosys:
    print(f'- {names[x["code"]]} lot {x["lot"]} บิล {x["bill"] or "-"} ({x["co"]}): Master รอตรวจรับ แต่ไม่พบบิลในระบบจัดซื้อ — ถาม user')
print(f'\nแหล่ง: {STOCK} (เซฟ {saved:%d/%m/%Y %H:%M}) · {pr.PO_CSV} (po_match {po_saved:%d/%m/%Y %H:%M}) · วันทำการยังไม่หักวันหยุดราชการ')
