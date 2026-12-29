"""ลงบิลยาเข้า ชีท รับยา (ไฟล์รับยา) + Master/รับเข้า (ยอดคลัง) ครบวงจร — RSI สคริปต์กลางลงบิล (เฟส 1 · 2 = 14/12/2569)
เดิมทุกรอบ copy bill<วันที่>.ps1 300 บรรทัดมาแก้มือ ~25–30 tool call · ตอนนี้: input.json → plan → apply
ขั้น 1 plan  : python -B scripts/bill-entry.py plan <input.json> [--workdir <dir>]
               Excel ไม่เปิด → สำเนา 2 ไฟล์ไป <workdir>\\orig + work → หาแถวต้นแบบ Master (แถวสุดท้ายของรหัส)
               + วันที่แจ้งสั่ง (รายงานการซื้อยา) + ชื่อรูปปลายทาง/แถวดัชนีบิล + ด่านหยุด/เตือน → plan.json + พรีวิว · ไม่แตะไฟล์จริง
ขั้น 2 apply : python -B scripts/bill-entry.py apply <workdir> [--po-commit] [--skip-handover]
               bill-write.ps1 (รับยา ต่อท้าย → Master แทรกแถว → รับเข้า) → xlsm_verify.py --allow (โหมดแถวแทรก) ทั้ง 2 ไฟล์
               → วางกลับ + cmp → import:receive / import:master (dry-run → --commit · เน็ตหลุดลองซ้ำเอง)
               → ดัชนีบิล + copy รูป (cmp) + เอาออกจากโฟลเดอร์พัก
               → ใบส่งบิล สบ. (bill_handover --bills <บิลซื้อรอบนี้ ไม่รวมยาเสพติด>) + _สถานะพิมพ์.csv + print-queue.py
               → po_match.py dry-run แล้ว**หยุด** (ระบบจัดซื้อย้อนไม่ได้) — ตรวจแล้วสั่ง apply ซ้ำด้วย --po-commit
               ด่านไหนไม่ผ่าน = หยุดทันที · สั่ง apply ซ้ำได้ ข้ามขั้นที่เสร็จแล้ว (<workdir>\\state.json)
               --skip-handover = ออกใบส่งบิลเองแล้ว (เช่น มีบิลซื้อค้างส่งอื่นปนจน --bills ไม่ตรงชุด)
input.json: {"date": "14/12/2569",                    ← วันรับของ (ลายมือบนบิล) = รับยา O / Master O
  "bills": [{"bill": "IV691201845", "company": "บริษัท ชุมชนเภสัชกรรม จำกัด (มหาชน)", "po": "226.05/2570",
             "total": 17590.00, "type": "ซื้อ",        ← ซื้อ (ค่าเริ่มต้น) | แลกเปลี่ยน (bill = เลข VX-…, po "-")
                                                       | คืน (รพ.อื่นคืนยาที่ยืม · bill = เลขใบคืน · po "-" · ราคาทุนเดิม
                                                         · company = บริษัทเดิมของยา · ทะเบียน รพ.ยืมยา P/Q/R ลงแยก
                                                         · photos ต้องมี "loan_no": 62, "hospital": "รพ.ลาดหลุมแก้ว")
             "note": "เทียบ PO/ใบเสนอราคาแล้ว ตรง",   ← ต่อท้ายหมายเหตุดัชนีทุกแถวของบิล (หรือ "ยังไม่ได้เทียบ PO: <เหตุ>")
             "lines": [{"code": "1500003", "lot": "26P125", "exp": "10/11/2029", "qty": 100, "price": 40, "total": 4000,
                        "unit": "25เม็ด", "req": "26/11/2569",   ← unit บังคับ · req ใส่เมื่อจำเป็น
                        "label": "Acyclovir400", "note": "Covir 400 mg 100 box @40 · TPU 297508 GPU 230916"}],
             "photos": [{"file": "S__1.jpg", "doc": "บิล"}, {"file": "S__2.jpg", "doc": "PO"},
                        {"file": "S__3.jpg", "doc": "COA", "lot": "26P125", "note": "COA lot 26P125 ตรงบิล"}]}]}
  ช่องยืนยันเอง (23/12/2569 — ไม่ใส่ = หยุดตามเดิม): บิล "partial": "<เหตุผล>" = ลงบางรายการ (ยอดรายการ < ยอดบิล
    → apply --skip-handover · ห้าม --po-commit จนครบบิล) · รายการ "confirm_supplier": "<user ยืนยัน …>" = บริษัทใหม่ของรหัส
    (/bill-entry ข้อ 2b ถาม user แล้ว) · หน่วยเปลี่ยนใส่ "unit" ได้เมื่อรหัสนี้เคยมีหน่วยนั้นใน Master (ใช้แถวนั้นเป็นต้นแบบ) ไม่เคยมี = หยุด
  company = ชื่อเต็มตามชีท รับยา R ·exp = วว/ดด/ปปปป (ค.ศ. หรือ พ.ศ.) หรือ "-" (เวชภัณฑ์ไม่มีวันหมดอายุ) · unit = หน่วย/ขนาดบรรจุที่อ่านจากบิล บังคับทุกรายการ (ไม่ใส่ = หยุด · ไม่ตรง Master = หยุด)
  req = วันที่แจ้งสั่ง ไม่ใส่ = หาจากรายงานการซื้อยา (แจ้งล่าสุดที่ < วันรับ · ไม่มีค่อยใช้วันรับ) · "-" = ไม่มีวันแจ้ง
  photos: file = ชื่อไฟล์ในโฟลเดอร์พัก บิลยา\\ (คืน = ใบคืนยา\\) หรือ path เต็ม · doc = เอกสารในดัชนี (บิล/COA/PO/ใบเสนอราคา/ใบนำส่ง/ใบคืน/รูปยา…)
    รูปครอบทุกรายการของบิล เว้นแต่ใส่ "codes": [...] หรือ "lot" · 1 รูป × 1 รายการที่ครอบ = 1 แถวดัชนี
    ชื่อ <ปปปป-ดด-วว>_<บิล>_<ชื่อย่อบริษัท>[_<label>]_<ท้าย>.<นามสกุลเดิม> (คืน: <วันที่>_ทะเบียน<ลำดับ>_<รพ.>[_<label>]_<ท้าย>)
    label = "label" ของรูป ถ้าใส่ · ไม่งั้นรูปยาเดียว = label ของรายการ · 2–4 ยา = label รายการต่อด้วย - (NSS500-SWI1000)
      · 5 ยาขึ้นไป = <n>รายการ · ท้าย = "name" ถ้าใส่ ไม่งั้น PO → PO226.05 · COA+lot → COA-<lot> (/ → -) · อื่น = doc
    ชื่อย่อ = _ชื่อย่อบริษัท.csv (ไม่มี = ชื่อรูปเก่าในดัชนี + ⚠ เพิ่มลงตาราง · ใส่ "short" ในบิลได้) · ปลายทาง บิลยา_<ด.ค.ปป> / ใบยืม-คืนยา_<ด.ค.ปป>
    แลกเปลี่ยน + photos = หยุด (รูป VX เก็บ เปลี่ยนคืนบริษัท\\ ชื่อขึ้นต้นเลข VX — ทำมือ)
หยุด (ทำมือ): รหัสไม่มีใน Master (ยาใหม่) · บริษัทบนบิลไม่เคยส่งรหัสนี้ในชีท รับยา (เปลี่ยนบริษัท)
  · บริษัท ≠ Master Q แถวต้นแบบ และหน่วยครั้งก่อนของบริษัทนั้น ≠ หน่วยแถวต้นแบบ
  (เทียบชื่อบริษัทแบบล้างช่องว่าง/\\xa0 + CO_SAME สะกดต่าง · เคยส่ง+หน่วยเท่ากัน = ลงต่อ + ⚠ สลับบริษัท
   + รับยา S = บริษัทเดิม → X "เปลี่ยนบริษัท" แอปขึ้นธง)
  · บิล+lot ซ้ำ · ผลรวมรายการ ≠ ยอดบิล · PO ผิดรูปแบบ · ชนิดอื่นนอกจาก ซื้อ/แลกเปลี่ยน · หาวันที่แจ้งสั่งไม่ได้
เตือน: PO ไม่อยู่ใน _POจัดซื้อ_จับคู่บิล.csv · exp < 1 ปี · ราคาต่างครั้งก่อน > 10% · จำนวน×ราคา ≠ ยอดรายการ
  · VX บริษัทเดียวกันส่งคืนแล้วยังไม่รับกลับ
ทดสอบ (ไม่แตะไฟล์จริง/DB): plan ... --src-recv <xlsm> --src-stock <xlsm> = แผนโหมดทดสอบ
  apply โหมดทดสอบ: เขียน+ตรวจบนสำเนา · ดัชนี = สำเนาใน workdir · รูป copy ไป <workdir>\\test_dest (ไม่ลบจากโฟลเดอร์พัก)
  · ไม่วางกลับ ไม่นำเข้า ไม่ออกใบส่งบิล ไม่ po_match
"""
import csv, datetime, importlib.util, io, json, os, re, shutil, sys, tempfile, warnings, zipfile

