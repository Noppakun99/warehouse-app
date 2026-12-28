"""จับคู่ PO ในระบบติดตามการสั่งซื้อ (Apps Script ของจัดซื้อ) กับบิลในชีท 'รับยา' (read-only)
usage: python scripts/po_match.py [--file <recv.xlsm>] [--stock <ยอดคลัง.xlsm>] [--short-ok "45.05/2570,..."] [--commit]
- PO ส่งหลายบิล: ลงครั้งเดียวเมื่อยอดบิลรวม = ยอด PO → เลขบิล "A (1,234.50), B (567.00)" (ยอดรวม VAT ต่อบิล — หัวหน้าสั่ง 16/11/2569) วันที่ = วันรับบิลสุดท้าย · ยังไม่ครบ = "ส่งบางส่วน" รอ
- --short-ok = PO ที่จัดซื้อยืนยันว่าบริษัทไม่ส่งส่วนที่เหลือแล้ว → ลงด้วยบิลที่ได้จริง (ห้ามใส่เองโดยไม่มีคำยืนยันจากจัดซื้อ)
- ดึง PO ทุกใบจากระบบ → จับคู่บิลด้วยเลข PO ในคอลัมน์ I (7.05/2570 = PO 007.05/2570)
  บิลที่ช่อง PO ว่าง/'-' → ลองจับคู่จากยอด (ยอดบิล = ยอด PO และรับหลังวันออก PO, เจอใบเดียว) แล้ว flag ให้แก้ PO ในชีท
- เซฟผล _POจัดซื้อ_จับคู่บิล.csv (เขียนทับทุกรอบ = snapshot ล่าสุด) ไว้ข้างทะเบียนส่งบิลจัดซื้อ
- ท้ายรอบเรียก po_docs.sync() ดึงใบ PO + ใบเสนอราคาของ PO ใหม่/ที่ถูกเปลี่ยนมาเก็บ + เทียบมูลค่า (--no-docs = ข้าม)
- แล้วรัน import-po.mjs --commit อัปเดตตาราง purchase_order ให้หน้า "จัดตาม PO" ในแอป (--no-po-import = ข้าม) — ข้อนี้เขียน DB แม้ไม่ใส่ --commit
- --commit = บันทึก "ยามาส่ง" (แท็บคลังยาเท่านั้น) ให้ PO สถานะ รอยามาส่ง ที่จับคู่ด้วยเลข PO + บิลเดียว + ยอดตรง
  ระบบไม่มีปุ่มย้อนกลับ → จับคู่จากยอด/หลายบิล/ยอดไม่ตรง ไม่ลงให้ ต้องแก้ข้อมูลก่อน
  ยกเว้นยอดในระบบผิดแต่บิล = ยอดบนใบ PO จริง (คอลัมน์ ยอดใบPO ที่กรอกจากรูป · ไม่มีใช้ ยอดใบเสนอราคา ใน CMP_CSV)
  → ลงได้ + ผลขึ้น "ยอดในระบบผิด … แจ้งจัดซื้อแก้" (user สั่ง 28/12/2569) · เฉพาะ PO ไม่ใช่ GPO + เลข PO + บิลเดียว
- PO โหมด GPO (Receive_Mode=GPO · user สั่งเพิ่ม 04/12/2569): --commit ลง "บันทึกรับรายการ" ทีละบิลทันทีที่บิลมา (api_receiveItems)
  จับคู่แถวชีทกับรายการใน PO ด้วยชื่อ · จับไม่ได้/จำนวนเกิน/หน่วยดูไม่ตรงกับยอดเงิน = ไม่ลง ให้ลงในหน้าเว็บเอง (gpo_plan)
"""
import sys, os, re, csv, json, datetime, warnings, urllib.request, urllib.parse
from collections import OrderedDict, defaultdict
import openpyxl
sys.stdout.reconfigure(encoding='utf-8')
warnings.filterwarnings('ignore')

RECV_XLSM = r'C:\Users\PRH0000484\OneDrive\รับจากการซื้อ_ยืม_ตุลา2567-2569.xlsm'
OUT_DIR = r'C:\Users\PRH0000484\Desktop\ยอดคงคลัง\ส่งบิลให้พี่โก้'
OUT_CSV = os.path.join(OUT_DIR, '_POจัดซื้อ_จับคู่บิล.csv')
CMP_CSV = os.path.join(OUT_DIR, 'ใบPO_ใบเสนอราคา', '_เทียบมูลค่า_PO_ใบเสนอราคา.csv')   # = po_docs.CMP_CSV
ENV_LOCAL = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), '.env.local')
WAIT_DELIVERY = 'รอยามาส่ง'
WAIT_PARTIAL = 'รับของบางส่วน (ค้างส่ง)'   # PO โหมด GPO รับไปบางรายการ
WAIT_EGP = 'รอจัดทำ PO eGP'
GPO_MODE = 'GPO'
RECEIVER = 'นายนพคุณ ฉายขุนทด'   # ช่อง "ผู้รับของ (ลงชื่อ)" ของ api_receiveItems
OVERDUE_DAYS = 10
PO_RE = re.compile(r'(\d+)\.(\d+)/(\d{4})')


def api_url():
    # URL เว็บแอปเขียนลงระบบของจัดซื้อได้โดยไม่ต้องล็อกอิน → เก็บใน .env.local (gitignore) ไม่ใส่ในโค้ด
    url = os.environ.get('PO_TRACKER_URL', '')
    if not url and os.path.exists(ENV_LOCAL):
        for line in open(ENV_LOCAL, encoding='utf-8'):
            if line.startswith('PO_TRACKER_URL='):
                url = line.split('=', 1)[1].strip().strip('"\'')
    if not url:
        raise RuntimeError('ไม่พบ PO_TRACKER_URL ใน .env.local (https://script.google.com/macros/s/<id> ของเว็บแอปติดตามการสั่งซื้อ)')
    url = url.rstrip('/')
    if url.endswith('/exec'):
        url = url[:-len('/exec')]
    return url + '/callback?nocache_id=1'


def call(fn, *args):
    body = urllib.parse.urlencode({'request': json.dumps([fn, json.dumps(list(args)), None, [0], None, None, 1, 0])})
    req = urllib.request.Request(api_url(), data=body.encode(), headers={
        'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8', 'X-Same-Domain': '1'})
    t = urllib.request.urlopen(req, timeout=180).read().decode('utf-8')
    events = json.loads(t[t.find('\n') + 1:])
    for ev in events:
        if ev[0] == 'op.exec':
            return json.loads(ev[1][1])
    raise RuntimeError(f'{fn} ล้ม: {json.dumps(events, ensure_ascii=False)[:500]}')


def po_key(s):
    m = PO_RE.search(str(s or ''))
    return (int(m.group(1)), m.group(2), m.group(3)) if m else None


def load_doc_totals(path=CMP_CSV):
    """{po_key: (ยอด, ชื่อเอกสาร)} จากเอกสารจริง — ยอดใบPO (กรอกจากรูปใบ PO) ก่อน ไม่มีจึงใช้ยอดใบเสนอราคา (อ่านจาก PDF)
    ใบเสนอราคาอาจไม่เท่าใบ PO (เคยเจอใบ PO สูงกว่าใบเสนอราคา) จึงยึดใบ PO ก่อน · ไม่มีไฟล์ = {}"""
    out = {}
    if not os.path.exists(path):
        return out
    for r in csv.DictReader(open(path, encoding='utf-8-sig')):
        k = po_key(r.get('เลขที่PO'))
        for col, label in (('ยอดใบPO', 'ใบ PO'), ('ยอดใบเสนอราคา', 'ใบเสนอราคา')):
            v = re.sub(r'[^\d.]', '', str(r.get(col) or ''))
            if k and v:
                out[k] = (round(float(v), 2), label)
                break
    return out


def short(iso):
    if not iso:
        return ''
    y, m, d = iso.split('-')
    return f'{d}/{m}/{int(y) + 543}'


def arg(name, default=None):
    return sys.argv[sys.argv.index(name) + 1] if name in sys.argv else default


def read_bills(src, since):
    ws = openpyxl.load_workbook(src, read_only=True, data_only=True)['รับยา']
    return bills_from_rows(ws.iter_rows(min_row=2, max_col=18, values_only=True), since)


def bills_from_rows(rows, since):
    """บิลการซื้อในชีท รับยา (rows = tuple ค่าตั้งแต่แถว 2) ตั้งแต่ since — key เดียวกับ bill_handover (บิล+บริษัท+วันรับ)"""
    bills = OrderedDict()
    for n, r in enumerate(rows, 2):
        if len(r) < 18 or r[4] != 'การซื้อ' or not isinstance(r[14], datetime.datetime):
            continue
        rd = r[14].date()
        if rd < since:
            continue
        bill, co = str(r[7]).strip(), str(r[17]).strip()
        b = bills.setdefault((bill, co, rd), {'bill': bill, 'company': co, 'date': rd.isoformat(),
                                              'pos': set(), 'total': 0.0, 'rows': [], 'names': []})
        b['pos'].add(str(r[8] or '-').strip())
        b['total'] += float(r[13] or 0)
        b['rows'].append(n)
        b['names'].append(str(r[3]).strip())
        b.setdefault('lines', []).append({'row': n, 'code': str(r[1] or '').strip(), 'name': str(r[3]).strip(),'qty': float(r[9] or 0), 'unit': str(r[10] or '').strip()})
    return list(bills.values())