import openpyxl

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from bill_handover import arg, money, short  # noqa: E402

_spec = importlib.util.spec_from_file_location('inspection_entry', os.path.join(HERE, 'inspection-entry.py'))
ie = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(ie)
Stop, stop, k, excel_free, same_file, run, parse_th = ie.Stop, ie.stop, ie.k, ie.excel_free, ie.same_file, ie.run, ie.parse_th

sys.stdout.reconfigure(encoding='utf-8')
warnings.filterwarnings('ignore')

REPO = os.path.dirname(HERE)
RECV, STOCK = ie.RECV, ie.STOCK
# บริษัทเดียวกันที่ Master Q สะกดต่างจากชีท รับยา R (นับ 22/12/2569 — Master 12 แถว · ชื่อตามบิล/รับยา R เป็นหลัก)
CO_SAME = {'บริษัท เบอร์ลี่ ยุคเกอร์ จำกัด(มหาชน)': 'บริษัท เบอรี่ ยุคเกอร์ จำกัด(มหาชน)'}


def co_key(s):
    s = re.sub(r'\s+', ' ', str(s or '')).strip()   # \s ครอบ \xa0 (อังกฤษตรางู ใน Master)
    return CO_SAME.get(s, s)
REPORT = r'C:\Users\PRH0000484\OneDrive\รายงานการซื้อยา_69.xlsx'
PO_CSV = r'C:\Users\PRH0000484\Desktop\ยอดคงคลัง\ส่งบิลให้พี่โก้\_POจัดซื้อ_จับคู่บิล.csv'
VX_CSV = r'C:\Users\PRH0000484\Desktop\ยอดคงคลัง\เปลี่ยนคืนบริษัท\_ทะเบียนเลขรอบVX.csv'
PY = ie.PY
INBOX_ROOT = os.path.dirname(ie.INBOX)
INBOX = {'ซื้อ': os.path.join(INBOX_ROOT, 'บิลยา'), 'คืน': os.path.join(INBOX_ROOT, 'ใบคืนยา')}
INDEX_TYPE = {'ซื้อ': 'ซื้อ', 'คืน': 'การคืน'}   # ประเภทในดัชนีตามแถวเดิม (ซื้อ 900+ แถว · การคืน 11 แถว)
PRINT_LOG = r'C:\Users\PRH0000484\Desktop\รวมเบิกยา\PDF\_สถานะพิมพ์.csv'
NARCOTIC = 'กองควบคุมวัตถุเสพติด'   # บิลยาเสพติด เจ้าหน้าที่ส่งจัดซื้อเอง ไม่ออกใบส่งบิล (bill_handover ข้ามเองด้วย)
TYPES = {   # ค่าที่เขียนตามชนิด (bill1214.ps1 · /bill-entry)
    'ซื้อ': {'etype': 'การซื้อ', 'pstat': 'รอตรวจรับ', 'mB': 'ยังไม่ได้ส่ง', 'mC': 'รอตรวจรับ', 'mtype': 'ซื้อยา'},
    'แลกเปลี่ยน': {'etype': 'แลกเปลี่ยนยา', 'pstat': 'ตรวจรับแล้ว', 'mB': 'ไม่มีการดำเนินการ', 'mC': 'แลกเปลี่ยนยา', 'mtype': 'แลกเปลี่ยนยา'},
    # รพ.อื่นคืนยาที่เรายืมให้ (memory loan-slip-print · แถวต้นแบบ Hydrocortisone 24/11 · Mixtard 10/11) — ราคาทุนเดิม
    # Master Y = 0 (สูตร Y ยกเว้นคืนยา) · ทะเบียน รพ.ยืมยา P/Q/R ยังลงแยก (ไม่อยู่ในสคริปต์นี้)
    'คืน': {'etype': 'การคืน', 'pstat': 'รับจากการคืน', 'mB': 'ไม่มีการดำเนินการ', 'mC': 'คืนยา', 'mtype': 'คืนยา'},
}
Y_ZERO = {'คืน'}   # ชนิดที่ Master Y (มูลค่ารับซื้อ) = 0 ตามสูตร
PO_OK = re.compile(r'^[1-9]\d{0,2}\.\d{2}/2570$|^[89]\d{2}\.\d{2}/2569$')   # 0 นำ / ปีผิด = หยุด (ยกเว้น PO 8xx–9xx /2569)


def parse_day(s):
    """วว/ดด/ปปปป ค.ศ. หรือ พ.ศ. · ISO ก็รับ"""
    s = str(s).strip()
    if re.match(r'^\d{4}-\d{2}-\d{2}$', s):
        return datetime.date.fromisoformat(s)
    return parse_th(s)


def exp_short(e):
    return '-' if e == '-' else short(datetime.date.fromisoformat(e))


def exp_cell(e):
    return ['text', '-'] if e == '-' else ['date', e]


def table_last_row(path, name):
    """แถวสุดท้ายของตาราง Excel (ListObject) จาก xl/tables/*.xml — openpyxl read_only อ่าน table ไม่ได้"""
    z = zipfile.ZipFile(path)
    for n in z.namelist():
        if n.startswith('xl/tables/') and n.endswith('.xml'):
            x = z.read(n).decode('utf-8', 'ignore')
            m = re.search(r'<table[^>]*\bname="([^"]+)"[^>]*\bref="[A-Z]+\d+:[A-Z]+(\d+)"', x)
            if m and m.group(1) == name:
                return int(m.group(2))
    stop(f'ไม่พบตาราง {name} ใน {os.path.basename(path)}')


def read_recv_rows(path):
    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    rows = {i: r for i, r in enumerate(wb['รับยา'].iter_rows(min_row=2, max_col=19, values_only=True), 2)}
    wb.close()
    last = max((i for i, r in rows.items() if r[3] not in (None, '')), default=0)
    return {i: r for i, r in rows.items() if i <= last}, last


def read_stock(path):
    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    names = wb.sheetnames
    master = {i: r for i, r in enumerate(wb['Master'].iter_rows(min_row=2, max_col=18, values_only=True), 2)}
    inrows = {i: r for i, r in enumerate(wb['รับเข้า'].iter_rows(min_row=2, max_col=8, values_only=True), 2)}
    wb.close()
    return names, master, inrows