def _num(v):
    return int(v) if float(v).is_integer() else v


# ชื่อรายการใน PO (คำแรก ตัวเล็ก) → คำแรกของชื่อในชีทที่เป็นยาเดียวกัน (PO 211.05 ระบบเขียน Epinephrine · ชีท Adrenaline 09/12/2569)
GPO_SYNONYM = {'epinephrine': ('adrenaline',), 'amitryptyline': ('amitriptyline',)}   # amitryptyline = สะกดตามระบบจัดซื้อ (PO 220.05/2570)
# หน่วยใน PO ≠ หน่วยในชีท: ใช้ชีท `ขนาดลัง` (ตาราง CaseSize ใน ยอดคลังยา_69.xlsm — แหล่งเดียวกับแอป/pr.py · CONTEXT §ลัง)
# คีย์ รหัส+บริษัท+หน่วยซื้อ · คอลัมน์ `เรียกว่า` ตรงหน่วยใน PO → จำนวนที่ลง = คอลัมน์ J ÷ `จำนวนต่อลัง`
# ไม่มีในชีท / เรียกว่าไม่ตรงหน่วย PO = ลงจำนวนคอลัมน์ J ตรงๆ (ชีท 30เม็ด vs PO ขวด นับเท่ากัน) · เพิ่มขนาดใหม่ = แก้ชีท (excel-com) ไม่ใช่แก้ที่นี่
# ตัวอย่างแรก: Adrenaline 1501113 GPO amp 50 เรียกว่า กล่อง (user ยืนยัน 09/12/2569 · PO 211.05)
STOCK_XLSM = r'C:\Users\PRH0000484\OneDrive\ยอดคลังยา_69.xlsm'
_case = None


def case_sizes():
    """{(รหัส, บริษัท, หน่วยซื้อ): (จำนวนต่อลัง, เรียกว่า)} จากชีท ขนาดลัง — อ่านครั้งเดียวเมื่อมี PO GPO ต้องจับคู่"""
    global _case
    if _case is None:
        wb = openpyxl.load_workbook(arg('--stock', STOCK_XLSM), read_only=True, data_only=True)
        rows = list(wb['ขนาดลัง'].iter_rows(values_only=True))
        wb.close()
        h = [str(x or '').strip() for x in rows[0]]
        ci, co, ui, ni, wi = (h.index(k) for k in ('รหัส', 'บริษัท', 'หน่วยซื้อ', 'จำนวนต่อลัง', 'เรียกว่า'))
        _case = {(str(r[ci]).strip(), str(r[co] or '').strip(), str(r[ui] or '').strip()): (float(r[ni]), str(r[wi] or '').strip())
                 for r in rows[1:] if r[ci] not in (None, '') and r[ni] not in (None, '')}
    return _case


def gpo_plan(p, ms, items, receipts, bill_total, po_total):
    """PO โหมด GPO (รับทีละรายการ — หัวหน้าเพิ่ม 02/12/2569): แปลงแถวชีทของบิลที่ยังไม่ลงระบบ → lines ของ api_receiveItems ทีละบิล
    จับคู่แถวชีทกับรายการใน PO ด้วยคำแรกของชื่อรายการ (+ ตัวเลขความแรงในชื่อรายการต้องอยู่ในชื่อแถวชีท) · จำนวน = คอลัมน์ J ตรงๆ
    คืน (plan, left, err) — plan = [(bill, lines)] · left = {Item_ID: ค้างหลังลง} · err = เหตุที่ลงให้ไม่ได้ (ลงในหน้าเว็บเอง)"""
    its = [i for i in items if i['PO_Number'] == p['PO_Number']]
    if not its:
        return [], {}, 'จัดซื้อยังไม่ได้ระบุรายการยาใน PO'
    got = defaultdict(float)
    done_bills = set()
    for x in receipts:
        if x['PO_Number'] == p['PO_Number']:
            got[x['Item_ID']] += float(x['Qty_Received'] or 0)
            done_bills.add(str(x['Bill_Number']).strip())
    keys = {}
    for i in its:
        nm = str(i['Item_Name']).strip()
        w = re.match(r'[A-Za-z]+', nm)
        keys[i['Item_ID']] = ((w.group(0) if w else nm).lower(), re.findall(r'\d+(?:\.\d+)?', nm))
    plan = []
    for b, _ in ms:
        if b['bill'] in done_bills:
            continue
        lines = OrderedDict()
        for ln in b['lines']:
            flat = re.sub(r'[^0-9a-z]', '', ln['name'].lower())
            hit = [i for i in its if any(flat.startswith(k) for k in (keys[i['Item_ID']][0],) + GPO_SYNONYM.get(keys[i['Item_ID']][0], ()))
                   and all(d in ln['name'] for d in keys[i['Item_ID']][1])]
            if len(hit) != 1:
                return [], {}, f"แถว {ln['row']} {ln['name']} จับคู่รายการยาใน PO ได้ {len(hit)} รายการ"
            i = hit[0]
            l = lines.setdefault(i['Item_ID'], {'itemId': i['Item_ID'], 'qty': 0.0, 'name': i['Item_Name'],
                                                'unit': i['Unit'], 'sheet': []})
            cs = case_sizes().get((ln['code'], b['company'], ln['unit'])) if ln['unit'] != str(i['Unit']).strip() else None
            pack = cs[0] if cs and cs[1] == str(i['Unit']).strip() else None
            if pack and ln['qty'] % pack:
                return [], {}, f"แถว {ln['row']} {ln['name']} {_num(ln['qty'])} {ln['unit']} ไม่ลงตัว 1 {i["Unit"]} = {_num(pack)} {ln["unit"]} (ชีท ขนาดลัง)"
            l['qty'] += ln['qty'] / pack if pack else ln['qty']
            l['sheet'].append(f"{ln['name']} {_num(ln['qty'])} x {ln['unit']}")
        plan.append((b, list(lines.values())))
        for l in lines.values():
            got[l['itemId']] += l['qty']
    left = {i['Item_ID']: float(i['Qty_Ordered'] or 0) - got[i['Item_ID']] for i in its}
    over = [i['Item_Name'] for i in its if left[i['Item_ID']] < -1e-9]
    if over:
        return [], {}, f"จำนวนรับเกินจำนวนสั่ง: {', '.join(over)}"
    # จำนวนคนละหน่วยกับ PO (ชีท = หน่วยบรรจุ · ระบบ = หน่วยที่จัดซื้อพิมพ์) จับได้จากยอดเงิน: ครบ PO แต่ยังค้าง หรือกลับกัน
    complete = all(v < 1e-9 for v in left.values())
    if abs(bill_total - po_total) < 0.005 and not complete:
        return [], {}, 'ยอดบิลครบ PO แต่จำนวนยังค้าง — หน่วยในชีทอาจไม่ตรงหน่วยใน PO'
    if bill_total < po_total - 0.005 and complete:
        return [], {}, 'จำนวนครบทุกรายการแต่ยอดบิลไม่ถึงยอด PO — หน่วย/ราคาอาจไม่ตรง'
    return plan, left, None


def po_since(pos):
    """วันสั่งทำ PO ใบแรกในระบบ — บิลที่รับก่อนวันนี้ไม่ต้องจับคู่"""
    return min(datetime.date.fromisoformat(p['PO_Request_Date']) for p in pos if p['PO_Request_Date'])