def req_dates(path):
    """{รหัส: [(วันที่แจ้งสั่ง, ที่มา, วันที่ยามาส่งปิดรอบ|None)]} จากรายงานการซื้อยา
    — รายงานซื้อยา (B วันที่แจ้ง · E รหัส · ยังเปิดอยู่) + ประวัติแจ้งซื้อ (C วันที่แจ้ง · D วันที่ยามาส่ง · F รหัส)"""
    out = {}
    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    for sn, dc, cc, sc in (('รายงานซื้อยา', 1, 4, None), ('ประวัติแจ้งซื้อ', 2, 5, 3)):
        for i, r in enumerate(wb[sn].iter_rows(max_col=12, values_only=True), 1):
            if len(r) > cc and isinstance(r[dc], datetime.datetime) and r[cc] not in (None, ''):
                closed = r[sc].date() if sc is not None and isinstance(r[sc], datetime.datetime) else None
                out.setdefault(k(r[cc]), []).append((r[dc].date(), f'{sn}!{i}', closed))
    wb.close()
    return out


def read_csv(path):
    if not os.path.exists(path):
        return []
    with open(path, encoding='utf-8-sig', newline='') as f:
        return list(csv.DictReader(f))


def po_key(s):
    m = re.search(r'(\d+)\.(\d+)/(\d{4})', str(s))
    return (int(m.group(1)), m.group(2), m.group(3)) if m else None