def match(pos, bills, short_ok=None, items=(), receipts=(), doc_totals=None):
    """คืน (out, todo) — out = แถวผลจับคู่ (PO ทุกใบ + บิลที่ไม่มีคู่), todo = [(po, {bill, date, total[, gpo]})] ที่ลงระบบได้เลย
    items/receipts = รายการยา + ประวัติรับของ PO โหมด GPO (api_bootstrap) → todo มี 'gpo' = [(บิล, lines)] ลงทีละบิลด้วย api_receiveItems
      (GPO ลงทันทีที่บิลมา ไม่รอครบ PO · ส่งไม่ครบแล้วบริษัทไม่ส่ง = "ปิดรับทั้งที่ยังค้าง" ในหน้าเว็บ --short-ok ไม่ใช้กับ GPO)
    short_ok = เลข PO ที่จัดซื้อยืนยันแล้วว่าบริษัทไม่ส่งส่วนที่เหลือ → ลงด้วยบิลที่ได้จริง (ไม่งั้นส่งบางส่วน = รอ)
    doc_totals = {po_key: (ยอด, ชื่อเอกสาร)} (ไม่ส่ง = อ่านจาก CMP_CSV) — ใช้ตัดสินเมื่อยอดบิล ≠ ยอดในระบบ
    แถวบิลที่ไม่มีคู่: 'ผล' ขึ้นต้น 'บิลไม่มีคู่ในระบบ' · PO ก่อนเริ่มใช้ระบบ (เลขต่ำกว่าใบแรกในปีเดียวกัน) = 'ก่อนเริ่มใช้ระบบ' ไม่ใช่ปัญหา"""
    by_key = {po_key(p['PO_Number']): p for p in pos}
    first_no = {}
    for k in by_key:
        if k:
            first_no[k[2]] = min(first_no.get(k[2], k[0]), k[0])

    matched = defaultdict(list)   # PO_Number -> [(bill, วิธี)]
    loose = []                    # บิลที่จับคู่ PO ไม่ได้
    for b in bills:
        keys = {po_key(x) for x in b['pos']} - {None}
        bad = {x for x in b['pos'] if x not in ('-', '') and po_key(x) is None}
        if len(keys) == 1 and next(iter(keys)) in by_key:
            matched[by_key[next(iter(keys))]['PO_Number']].append((b, 'เลข PO'))
            continue
        if keys:  # มีเลข PO แต่ไม่อยู่ในระบบ หรือหลายเลขในบิลเดียว
            k = next(iter(keys))
            if len(keys) > 1:
                why = 'บิลเดียวหลายเลข PO'
            elif k[2] in first_no and k[0] < first_no[k[2]]:
                why = 'ก่อนเริ่มใช้ระบบ'
            else:
                why = 'PO ไม่อยู่ในระบบจัดซื้อ'
            loose.append((b, why))
            continue
        cand = [p for p in pos if p['PO_Issued_Date'] and p['PO_Issued_Date'] <= b['date']
                and abs(float(p['Total_Amount_VAT'] or 0) - b['total']) < 0.01]
        if len(cand) == 1:
            matched[cand[0]['PO_Number']].append((b, 'ยอดเงิน (ช่อง PO ในชีทว่าง)'))
        else:
            loose.append((b, f'รูปแบบ PO ผิด {",".join(bad)}' if bad else
                          ('ไม่มีเลข PO และหาจากยอดไม่ได้' if not cand else f'ยอดตรงหลาย PO ({len(cand)})')))

    if doc_totals is None:
        doc_totals = load_doc_totals()
    today = datetime.date.today()
    short_ok = {po_key(x) for x in (short_ok or ())} - {None}
    out, todo = [], []
    for p in sorted(pos, key=lambda p: po_key(p['PO_Number']) or (0, '', '')):
        ms = sorted(matched.get(p['PO_Number'], []), key=lambda m: (m[0]['date'], m[0]['bill']))
        bill_total = round(sum(b['total'] for b, _ in ms), 2)
        po_total = float(p['Total_Amount_VAT'] or 0)
        diff = round(bill_total - po_total, 2) if ms else ''
        st = p['Current_Status']
        # PO ส่งหลายบิล → ลงระบบครั้งเดียวเมื่อครบ: เลขบิล "A (ยอดรวม VAT), B (ยอดรวม VAT)" · วันที่ = วันรับบิลสุดท้าย (CONTEXT §ยามาส่ง)
        # หัวหน้าสั่ง 16/11/2569 ให้วงเล็บยอดแต่ละบิล · PO ที่ลงก่อนหน้าเป็น "A, B" (ระบบแก้ย้อนไม่ได้) → legacy_str ยังนับว่าตรง
        bill_str = ', '.join(f"{b['bill']} ({b['total']:,.2f})" for b, _ in ms) if len(ms) > 1 else \
            ''.join(b['bill'] for b, _ in ms)
        legacy_str = ', '.join(b['bill'] for b, _ in ms)
        last_date = ms[-1][0]['date'] if ms else ''
        how_ok = all(h == 'เลข PO' for _, h in ms)
        how = ' / '.join(sorted({h for _, h in ms}))
        gpo = p.get('Receive_Mode') == GPO_MODE
        doc = doc_totals.get(po_key(p['PO_Number'])) if ms else None
        doc_ok = bool(ms) and not gpo and how_ok and len(ms) == 1   # ใช้ยอดเอกสารตัดสินได้
        sys_wrong = doc_ok and abs(diff) > 0.005 and doc is not None and abs(doc[0] - bill_total) < 0.005
        if not ms:
            late = st == WAIT_DELIVERY and p['PO_Issued_Date'] and \
                (today - datetime.date.fromisoformat(p['PO_Issued_Date'])).days > OVERDUE_DAYS
            res = ('รอยามาส่ง — เกินกำหนด' if late else 'รอยามาส่ง') if st == WAIT_DELIVERY else \
                  ('ยังไม่ออก PO' if not p['PO_Issued_Date'] else
                   'ระบบมีบิลแต่ชีทไม่พบ' if p['Bill_Number'] or st == WAIT_PARTIAL else '-')
        elif st == WAIT_EGP and not p['Bill_Number']:
            # จัดซื้อทำชุด PO ใหม่ (แก้ราคา/จำนวน) ระบบถอยสถานะกลับ — ชีทไม่ได้ผิด คลังรอจน PO ใหม่ถึง "รอยามาส่ง" แล้วค่อยลง
            # (หัวหน้า 17/11/2569 PO 033.05 · 142.05 — เดิมขึ้น "ระบบไม่ตรงชีท" ชวนเข้าใจผิดว่าชีทผิด)
            res = f'รอ PO ใหม่ — จัดซื้อถอยไป "{WAIT_EGP}" ยังลงยามาส่งไม่ได้' +                 (f' (ยอดบิลต่างจาก PO เดิม {diff:+,.2f})' if abs(diff) > 0.005 else '')
        elif sys_wrong:
            # ยอดในระบบพิมพ์ผิด แต่บิล = เอกสารจริง (user สั่ง 28/12/2569 · เคยค้างรอยามาส่ง 7 วันเพราะยอดในระบบผิด
            # ทั้งที่จัดซื้อเซ็นรับใบส่งบิลแล้ว) · ช่องยามาส่งไม่มียอดเงิน จึงลงได้ · ยอดยืนยันต้องมาจากเอกสาร ไม่ใช่จากบิลเอง
            note = f'ยอดในระบบผิด (ระบบ {po_total:,.2f} · {doc[1]} {doc[0]:,.2f}) แจ้งจัดซื้อแก้'
            if st == WAIT_DELIVERY:
                res = 'ต้องลงระบบ — ' + note
                todo.append((p, {'bill': bill_str, 'date': last_date, 'total': bill_total}))
            elif p['Bill_Number'] not in (bill_str, legacy_str) or p['Delivery_Date'] != last_date:
                res = 'ระบบไม่ตรงชีท (บิล/วันที่) — ' + note
            else:
                res = 'ตรงกัน — ' + note
        elif diff > 0.005:
            res = f'ยอดบิลเกินยอด PO ({diff:+,.2f})' + (
                '' if not doc_ok else f' — {doc[1]} {doc[0]:,.2f} ก็ไม่ตรงบิล' if doc else
                ' — กรอก ยอดใบPO ใน _เทียบมูลค่า_PO_ใบเสนอราคา.csv จากรูปใบ PO แล้วรันซ้ำ')
        elif gpo and st in (WAIT_DELIVERY, WAIT_PARTIAL):
            plan, left, err = gpo_plan(p, ms, items, receipts, bill_total, po_total)
            if not how_ok:
                res = 'ต้องแก้ PO ในชีทก่อนลงระบบ'
            elif err:
                res = f'GPO ลงทีละรายการไม่ได้: {err} — ลงในหน้าเว็บเอง'
            elif plan:
                res = f'ต้องลงระบบ (GPO รับทีละรายการ {len(plan)} บิล)'
                todo.append((p, {'bill': ' + '.join(b['bill'] for b, _ in plan), 'date': plan[-1][0]['date'],
                                 'total': round(sum(b['total'] for b, _ in plan), 2), 'gpo': plan}))
            else:
                its = {i['Item_ID']: i for i in items if i['PO_Number'] == p['PO_Number']}
                rest = ', '.join(f"{its[k]['Item_Name']} {_num(v)} {its[k]['Unit']}" for k, v in left.items() if v > 1e-9)
                res = f'ส่งบางส่วน (GPO) ได้ {bill_total:,.2f} จาก {po_total:,.2f} บาท ({len(ms)} บิล) — ลงระบบแล้ว ค้าง {rest or "-"}'
        elif gpo:
            sys_bills = {str(x['Bill_Number']).strip() for x in receipts if x['PO_Number'] == p['PO_Number']}
            res = ('ตรงกัน' + (' — แก้ PO ในชีท' if not how_ok else '')) if sys_bills == {b['bill'] for b, _ in ms} \
                else 'ระบบไม่ตรงชีท (บิลที่รับรายการ GPO)'
        elif st == WAIT_DELIVERY:
            short_left = diff < -0.005
            if short_left and po_key(p['PO_Number']) not in short_ok:
                res = f'ส่งบางส่วน ได้ {bill_total:,.2f} จาก {po_total:,.2f} บาท ({len(ms)} บิล) — รอบิลที่เหลือ'
            elif not how_ok:
                res = 'ต้องแก้ PO ในชีทก่อนลงระบบ'
            else:
                res = 'ต้องลงระบบ' + (' (ส่งไม่ครบ — จัดซื้อยืนยันไม่มีส่วนที่เหลือ)' if short_left else '')
                todo.append((p, {'bill': bill_str, 'date': last_date, 'total': bill_total}))
        elif p['Bill_Number'] not in (bill_str, legacy_str) or p['Delivery_Date'] != last_date:
            res = 'ระบบไม่ตรงชีท (บิล/วันที่)'
        else:
            res = 'ตรงกัน' + (f' — ส่งไม่ครบ ได้ {bill_total:,.2f} จาก {po_total:,.2f}' if diff < -0.005 else '') \
                + (' — แก้ PO ในชีท' if not how_ok else '')
        sheet_bills = ' + '.join(b['bill'] for b, _ in ms)
        out.append({
            'เลขที่PO': p['PO_Number'], 'สถานะในระบบ': st, 'ชื่อยา(ระบบ)': p['Medicine_Name'],
            'บริษัท(ระบบ)': p['Company_Name'], 'ยอดPO': p['Total_Amount_VAT'],
            'วันที่สั่งทำPO': short(p['PO_Request_Date']), 'วันที่ออกPO': short(p['PO_Issued_Date']),
            'บิล(ระบบ)': p['Bill_Number'], 'วันส่งมอบ(ระบบ)': short(p['Delivery_Date']),
            'บิล(ชีท)': sheet_bills, 'วันที่รับ(ชีท)': ' + '.join(short(b['date']) for b, _ in ms),
            'บริษัท(ชีท)': ' + '.join(b['company'] for b, _ in ms),
            'ยอดบิล(ชีท)': round(bill_total, 2) if ms else '', 'ส่วนต่าง': diff, 'จับคู่ด้วย': how,
            'แถวชีทรับยา': ','.join(str(n) for b, _ in ms for n in b['rows']), 'ผล': res})
    for b, why in loose:
        out.append({'เลขที่PO': ','.join(sorted(b['pos'])), 'สถานะในระบบ': '', 'บิล(ชีท)': b['bill'],
                    'วันที่รับ(ชีท)': short(b['date']), 'บริษัท(ชีท)': b['company'],
                    'ยอดบิล(ชีท)': round(b['total'], 2), 'แถวชีทรับยา': ','.join(map(str, b['rows'])),
                    'ผล': f'บิลไม่มีคู่ในระบบ: {why}'})
    return out, todo


def is_problem(res):
    """ผลที่คลังต้องลงมือ (ใช้ร่วมกับ check-complete.py)"""
    return not res.startswith(('ตรงกัน', 'ยังไม่ออก PO', 'รอยามาส่ง', 'ส่งบางส่วน', 'รอ PO ใหม่')) and 'ก่อนเริ่มใช้ระบบ' not in res \
        or 'แก้ PO' in res or 'ยอดในระบบผิด' in res


def is_narcotic_po(row):
    """PO ยาเสพติด = ผู้ขาย อย. (ระบบเขียน อย / อย.) — ใบแจ้งหนี้ส่งถึงเจ้าหน้าที่ยาเสพติด คลังต้องทวงบิล"""
    company = str(row.get('บริษัท(ระบบ)') or '').replace('.', '').strip()
    return company == 'อย' or 'คณะกรรมการอาหาร' in company or 'เงินทุนหมุนเวียน' in company


def main():
    commit = '--commit' in sys.argv
    short_ok = [x for x in (arg('--short-ok') or '').split(',') if x.strip()]
    boot = call('api_bootstrap')
    pos = boot['rows']
    if any(po_key(x) not in {po_key(p['PO_Number']) for p in pos} for x in short_ok):
        sys.exit(f'STOP: --short-ok มีเลข PO ที่ไม่อยู่ในระบบ {short_ok}')
    since = po_since(pos)
    bills = read_bills(arg('--file', RECV_XLSM), since)
    out, todo = match(pos, bills, short_ok, boot.get('items', []), boot.get('receipts', []))

    cols = list(out[0].keys())
    with open(OUT_CSV, 'w', encoding='utf-8-sig', newline='') as f:
        w = csv.DictWriter(f, fieldnames=cols, lineterminator='\r\n')
        w.writeheader()
        for r in out:
            w.writerow({c: r.get(c, '') for c in cols})

    count = defaultdict(int)
    for r in out:
        count[r['ผล'].split(' (')[0].split(':')[0]] += 1
    print(f'PO ในระบบ {len(pos)} ใบ · บิลการซื้อในชีทตั้งแต่ {short(since.isoformat())} {len(bills)} ใบ')
    for k, v in sorted(count.items(), key=lambda x: -x[1]):
        print(f'  {k}: {v}')
    for r in out:
        if is_problem(r['ผล']):
            print(f"  ! {r['เลขที่PO']} | {r.get('บิล(ชีท)', '')} | {r['ผล']}")
    print('เซฟ', OUT_CSV)

    if '--no-docs' not in sys.argv:   # ดึงใบ PO/ใบเสนอราคาของ PO ใหม่มาเก็บเทียบ (user สั่ง 01/12/2569) — ล้มไม่กระทบการจับคู่
        try:
            import po_docs
            print(f'ใบ PO/ใบเสนอราคา: โหลดใหม่ {po_docs.sync(pos)} ไฟล์')
        except Exception as e:
            print(f'  ! ดึงใบ PO/ใบเสนอราคาไม่สำเร็จ: {str(e)[:150]} — รัน python -B scripts/po_docs.py ทีหลัง')

    if not todo:
        print('ไม่มี PO ที่ต้องลงระบบ')
        return
    print(f'ต้องลง "ยามาส่ง" {len(todo)} PO:' + ('' if commit else ' (dry-run — ใส่ --commit เพื่อบันทึก)'))
    for p, b in todo:
        print(f"  {p['PO_Number']} | {short(b['date'])} | {b['bill']} | {b['total']:,.2f}")
        if 'gpo' in b:
            receive_gpo(p, b['gpo'], commit)
            continue
        if commit:
            rows = {r['PO_Number']: r for r in call('api_receiveGoods',
                                                    {'po': p['PO_Number'], 'deliveryDate': b['date'], 'bill': b['bill']})['rows']}
            r = rows[p['PO_Number']]
            ok = r['Delivery_Date'] == b['date'] and r['Bill_Number'] == b['bill']
            print(f"    {'บันทึกแล้ว' if ok else 'ไม่ตรง!'} → {r['Current_Status']} | {r['Delivery_Date']} | {r['Bill_Number']}")
    if commit:
        print('รันอีกครั้ง (ไม่ใส่ --commit) เพื่ออัปเดตไฟล์ CSV ให้เป็นสถานะล่าสุด')