# ───────────────────────────── plan ─────────────────────────────
def build(inp, recv_day, recv, recv_last, names, master, master_last, inrows, reqs, po_rows, vx_rows):
    """คิดแผนจากข้อมูลที่อ่านแล้ว ไม่แตะไฟล์ — plan() และ bill-backtest (เฟส 3) ใช้ตัวเดียวกัน
    คืน {'lines': [...], 'warn': [...], 'snapshot': ชื่อชีท, 'grand_total': ยอดรวม}"""
    i_m = names.index('Master')
    snap = names[i_m + 1] if i_m + 1 < len(names) else ''
    if not snap.startswith('Master_'):
        stop(f'ชีทถัดจาก Master ไม่ใช่ snapshot เดือนก่อน: {snap!r}')
    if k(inrows.get(recv_last, (None,) * 8)[1]) != k(recv[recv_last][1]) or k(inrows[recv_last][7]) != k(recv[recv_last][7]):
        stop(f'รับเข้า แถว {recv_last} ไม่ตรง รับยา แถวสุดท้าย (รหัส/บิล) — ไฟล์ 2 ไฟล์ไม่ sync ทำมือ')
    if any(inrows.get(i, (None,) * 8)[3] not in (None, '') for i in range(recv_last + 1, recv_last + 50)):
        stop(f'รับเข้า มีข้อมูลใต้แถว {recv_last} — ไฟล์ 2 ไฟล์ไม่ sync ทำมือ')

    by_code = {}
    for i in range(2, master_last + 1):
        r = master.get(i)
        if r and r[5] not in (None, ''):
            by_code.setdefault(k(r[5]), []).append(i)
    # lot "-" (เวชภัณฑ์ไม่มี lot) ต้องดูรหัสด้วย — บิลเดียวมีได้หลายรายการ (PSH0008369 ขวด + ถุงซิบ 28/12/2569)
    recv_key = lambda bill, lot, code: (bill, lot, code if lot == '-' else '')
    recv_keys = {recv_key(k(r[7]), k(r[5]), k(r[1])) for r in recv.values()}
    supplied = {(k(r[1]), k(r[17])) for r in recv.values()}
    master_keys = {(k(r[5]), k(r[10]), k(r[17])) for i, r in master.items() if i <= master_last and r}
    po_set = {po_key(r.get('เลขที่PO', '')) for r in po_rows}

    lines, warn, seen = [], [], set()
    rr = recv_last + 1
    for b in inp['bills']:
        bill, co, po = str(b['bill']).strip(), str(b['company']).strip(), str(b.get('po') or '-').strip()
        typ = str(b.get('type') or 'ซื้อ').strip()
        if typ not in TYPES:
            stop(f'บิล {bill}: ชนิด {typ!r} สคริปต์ยังไม่รองรับ (ซื้อ/แลกเปลี่ยน/คืน เท่านั้น) — สนับสนุน/บริจาค/ยืม ทำมือ')
        if typ == 'คืน':
            if po != '-' or 'คืน' not in bill:
                stop(f'บิล {bill}: คืน ต้องใช้เลขที่บิล = เลขใบคืน (เช่น "ใบคืนยา รพ.… ว/ด/ปป" · "คืนตาม LN-70/xxx") และ po "-"')
        elif typ == 'ซื้อ':
            if not PO_OK.match(po):
                stop(f'บิล {bill}: PO {po!r} ผิดรูปแบบ (ต้อง เช่น 226.05/2570 ไม่มี 0 นำ · /2569 ได้เฉพาะ PO 8xx–9xx)')
            if po_key(po) not in po_set:
                warn.append(f'บิล {bill}: PO {po} ไม่อยู่ใน _POจัดซื้อ_จับคู่บิล.csv — รัน po_match.py ก่อน หรือ PO ใหม่จริง')
        else:
            if not re.match(r'^VX-\d{4}-\d{3}$', bill) or po != '-':
                stop(f'บิล {bill}: แลกเปลี่ยน ต้องใช้เลขที่บิล = เลข VX-ปปดด-nnn และ po "-"')
            vx = [r for r in vx_rows if r.get('เลขที่รอบ', '').strip() == bill]
            if len(vx) != 1 or vx[0].get('บริษัท', '').strip() != co:
                stop(f'บิล {bill}: ไม่พบในทะเบียน VX หรือบริษัทไม่ตรง ({[r.get("บริษัท") for r in vx]})')
        pend = [r['เลขที่รอบ'] for r in vx_rows if r.get('บริษัท', '').strip() == co and r.get('วันที่ส่งคืน', '').strip()
                and not r.get('วันที่รับกลับ', '').strip() and r.get('เลขที่รอบ', '').strip() != bill]
        if pend:
            warn.append(f'บิล {bill}: {co} มี VX ส่งคืนแล้วยังไม่รับกลับ {pend} — ของในบิลนี้เป็นของเปลี่ยนหรือเปล่า')
        tot = round(sum(float(x['total']) for x in b['lines']), 2)
        if b.get('partial') and tot < float(b['total']) - 0.005:
            # ลงบางรายการของบิล (รายการที่เหลือรอรหัส/รอ user) — ต้องใส่เหตุผล · ใบส่งบิล/po_match รอครบบิลก่อน
            warn.append(f'บิล {bill}: ลงบางส่วน {money(tot)} จากยอดบิล {money(float(b["total"]))} ({b["partial"]})'
                        f' — apply ด้วย --skip-handover · ห้าม --po-commit จนลงครบบิล')
        elif abs(tot - float(b['total'])) > 0.005:
            stop(f'บิล {bill}: ผลรวมรายการ {money(tot)} ≠ ยอดบิล {money(float(b["total"]))}')
        for x in b['lines']:
            code, lot = str(x['code']).strip(), str(x['lot']).strip()
            if not lot or len(lot) > 255 or len(bill) > 255:
                stop(f'{code}: lot ว่าง หรือ lot/บิล ยาวเกิน 255 ตัว (สูตร COUNTIFS พัง)')
            if code not in by_code:
                stop(f'{code}: ไม่มีใน Master — ยาใหม่ ทำมือ (Master + list + วิเคราะห์สั่งซื้อ)')
            tpl = by_code[code][-1]
            t = master[tpl]
            name, unit, form, tco = k(t[7]), k(t[8]), k(t[6]), k(t[16])
            prev = co
            last_buy = [r for r in recv.values() if k(r[1]) == code and k(r[4]) == 'การซื้อ' and r[17] not in (None, '')]
            if co_key(co) == co_key(tco) and last_buy and co_key(last_buy[-1][17]) != co_key(co):
                # แถว Master ท้ายรหัสเป็นบริษัทบนบิล แต่รับครั้งก่อนเป็นอีกบริษัท (Metoclopramide GPO→LBS 02/11) = สลับบริษัท
                prev = co_key(last_buy[-1][17])
                warn.append(f'{code} {name}: รับครั้งก่อนจาก {prev} → บิลนี้ {co} · รับยา S = {prev} (แอปขึ้นธงเปลี่ยนบริษัท)'
                            f' — บอก user · ตอนเบิก lot แรกใส่ V+Q "เปลี่ยนบริษัท → {co}"')
            if co_key(co) != co_key(tco):
                # รหัสที่หลายบริษัทส่งสลับกัน: บริษัทบนบิลเคยส่งรหัสนี้ หน่วยเท่าแถวต้นแบบ = ใช้ได้ (/bill-entry ข้อ 2b แหล่งข้อมูลที่ใช้ได้)
                same = [r for r in recv.values() if k(r[1]) == code and co_key(r[17]) == co_key(co)]
                if not same and x.get('confirm_supplier'):
                    # บริษัทใหม่ของรหัสนี้ — user ยืนยันหน่วย/packsize แล้ว (/bill-entry ข้อ 2b) · หน่วยต้องเท่าแถวต้นแบบ
                    want = str(x.get('unit') or unit).strip()
                    if want != unit:
                        # หน่วยเปลี่ยน แต่รหัสนี้เคยมีหน่วยนั้นใน Master → ใช้แถวนั้นเป็นต้นแบบ (ด่าน packsize AQ เทียบกับแถวหน่วยเดียวกัน)
                        alt = [r for r in by_code[code] if k(master[r][8]) == want]
                        if not alt:
                            stop(f'{code} {name}: หน่วย {want} ไม่เคยมีใน Master ของรหัสนี้ (แถวต้นแบบ {unit}) — ทำมือ')
                        tpl = alt[-1]
                        t = master[tpl]
                        unit, form, tco = want, k(t[6]), k(t[16])
                    same = [None]
                    warn.append(f'{code} {name}: บริษัทใหม่ {co} (เดิม {tco}) · user ยืนยันหน่วย {unit}: {x["confirm_supplier"]}'
                                f' · ขนาดลังของ {co} ยังไม่มี')
                    supplied.add((code, co))
                if not same:
                    stop(f'{code} {name}: บริษัทบนบิล {co} ≠ Master!Q{tpl} {tco} — เปลี่ยนบริษัท ทำมือ (Table3/ขนาดลัง/ตอนเบิกแจ้ง V+Q)')
                if last_buy and co_key(last_buy[-1][17]) == co_key(co):
                    # รับครั้งก่อนก็บริษัทนี้ — แถว Master ท้ายรหัสเป็น lot ค้างของบริษัทเก่า (Simethicone พรอส 22/10)
                    #   หน่วยต่างได้: ใช้หน่วยรับครั้งก่อนของบริษัทนี้ · ธงเปลี่ยนบริษัทยังติดตามกติกา 22/12 (รอ user ตัดสินว่าควรติดไหม)
                    if k(last_buy[-1][10]) != unit:
                        warn.append(f'{code} {name}: แถว Master ท้ายรหัส Q{tpl} {tco} หน่วย {unit} แต่รับครั้งก่อน {co} หน่วย'
                                    f' {k(last_buy[-1][10])} → ใช้ {k(last_buy[-1][10])} — ตรวจหน่วยบนบิล')
                        unit = k(last_buy[-1][10])
                elif same[-1] is not None and k(same[-1][10]) != unit:
                    stop(f'{code} {name}: บริษัทบนบิล {co} ≠ Master!Q{tpl} {tco} และหน่วยครั้งก่อนของ {co} {k(same[-1][10])} ≠ {unit}'
                         f' — เปลี่ยนบริษัท ทำมือ (Table3/ขนาดลัง/ตอนเบิกแจ้ง V+Q)')
                # แจ้งในระบบว่าเปลี่ยนบริษัท (user สั่ง 22/12/2569): S = บริษัทเดิม → สูตร X ขึ้น "เปลี่ยนบริษัท" → แอปติดธง receive_logs.supplier_changed
                prev = co_key(tco)
                warn.append(f'{code} {name}: สลับบริษัท Master!Q{tpl} {tco} → {co} (เคยส่งรหัสนี้ หน่วย {unit})'
                            f' · รับยา S = {prev} (แอปขึ้นธงเปลี่ยนบริษัท) — บอก user · ตอนเบิก lot แรกใส่ V+Q'
                            f' "เปลี่ยนบริษัท → {co}" · รายการรอตรวจรับต่อท้าย "เปลี่ยนบริษัท (เดิม {prev})" (memory supplier-change-notify)')
            if (code, co) not in supplied:
                stop(f'{code} {name}: ไม่เคยมีแถว {co} + รหัสนี้ในชีท รับยา — ตรวจบริษัทก่อน ทำมือ')
            if x.get('unit') and str(x['unit']).strip() != unit:
                stop(f'{code} {name}: หน่วยบนบิล {x["unit"]} ≠ Master {unit} — ขนาดบรรจุเปลี่ยน ทำมือ')
            if recv_key(bill, lot, code) in recv_keys or recv_key(bill, lot, code) in seen:
                stop(f'{code}: บิล {bill} lot {lot} มีในชีท รับยา แล้ว / ซ้ำใน input')
            if (code, lot, bill) in master_keys:
                stop(f'{code}: Master มี lot {lot} บิล {bill} แล้ว')
            seen.add(recv_key(bill, lot, code))
            exp = '-' if str(x['exp']).strip() == '-' else parse_day(x['exp'])   # "-" = เวชภัณฑ์ไม่มีวันหมดอายุ (ถุงซิป · ตลับ) ชีทเก็บเป็นข้อความ
            qty, price, total = float(x['qty']), float(x['price']), float(x['total'])
            if qty <= 0 or price < 0:
                stop(f'{code}: จำนวน/ราคา ผิด ({qty}, {price})')
            if abs(qty * price - total) > 0.05:
                warn.append(f'{code} {name}: จำนวน×ราคา {money(qty * price)} ≠ ยอดรายการ {money(total)} — ตรวจบิล')
            if exp != '-' and exp < recv_day + datetime.timedelta(days=365):
                warn.append(f'{code} {name}: exp {short(exp)} เหลือไม่ถึง 1 ปีจากวันรับ — ตามนโยบายรับยา')
            last_price = t[9]
            if isinstance(last_price, (int, float)) and last_price and abs(price - last_price) / last_price > 0.10:
                warn.append(f'{code} {name}: ราคา {price:g} ต่างครั้งก่อน {last_price:g} (Master!J{tpl}) เกิน 10% — ลง _ข้อสังเกตบิลและใบเบิก.csv')
            if typ in ('แลกเปลี่ยน', 'คืน'):
                req, req_src = '-', typ
            elif x.get('req'):
                req = '-' if str(x['req']).strip() == '-' else parse_day(x['req']).isoformat()
                req_src = 'ใส่เอง'
            else:
                cand = [d for d in reqs.get(code, []) if d[0] <= recv_day]
                if not cand:
                    stop(f'{code} {name}: ไม่พบวันที่แจ้งสั่งในรายงานการซื้อยา (≤ วันรับ) — ใส่ "req" ในรายการ ("-" = ไม่มี)')
                # รอบล่าสุดที่แจ้ง "ก่อน" วันรับ — รอบที่แจ้งวันเดียวกับของมาคือรอบใหม่ (backtest 22/12/2569: ไม่ตรง 23→5 แถว)
                d, req_src, closed = max([c for c in cand if c[0] < recv_day] or cand)
                req = d.isoformat()
                if closed and closed < recv_day:
                    # เดาแล้วผิด 4/4 แถว (backtest 22/12/2569 เฉลย "-" 3 · วันแจ้งด่วนนอกรายงาน 1) → ถาม ไม่เดา
                    stop(f'{code} {name}: ไม่พบวันที่แจ้งสั่งในรายงานการซื้อยา — รอบล่าสุด {short(d)} ({req_src}) ปิดไปแล้วด้วยของที่มา'
                         f' {short(closed)} · ใส่ "req" ในรายการ ("-" = ไม่มีรอบแจ้ง)')
                elif (recv_day - d).days > 90:
                    warn.append(f'{code} {name}: วันแจ้งสั่ง {short(d)} ({req_src}) เก่ากว่า 90 วัน — ตรวจแล้วใส่ "req"')
            lines.append({'idx': len(lines) + 1, 'code': code, 'lot': lot, 'exp': exp if exp == '-' else exp.isoformat(), 'qty': qty, 'price': price,
                          'total': total, 'y': 0 if typ in Y_ZERO else total, 'bill': bill, 'po': po, 'co': co, 'prev': prev, 'req': req, 'req_src': req_src,
                          'tpl': tpl, 'form': form, 'name': name, 'unit': unit, 'tplA': k(t[0]), 'tplD': k(t[3]), 'tplE': k(t[4]),
                          'rr': rr, 'label': str(x.get('label') or '').strip(), 'lnote': str(x.get('note') or '').strip(),
                          **TYPES[typ]})
            rr += 1
    # แถว Master หลังแทรก (bill-write.ps1 แทรกจากต้นแบบล่างสุดขึ้นบน กลุ่มต้นแบบเดียวกันเรียงตาม idx)
    for ln in lines:
        ln['mr'] = ln['tpl'] + 1 + sum(1 for o in lines if o['tpl'] < ln['tpl']) \
            + sum(1 for o in lines if o['tpl'] == ln['tpl'] and o['idx'] < ln['idx'])
    return {'lines': lines, 'warn': warn, 'snapshot': snap, 'grand_total': round(sum(x['total'] for x in lines), 2),
            'grand_y': round(sum(x['y'] for x in lines), 2)}