def receive_gpo(p, plan, commit):
    """ลง "บันทึกรับรายการ (GPO)" ทีละบิล — ฟังก์ชันเดียวกับปุ่มในหน้าเว็บ (api_receiveItems) แล้วอ่านประวัติรับกลับมาเทียบ"""
    for b, lines in plan:
        print(f"    บิล {b['bill']} วันที่ {short(b['date'])} ({b['total']:,.2f}):")
        for l in lines:
            print(f"      {l['name']} รับ {_num(l['qty'])} {l['unit']}  ← ชีท {' + '.join(l['sheet'])}")
        if not commit:
            continue
        call('api_receiveItems', {'po': p['PO_Number'], 'date': b['date'], 'bill': b['bill'], 'name': RECEIVER,
                                  'lines': [{'itemId': l['itemId'], 'qty': _num(l['qty'])} for l in lines]})
        boot = call('api_bootstrap')
        got = defaultdict(float)
        for x in boot['receipts']:
            if x['PO_Number'] == p['PO_Number'] and str(x['Bill_Number']).strip() == b['bill']:
                got[x['Item_ID']] += float(x['Qty_Received'] or 0)
        ok = all(abs(got[l['itemId']] - l['qty']) < 1e-9 for l in lines) and len(got) == len(lines)
        st = next(r['Current_Status'] for r in boot['rows'] if r['PO_Number'] == p['PO_Number'])
        print(f"    {'บันทึกแล้ว' if ok else 'ไม่ตรง!'} → {st}")


def sync_po_snapshot():
    """ท้ายรอบ: อัปเดตตาราง purchase_order ให้หน้า "จัดตาม PO" ในแอปสด (import-po.mjs --commit · สำรองก่อนเขียนเอง) — ล้มไม่กระทบการจับคู่"""
    if '--no-po-import' in sys.argv:
        return
    import subprocess
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    try:
        p = subprocess.run(['node', 'scripts/import-po.mjs', '--commit'], cwd=root, capture_output=True,
                           text=True, encoding='utf-8', errors='replace', timeout=300)
        lines = [l for l in (p.stdout or '').splitlines() if l.strip()]
        print('อัปเดต PO ในแอป (จัดตาม PO): ' + ('สำเร็จ' if p.returncode == 0 else f'ไม่สำเร็จ (exit {p.returncode})'))
        for l in lines[-4:]:
            print('  ' + l.strip())
        if p.returncode != 0:
            print('  ! รัน npm run import:po -- --commit ทีหลัง')
    except Exception as e:
        print(f'  ! อัปเดต PO ในแอปไม่สำเร็จ: {str(e)[:150]} — รัน npm run import:po -- --commit ทีหลัง')


if __name__ == '__main__':
    main()
    sync_po_snapshot()