def allow_recv(lines, recv_iso):
    cells = {}
    for ln in lines:
        r = ln['rr']
        c = {'O': ['date', recv_iso], 'B': ['key', ln['code']], 'C': ['key', ln['form']], 'D': ['key', ln['name']], 'E': ['text', ln['etype']],
             'F': ['key', ln['lot']], 'G': exp_cell(ln['exp']), 'H': ['key', ln['bill']], 'I': ['key', ln['po']],
             'J': ['num', ln['qty']], 'K': ['key', ln['unit']], 'L': ['num', ln['price']], 'M': ['num', ln['total']],
             'P': ['text', ln['pstat']], 'Q': ['text', '-'], 'R': ['text', ln['co']], 'S': ['text', ln['prev']],
             'A': ['text', '-'] if ln['req'] == '-' else ['date', ln['req']]}
        cells.update({f'{col}{r}': v for col, v in c.items() if v[1] != ''})
    return cells


def plan_photos(inp, lines, recv_day, index_path, dest_root, shorts=None):
    """รูปบิล → ชื่อปลายทาง + แถวดัชนีบิล 13 ช่อง (1 รูป × 1 รายการที่รูปครอบ = 1 แถว — ตามดัชนีที่ลงมือ 11–14/12/2569)
    คืน (photos [{src, dst, bill, doc}], index_rows, warn)"""
    std = shorts if shorts is not None else ie.short_table()[0]
    hist = None
    tag = f'{recv_day.year + 543}-{recv_day.month:02d}-{recv_day.day:02d}'
    mon = f'{ie.MONTHS[recv_day.month]}{(recv_day.year + 543) % 100}'
    photos, rows, warn = [], [], []
    for b in inp['bills']:
        bill, typ = str(b['bill']).strip(), str(b.get('type') or 'ซื้อ').strip()
        bl = [x for x in lines if x['bill'] == bill]
        ph = b.get('photos') or []
        if not ph:
            warn.append(f'บิล {bill}: ไม่มี photos — ลงดัชนีบิล + ย้ายรูปเอง (รูปบิลคือหลักฐานเดียว)')
            continue
        if typ not in INBOX:
            stop(f'บิล {bill}: ชนิด {typ} ยังไม่รองรับ photos (รูป VX เก็บ เปลี่ยนคืนบริษัท\\ ชื่อขึ้นต้นเลข VX) — เอา photos ออกแล้วลงรูปเอง')
        co, bnote = bl[0]['co'], str(b.get('note') or '').strip()
        if typ == 'คืน':
            no, hosp = str(b.get('loan_no') or '').strip(), str(b.get('hospital') or '').strip()
            if not no.isdigit() or not hosp or ie.BAD_NAME.search(hosp):
                stop(f'บิล {bill}: คืน + photos ต้องใส่ "loan_no" (ลำดับทะเบียนยืม-คืน) และ "hospital" (เช่น รพ.ลาดหลุมแก้ว ห้ามมี _ / \\)')
            head, dest = f'{tag}_ทะเบียน{no}_{hosp}', os.path.join(dest_root, f'ใบยืม-คืนยา_{mon}')
            auto = f'{hosp}คืนยาที่ยืม (ทะเบียนลำดับ {no})'
        else:
            sh, s_std = str(b.get('short') or '').strip(), std.get(co, '')
            if sh and s_std and sh != s_std:
                stop(f'บิล {bill}: short "{sh}" ไม่ตรงตารางชื่อย่อ "{s_std}" ({co}) — เอา short ออก หรือแก้ {ie.SHORTS}')
            if not sh and not s_std:
                hist = hist if hist is not None else ie.short_history(index_path)
                sh = hist.get(co, '')
                if not sh:
                    stop(f'บิล {bill}: ไม่รู้ชื่อย่อบริษัท "{co}" — ใส่ "short" ในบิล แล้วเพิ่มแถว {ie.SHORTS}')
            if not s_std:
                warn.append(f'ชื่อย่อ "{sh}" ไม่อยู่ในตาราง — เพิ่ม {co} ลง _ชื่อย่อบริษัท.csv')
            sh = sh or s_std
            if ie.BAD_NAME.search(sh):
                stop(f'บิล {bill}: ชื่อย่อ {sh!r} มีอักขระต้องห้าม')
            fbill = re.sub(r'[/\\]', '-', bill).replace(' ', '')   # กติกาเดียวกับ inspection-entry
            head, dest = f'{tag}_{fbill}_{sh}', os.path.join(dest_root, f'บิลยา_{mon}')
            yy = (recv_day.year + 543) % 100
            auto = f'PO {bl[0]["po"]} · บิล {money(float(b["total"]))} · คลังรับ {recv_day.day:02d}/{recv_day.month:02d}/{yy} (ลายมือ)'
            if 'เทียบ' not in bnote:
                warn.append(f'บิล {bill}: note ไม่บอกผลเทียบ PO/ใบเสนอราคา ("เทียบ PO/ใบเสนอราคาแล้ว ตรง" หรือ "ยังไม่ได้เทียบ PO: <เหตุ>")')
        bill_note = ' · '.join(s for s in (auto, bnote) if s)
        has_coa = set()
        for p in ph:
            file, doc = str(p.get('file') or '').strip(), str(p.get('doc') or '').strip()
            src = file if os.path.isabs(file) else os.path.join(INBOX[typ], file)
            if not file or not doc:
                stop(f'บิล {bill}: photos ต้องมี file และ doc ทุกรูป ({p})')
            if not os.path.isfile(src):
                stop(f'ไม่พบรูป {src}')
            if src in {x['src'] for x in photos}:
                stop(f'{file}: อยู่ใน photos 2 ครั้ง')
            sel = bl
            if p.get('codes'):
                sel = [x for x in sel if x['code'] in {str(c).strip() for c in p['codes']}]
            if p.get('lot'):
                sel = [x for x in sel if x['lot'] == str(p['lot']).strip()]
            if not sel:
                stop(f'{file}: codes/lot ไม่ตรงรายการใดในบิล {bill}')
            codes = list(dict.fromkeys(x['code'] for x in sel))   # ตามลำดับรายการบนบิล
            # label: รูปยาเดียว = label ของรายการ · 2–4 ยา = ต่อด้วย - (NSS500-SWI1000) · 5 ขึ้นไป = <n>รายการ (แบบที่ลงมือ ต.ค.–พ.ย.)
            label = str(p.get('label') or '').strip()
            if not label and len(codes) >= 5:
                label = f'{len(codes)}รายการ'
            elif not label:
                lab = {c: next((x['label'] for x in sel if x['code'] == c and x['label']), '') for c in codes}
                miss = [c for c in codes if not lab[c]]
                if miss:
                    nm = next(x['name'] for x in sel if x['code'] == miss[0])
                    stop(f'{miss[0]} {nm}: ใส่ "label" ในรายการ (ยา+ความแรง ไม่เว้นวรรค เช่น Losartan50) — ใช้ตั้งชื่อรูป {file}'
                         + (f' (รูปนี้ครอบ {len(codes)} ยา ต่อ label ด้วย - · หรือใส่ "label" ในรูปแทน)' if len(codes) > 1 else ''))
                label = '-'.join(lab[c] for c in codes)
            name = str(p.get('name') or '').strip()
            if not name:
                pm = re.match(r'(\d+\.\d+)/', sel[0]['po'])
                lot_s = ie.BAD_NAME.sub('-', str(p.get('lot') or ''))
                # label มี lot อยู่แล้ว (Clopidogrel-D693012) → ท้ายแค่ COA (ลงมือ พ.ย. 9/9 รูป · backtest 22/12/2569)
                name = f'PO{pm.group(1)}' if doc == 'PO' and pm else f'COA-{lot_s}' if doc == 'COA' and lot_s and lot_s not in label else doc   # lot 0726/277 → COA-0726-277 (แบบที่ลงมือ 01/12)
            if ie.BAD_NAME.search(name) or ie.BAD_NAME.search(label):
                stop(f'{file}: label/name มีอักขระต้องห้าม (\\ / : * ? " < > | _) — label={label!r} name={name!r}')
            fn = '_'.join(s for s in (head, label, name) if s) + (os.path.splitext(file)[1].lower() or '.jpg')
            dst = os.path.join(dest, fn)
            if os.path.exists(dst) or dst in {x['dst'] for x in photos}:
                stop(f'{file}: ชื่อปลายทางซ้ำ {fn} — ใส่ "name" ให้รูปนี้ (เช่น COA-2)')
            photos.append({'src': src, 'dst': dst, 'bill': bill, 'doc': doc})
            if doc == 'COA':
                has_coa |= set(codes)
            for x in sel:
                q = int(x['qty']) if float(x['qty']).is_integer() else x['qty']
                note = ' · '.join(s for s in (str(p.get('note') or '').strip(), x['lnote'], bill_note) if s)
                rows.append([short(recv_day), bill, co, x['code'], x['name'], x['lot'], exp_short(x['exp']),
                             q, x['unit'], INDEX_TYPE[typ], doc, dst, note])
        if typ == 'ซื้อ':
            if not any(str(p.get('doc')).strip() == 'บิล' for p in ph):
                warn.append(f'บิล {bill}: ไม่มีรูป doc "บิล"')
            for c in sorted({x['code'] for x in bl} - has_coa):
                if not any('COA' in x['lnote'] for x in bl if x['code'] == c):
                    warn.append(f'บิล {bill} {c}: ไม่มีรูป COA — จด "ไม่มี COA แนบมากับบิล" ใน note ของรายการ')
    for r in rows:
        if any(re.search(r'[\x00-\x1f\x7f-\x9f]', str(v)) for v in r):
            stop(f'แถวดัชนีมีอักขระควบคุม (path/เลขบิลเพี้ยน?): {r[:4]} {r[11]}')
    for d in sorted({INBOX[str(b.get('type') or 'ซื้อ').strip()] for b in inp['bills'] if b.get('photos')}):
        extra = sorted(set(os.listdir(d)) - {os.path.basename(p['src']) for p in photos}) if os.path.isdir(d) else []
        if extra:
            warn.append(f'ไฟล์ใน {os.path.basename(d)}\\ ที่ไม่อยู่ใน input: {extra}')
    return photos, rows, warn


def plan(input_path):
    inp = json.load(open(input_path, encoding='utf-8'))
    recv_day = parse_day(inp['date'])
    if recv_day > datetime.date.today():
        stop(f'วันรับ {inp["date"]} อยู่ในอนาคต')
    # ด่านกันซ้ำ: เดิมไม่ใส่ unit แล้วหน่วยติดจากแถวต้นแบบแบบเงียบ · ไม่บอกหน่วยใน Master ในข้อความ กันคัดลอกมาใส่โดยไม่ดูบิล
    no_unit = [f'{b.get("bill")} {x.get("code")}' for b in inp['bills'] for x in b['lines'] if not str(x.get('unit') or '').strip()]
    if no_unit:
        stop(f'ไม่ได้ใส่ "unit" {len(no_unit)} รายการ ({", ".join(no_unit[:8])}) — อ่านหน่วย/ขนาดบรรจุจากรูปบิล'
             ' (บิลไม่พิมพ์ = ดูใบ PO/ใบเสนอราคา · ไม่มีเลย = ถาม user) ห้ามคัดลอกจาก Master')
    overrides = [arg('--src-recv'), arg('--src-stock')]
    if any(overrides) and not all(overrides):
        stop('โหมดทดสอบต้องใส่ทั้ง --src-recv และ --src-stock')
    test = all(overrides)
    src_recv, src_stock = overrides if test else (RECV, STOCK)
    work = arg('--workdir') or os.path.join(tempfile.gettempdir(), 'bill-entry', f'{datetime.datetime.now():%Y%m%d_%H%M%S}')
    if os.path.exists(os.path.join(work, 'plan.json')):
        stop(f'{work} มี plan.json อยู่แล้ว — ใช้ workdir ใหม่')

    excel_free([src_recv, src_stock])
    files = {}
    for key, src in (('recv', src_recv), ('stock', src_stock)):
        o, w = (os.path.join(work, sub, os.path.basename(src)) for sub in ('orig', 'work'))
        for p in (o, w):
            os.makedirs(os.path.dirname(p), exist_ok=True)
            shutil.copy2(src, p)
        if not (same_file(src, o) and same_file(src, w)):
            stop(f'สำเนา {src} ไม่ตรงต้นฉบับ')
        files[key] = {'src': src, 'orig': o, 'work': w}

    recv, recv_last = read_recv_rows(files['recv']['orig'])
    names, master, inrows = read_stock(files['stock']['orig'])
    master_last = table_last_row(files['stock']['orig'], 'Master')
    res = build(inp, recv_day, recv, recv_last, names, master, master_last, inrows,
                req_dates(REPORT), read_csv(PO_CSV), read_csv(VX_CSV))
    lines = res['lines']
    if test:   # ดัชนี/รูปโหมดทดสอบลง workdir — ไม่แตะดัชนีจริง/ไม่ลบรูปจากโฟลเดอร์พัก
        index_path, dest_root = os.path.join(work, 'test_index.csv'), os.path.join(work, 'test_dest')
        shutil.copy2(ie.INDEX, index_path)
    else:
        index_path, dest_root = ie.INDEX, ie.DEST_ROOT
    photos, index_rows, pwarn = plan_photos(inp, lines, recv_day, index_path, dest_root)
    res['warn'] += pwarn
    buy = [x for x in lines if x['etype'] == 'การซื้อ']
    handover_bills = list(dict.fromkeys(x['bill'] for x in buy if NARCOTIC not in x['co']))
    pos = list(dict.fromkeys(x['po'] for x in buy))
    json.dump({'cells': {'รับยา': allow_recv(lines, recv_day.isoformat())}, 'inserted': {'รับยา': [x['rr'] for x in lines]}},
              open(os.path.join(work, 'allow_recv.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    pl = {'created': datetime.datetime.now().isoformat(timespec='seconds'), 'test': test, 'date_th': short(recv_day),
          'recv_date_iso': recv_day.isoformat(), 'recv_last_row': recv_last, 'master_last_row': master_last,
          'snapshot_sheet': res['snapshot'], 'grand_total': res['grand_total'], 'grand_y': res['grand_y'], 'files': files, 'lines': lines,
          'warn': res['warn'], 'index': index_path, 'dest': dest_root, 'photos': photos, 'index_rows': index_rows,
          'handover_bills': handover_bills, 'pos': pos}
    json.dump(pl, open(os.path.join(work, 'plan.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

    bills = {x['bill'] for x in lines}
    print(f'แผนลงบิล วันรับ {short(recv_day)}{"  [โหมดทดสอบ]" if test else ""} · {len(bills)} บิล · {len(lines)} รายการ'
          f' · รวม {money(res["grand_total"])} · รับยา ต่อจากแถว {recv_last} · snapshot {res["snapshot"]}')
    for x in lines:
        req = short(datetime.date.fromisoformat(x['req'])) if x['req'] != '-' else '-'
        print(f'  รับยา!{x["rr"]} Master!{x["tpl"]}→{x["mr"]} · {x["code"]} {x["name"][:30]} [{x["unit"]}] · lot {x["lot"]}'
              f' exp {exp_short(x["exp"])} · {x["qty"]:g} × {x["price"]:g} = {money(x["total"])}'
              f' · {x["bill"]} PO {x["po"]} · {x["mtype"]} · แจ้งสั่ง {req} ({x["req_src"]})')
    for p in photos:
        n = sum(1 for r in index_rows if r[11] == p['dst'])
        print(f'  รูป {os.path.basename(p["src"])} → {os.path.relpath(p["dst"], dest_root)}  ({p["doc"]} · ดัชนี {n} แถว)')
    print(f'  ใบส่งบิล: {", ".join(handover_bills) or "ไม่มี (ไม่มีบิลซื้อ / ยาเสพติดเท่านั้น)"} · po_match: {", ".join(pos) or "ไม่มี"}')
    for w in res['warn']:
        print(f'  ⚠ {w}')
    print(f'workdir: {work}\nถัดไป: python -B scripts/bill-entry.py apply "{work}"')


# ───────────────────────────── apply ─────────────────────────────
def expect_of(v):
    if isinstance(v, datetime.datetime):
        return ['date', v.date().isoformat()]
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        return ['num', v]
    return ['key', k(v)]


def allow_stock(pl):
    """Master แถวแทรก = ค่าที่ bill-write.ps1 เขียน · รับเข้า แถวใหม่ = ค่าแถวเดียวกันในชีท รับยา (work) ทุกช่อง A:AD"""
    master = {}
    for ln in pl['lines']:
        r = ln['mr']
        c = {'A': ['key', ln['tplA']], 'B': ['text', ln['mB']], 'C': ['text', ln['mC']], 'D': ['key', ln['tplD']],
             'E': ['key', ln['tplE']], 'F': ['key', ln['code']], 'G': ['key', ln['form']], 'H': ['key', ln['name']],
             'I': ['key', ln['unit']], 'J': ['num', ln['price']], 'K': ['key', ln['lot']], 'L': exp_cell(ln['exp']),
             'M': ['text', ln['mtype']], 'N': ['num', ln['qty']], 'O': ['date', pl['recv_date_iso']], 'P': ['num', ln['qty']],
             'Q': ['key', ln['co']], 'R': ['key', ln['bill']], 'V': ['num', 0], 'W': ['num', 0], 'AC': ['num', 0]}
        master.update({f'{col}{r}': v for col, v in c.items() if v[1] != ''})
    wb = openpyxl.load_workbook(pl['files']['recv']['work'], read_only=True, data_only=True)
    rows = {i: r for i, r in enumerate(wb['รับยา'].iter_rows(min_row=1, max_col=30, values_only=True), 1)}
    wb.close()
    inn = {}
    for ln in pl['lines']:
        for j, v in enumerate(rows[ln['rr']], 1):
            if v not in (None, ''):
                inn[f'{openpyxl.utils.get_column_letter(j)}{ln["rr"]}'] = expect_of(v)
    return {'cells': {'Master': master, 'รับเข้า': inn},
            'inserted': {'Master': [x['mr'] for x in pl['lines']], 'รับเข้า': [x['rr'] for x in pl['lines']]}}


def apply(work):
    pl = json.load(open(os.path.join(work, 'plan.json'), encoding='utf-8'))
    state_path = os.path.join(work, 'state.json')
    state = json.load(open(state_path, encoding='utf-8')) if os.path.exists(state_path) else []

    def mark(step):
        state.append(step)
        json.dump(state, open(state_path, 'w', encoding='utf-8'))

    f = pl['files']
    if 'verify' not in state:
        excel_free([f['recv']['src'], f['stock']['src']])
        for key in ('recv', 'stock'):
            if not same_file(f[key]['src'], f[key]['orig']):
                stop(f'ไฟล์จริงเปลี่ยนหลังทำแผน: {f[key]["src"]} — ทำแผนใหม่')
            shutil.copy2(f[key]['orig'], f[key]['work'])  # สั่งซ้ำ = เริ่มจากสำเนาเดิมเสมอ
        logp = os.path.join(work, 'log_write.txt')
        ok, _ = run(['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', os.path.join(HERE, 'bill-write.ps1'),
                     '-RecvPath', f['recv']['work'], '-StockPath', f['stock']['work'], '-PlanPath', os.path.join(work, 'plan.json'),
                     '-LogPath', logp], 'เขียน Excel (รับยา → Master → รับเข้า)', timeout=1800)
        text = open(logp, encoding='utf-8-sig').read() if os.path.exists(logp) else ''
        print('\n'.join(x for x in text.splitlines() if x.startswith(('SAVED', 'ERROR', 'FAIL', 'Y รวม'))) or '(log ไม่มี SAVED/ERROR)')
        if not ok or 'SAVED ยอดคลัง' not in text or 'SAVED รับยา' not in text:
            stop(f'เขียน Excel ไม่สำเร็จ — ดู {logp} · Excel ค้าง = ให้ user End task EXCEL.EXE')
        json.dump(allow_stock(pl), open(os.path.join(work, 'allow_stock.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
        for key in ('recv', 'stock'):
            ok, _ = run(PY + [os.path.join(HERE, 'xlsm_verify.py'), f[key]['orig'], f[key]['work'],
                              '--allow', os.path.join(work, f'allow_{key}.json')], f'ตรวจ {os.path.basename(f[key]["work"])}')
            if not ok:
                stop('ด่านตรวจไฟล์ไม่ผ่าน — ไม่วางกลับ')
        mark('verify')

    photos = pl.get('photos') or []

    def index_and_photos(clear):
        if 'index_written' not in state:
            for d in {os.path.dirname(p['dst']) for p in photos}:
                os.makedirs(d, exist_ok=True)
            pl['dest'] = os.path.commonpath([os.path.dirname(p['dst']) for p in photos])
            ie.write_index(pl)
            mark('index_written')
        if clear:
            ie.clear_inbox(pl)
        mark('index')

    if pl['test']:
        if photos and 'index' not in state:
            index_and_photos(clear=False)
        print('\n✓ โหมดทดสอบจบ — เขียน+ตรวจบนสำเนาผ่าน · ดัชนี/รูปลง workdir (รูปในโฟลเดอร์พักยังอยู่)'
              ' · ไม่วางกลับ · ไม่นำเข้า · ไม่ออกใบส่งบิล · ไม่ po_match')
        return

    if photos and 'index_written' not in state:   # รูปหายก่อนวางกลับ = หยุดตอนยังไม่แตะไฟล์จริง
        lost = [p['src'] for p in photos if not os.path.isfile(p['src'])]
        if lost:
            stop(f'รูปในแผนหายจากโฟลเดอร์พัก {lost} — ทำแผนใหม่')
    if 'place' not in state:
        ie.place_back(f)
        mark('place')
    if 'import_receive' not in state:
        ie.run_import('scripts/import-receive.mjs', 'import:receive')
        mark('import_receive')
    if 'import_master' not in state:
        ie.run_import('scripts/import-master.mjs', 'import:master')
        mark('import_master')
    if photos and 'index' not in state:
        index_and_photos(clear=True)

    if pl.get('handover_bills') and 'handover' not in state:
        handover(work, pl, state, mark)
    if os.path.exists(os.path.join(work, 'handover.json')) and 'queue' not in state:
        ok, _ = run(PY + [os.path.join(HERE, 'print-queue.py')], 'คิวพิมพ์')
        if not ok:
            stop('print-queue.py ไม่สำเร็จ — สั่ง apply ซ้ำ')
        mark('queue')

    if pl.get('pos') and 'po' not in state:
        pm = PY + [os.path.join(HERE, 'po_match.py')]
        if '--po-commit' not in sys.argv:
            ok, out = run(pm, 'po_match (dry-run — ยังไม่ลงยามาส่ง)', timeout=1800)
            if not ok:
                stop('po_match dry-run ไม่ผ่าน (เน็ต?) — สั่ง apply ซ้ำ')
            pats = [re.compile(rf'(?<![\d.])0*{n}\.{m}(?!\d)') for n, m, _ in filter(None, map(po_key, pl['pos']))]
            mine = [x for x in out.splitlines() if any(p.search(x) for p in pats)]
            print('\n── บรรทัด po_match ของ PO รอบนี้:\n' + ('\n'.join(mine) or '(ไม่เจอ — ดูข้างบน)'))
            print(f'\n⏸ หยุดก่อนลงยามาส่ง (ระบบจัดซื้อย้อนไม่ได้) — ตรวจ dry-run แล้วสั่ง:'
                  f'\n   python -B scripts/bill-entry.py apply "{work}" --po-commit')
            return
        ok, _ = run(pm + ['--commit'], 'po_match --commit (ลงยามาส่ง)', timeout=1800)
        if not ok:
            stop('po_match --commit ไม่ผ่าน — ดูข้อความข้างบน (บาง PO อาจลงไปแล้ว รัน po_match.py dry-run ดูก่อนสั่งซ้ำ)')
        mark('po')
        run(pm, 'po_match รอบสด (อัปเดต _POจัดซื้อ_จับคู่บิล.csv)', timeout=1800)

    print(f'\n✓ ลงบิล {pl["date_th"]} ครบ {len(pl["lines"])} รายการ — Excel 2 ไฟล์ · DB · ดัชนี {len(pl.get("index_rows") or [])} แถว/รูป {len(photos)}'
          f' · ใบส่งบิล {", ".join(pl.get("handover_bills") or []) or "-"} · ยามาส่ง {", ".join(pl.get("pos") or []) or "-"}')
    for w in pl['warn']:
        print(f'  ⚠ {w}')
    print('ทำต่อเอง: ⚠ ราคา/หน่วย/บริษัท → _ข้อสังเกตบิลและใบเบิก.csv · เช็ค 2 ข้อก่อนแจ้งพี่โก้ (ผิดปกติ/ยาด่วน — /bill-entry ข้อ 8)'
          ' · ยาสนับสนุน/ของแถม = ใบของแถม · ชนิดคืน = ทะเบียน รพ.ยืมยา P/Q/R · python scripts/check-complete.py')


def handover(work, pl, state, mark):
    """ใบส่งบิล สบ. ของบิลซื้อรอบนี้ (ชุดเป๊ะ) → _สถานะพิมพ์.csv (handover.json = ออกแล้ว ใช้สั่งคิวพิมพ์)"""
    hp = os.path.join(work, 'handover.json')
    bills = ','.join(pl['handover_bills'])
    if 'handover_pdf' not in state:
        if '--skip-handover' in sys.argv:
            print('\n── ข้ามใบส่งบิล (--skip-handover — ออกเองแล้ว)')
            mark('handover')
            return
        bh = os.path.join(HERE, 'bill_handover.py')
        ok, out = run(PY + [bh, '--bills', bills], 'ใบส่งบิล (พรีวิว)')
        if not ok or 'preview:' not in out:
            stop('ใบส่งบิลพรีวิวไม่ผ่าน — "bills found … != expected" = มีบิลซื้อค้างส่งอื่นปน (ถาม user ว่าบิลนั้นส่งแล้วหรือยัง)'
                 f' · ออกเองตาม /bill-entry ข้อ 6 แล้วสั่ง apply "{work}" --skip-handover')
        ok, out = run(PY + [bh, '--bills', bills, '--commit'], 'ใบส่งบิล --commit')
        m = re.search(r'^COMMITTED (.+?\.pdf) ', out, re.M)
        if not ok or not m or not os.path.isfile(m.group(1)):
            stop('ออกใบส่งบิลไม่สำเร็จ — เช็ค _ทะเบียนส่งบิลจัดซื้อ.csv ว่าเขียนแล้วหรือยังก่อนสั่งซ้ำ')
        json.dump({'pdf': m.group(1)}, open(hp, 'w', encoding='utf-8'), ensure_ascii=False)
        mark('handover_pdf')
    pdf = json.load(open(hp, encoding='utf-8'))['pdf']
    queue_add(pdf)
    mark('handover')


def queue_add(path):
    """ต่อท้าย _สถานะพิมพ์.csv 1 แถว (CRLF) — .tmp → เทียบของเดิมเป็น prefix → os.replace"""
    raw = open(PRINT_LOG, 'rb').read()
    if any(r[1:2] == [path] for r in csv.reader(io.StringIO(raw.decode('utf-8-sig')))):
        print(f'── {os.path.basename(path)} อยู่ในคิวพิมพ์แล้ว')
        return
    now = datetime.datetime.now()
    buf = io.StringIO()
    csv.writer(buf, lineterminator='\r\n').writerow([f'{now:%d/%m/}{now.year + 543} {now:%H:%M}', path, '', ''])
    new = raw + (b'' if raw.endswith(b'\n') else b'\r\n') + buf.getvalue().encode('utf-8')
    tmp = PRINT_LOG + '.tmp'
    open(tmp, 'wb').write(new)
    if not open(tmp, 'rb').read().startswith(raw):
        os.remove(tmp)
        stop('เขียน _สถานะพิมพ์.csv ไม่ตรงที่คาด — ไม่แทนที่ของเดิม')
    os.replace(tmp, PRINT_LOG)
    print(f'── เพิ่มคิวพิมพ์: {path}')


if __name__ == '__main__':
    if len(sys.argv) < 3 or sys.argv[1] not in ('plan', 'apply'):
        print(__doc__)
        sys.exit(1)
    try:
        plan(sys.argv[2]) if sys.argv[1] == 'plan' else apply(sys.argv[2])
    except Stop as e:
        print(f'\n⛔ STOP: {e}')
        sys.exit(1)
