"""ลงบิลยาเข้า ชีท รับยา (ไฟล์รับยา) + Master/รับเข้า (ยอดคลัง) — RSI สคริปต์กลางลงบิล เฟส 1 (14/12/2569)
เดิมทุกรอบ copy bill<วันที่>.ps1 300 บรรทัดมาแก้มือ ~25–30 tool call · ตอนนี้: input.json → plan → apply
ขั้น 1 plan  : python -B scripts/bill-entry.py plan <input.json> [--workdir <dir>]
               Excel ไม่เปิด → สำเนา 2 ไฟล์ไป <workdir>\\orig + work → หาแถวต้นแบบ Master (แถวสุดท้ายของรหัส)
               + วันที่แจ้งสั่ง (รายงานการซื้อยา) + ด่านหยุด/เตือน → plan.json + พรีวิว 1 บรรทัด/รายการ · ไม่แตะไฟล์จริง
ขั้น 2 apply : python -B scripts/bill-entry.py apply <workdir>
               bill-write.ps1 (รับยา ต่อท้าย → Master แทรกแถว → รับเข้า) → xlsm_verify.py --allow (โหมดแถวแทรก) ทั้ง 2 ไฟล์
               เฟส 1 หยุดที่นี่ — วางกลับ/นำเข้า/ดัชนี+รูป/ใบส่งบิล/po_match = เฟส 2 (ยังไม่ทำ)
input.json: {"date": "14/12/2569",                    ← วันรับของ (ลายมือบนบิล) = รับยา O / Master O
  "bills": [{"bill": "IV691201845", "company": "บริษัท ชุมชนเภสัชกรรม จำกัด (มหาชน)", "po": "226.05/2570",
             "total": 17590.00, "type": "ซื้อ",        ← ซื้อ (ค่าเริ่มต้น) | แลกเปลี่ยน (bill = เลข VX-…, po "-")
             "lines": [{"code": "1500003", "lot": "26P125", "exp": "10/11/2029", "qty": 100, "price": 40, "total": 4000,
                        "unit": "25เม็ด", "req": "26/11/2569"}]}]}   ← unit/req ใส่เมื่อจำเป็น
  company = ชื่อเต็มตามชีท รับยา R · exp = วว/ดด/ปปปป (ค.ศ. หรือ พ.ศ.) · unit = ใส่แล้วต้องตรง Master (ไม่ตรง = หยุด)
  req = วันที่แจ้งสั่ง ไม่ใส่ = หาจากรายงานการซื้อยา (แจ้งล่าสุดที่ ≤ วันรับ) · "-" = ไม่มีวันแจ้ง
หยุด (ทำมือ): รหัสไม่มีใน Master (ยาใหม่) · บริษัท ≠ Master Q แถวต้นแบบ หรือไม่เคยส่งรหัสนี้ (เปลี่ยนบริษัท)
  · บิล+lot ซ้ำ · ผลรวมรายการ ≠ ยอดบิล · PO ผิดรูปแบบ · ชนิดอื่นนอกจาก ซื้อ/แลกเปลี่ยน · หาวันที่แจ้งสั่งไม่ได้
เตือน: PO ไม่อยู่ใน _POจัดซื้อ_จับคู่บิล.csv · exp < 1 ปี · ราคาต่างครั้งก่อน > 10% · จำนวน×ราคา ≠ ยอดรายการ
  · VX บริษัทเดียวกันส่งคืนแล้วยังไม่รับกลับ
ทดสอบ (ไม่แตะไฟล์จริง/DB): plan ... --src-recv <xlsm> --src-stock <xlsm> = แผนโหมดทดสอบ
"""
import csv, datetime, importlib.util, json, os, re, shutil, sys, tempfile, warnings, zipfile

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
REPORT = r'C:\Users\PRH0000484\OneDrive\รายงานการซื้อยา_69.xlsx'
PO_CSV = r'C:\Users\PRH0000484\Desktop\ยอดคงคลัง\ส่งบิลให้พี่โก้\_POจัดซื้อ_จับคู่บิล.csv'
VX_CSV = r'C:\Users\PRH0000484\Desktop\ยอดคงคลัง\เปลี่ยนคืนบริษัท\_ทะเบียนเลขรอบVX.csv'
PY = ie.PY
TYPES = {   # ค่าที่เขียนตามชนิด (bill1214.ps1 · /bill-entry)
    'ซื้อ': {'etype': 'การซื้อ', 'pstat': 'รอตรวจรับ', 'mB': 'ยังไม่ได้ส่ง', 'mC': 'รอตรวจรับ', 'mtype': 'ซื้อยา'},
    'แลกเปลี่ยน': {'etype': 'แลกเปลี่ยนยา', 'pstat': 'ตรวจรับแล้ว', 'mB': 'ไม่มีการดำเนินการ', 'mC': 'แลกเปลี่ยนยา', 'mtype': 'แลกเปลี่ยนยา'},
}
PO_OK = re.compile(r'^[1-9]\d{0,2}\.\d{2}/2570$|^[89]\d{2}\.\d{2}/2569$')   # 0 นำ / ปีผิด = หยุด (ยกเว้น PO 8xx–9xx /2569)


def parse_day(s):
    """วว/ดด/ปปปป ค.ศ. หรือ พ.ศ. · ISO ก็รับ"""
    s = str(s).strip()
    if re.match(r'^\d{4}-\d{2}-\d{2}$', s):
        return datetime.date.fromisoformat(s)
    return parse_th(s)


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
    recv_keys = {(k(r[7]), k(r[5])) for r in recv.values()}
    supplied = {(k(r[1]), k(r[17])) for r in recv.values()}
    master_keys = {(k(r[5]), k(r[10]), k(r[17])) for i, r in master.items() if i <= master_last and r}
    po_set = {po_key(r.get('เลขที่PO', '')) for r in po_rows}

    lines, warn, seen = [], [], set()
    rr = recv_last + 1
    for b in inp['bills']:
        bill, co, po = str(b['bill']).strip(), str(b['company']).strip(), str(b.get('po') or '-').strip()
        typ = str(b.get('type') or 'ซื้อ').strip()
        if typ not in TYPES:
            stop(f'บิล {bill}: ชนิด {typ!r} สคริปต์ยังไม่รองรับ (ซื้อ/แลกเปลี่ยน เท่านั้น) — สนับสนุน/บริจาค/ยืม ทำมือ')
        if typ == 'ซื้อ':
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
        if abs(tot - float(b['total'])) > 0.005:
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
            if co != tco:
                stop(f'{code} {name}: บริษัทบนบิล {co} ≠ Master!Q{tpl} {tco} — เปลี่ยนบริษัท ทำมือ (Table3/ขนาดลัง/ตอนเบิกแจ้ง V+Q)')
            if (code, co) not in supplied:
                stop(f'{code} {name}: ไม่เคยมีแถว {co} + รหัสนี้ในชีท รับยา — ตรวจบริษัทก่อน ทำมือ')
            if x.get('unit') and str(x['unit']).strip() != unit:
                stop(f'{code} {name}: หน่วยบนบิล {x["unit"]} ≠ Master {unit} — ขนาดบรรจุเปลี่ยน ทำมือ')
            if (bill, lot) in recv_keys or (bill, lot) in seen:
                stop(f'{code}: บิล {bill} lot {lot} มีในชีท รับยา แล้ว / ซ้ำใน input')
            if (code, lot, bill) in master_keys:
                stop(f'{code}: Master มี lot {lot} บิล {bill} แล้ว')
            seen.add((bill, lot))
            exp = parse_day(x['exp'])
            qty, price, total = float(x['qty']), float(x['price']), float(x['total'])
            if qty <= 0 or price < 0:
                stop(f'{code}: จำนวน/ราคา ผิด ({qty}, {price})')
            if abs(qty * price - total) > 0.05:
                warn.append(f'{code} {name}: จำนวน×ราคา {money(qty * price)} ≠ ยอดรายการ {money(total)} — ตรวจบิล')
            if exp < recv_day + datetime.timedelta(days=365):
                warn.append(f'{code} {name}: exp {short(exp)} เหลือไม่ถึง 1 ปีจากวันรับ — ตามนโยบายรับยา')
            last_price = t[9]
            if isinstance(last_price, (int, float)) and last_price and abs(price - last_price) / last_price > 0.10:
                warn.append(f'{code} {name}: ราคา {price:g} ต่างครั้งก่อน {last_price:g} (Master!J{tpl}) เกิน 10% — ลง _ข้อสังเกตบิลและใบเบิก.csv')
            if typ == 'แลกเปลี่ยน':
                req, req_src = '-', 'แลกเปลี่ยน'
            elif x.get('req'):
                req = '-' if str(x['req']).strip() == '-' else parse_day(x['req']).isoformat()
                req_src = 'ใส่เอง'
            else:
                cand = [d for d in reqs.get(code, []) if d[0] <= recv_day]
                if not cand:
                    stop(f'{code} {name}: ไม่พบวันที่แจ้งสั่งในรายงานการซื้อยา (≤ วันรับ) — ใส่ "req" ในรายการ ("-" = ไม่มี)')
                d, req_src, closed = max(cand)
                req = d.isoformat()
                if closed and closed < recv_day:
                    warn.append(f'{code} {name}: วันแจ้งสั่ง {short(d)} ({req_src}) ปิดรอบไปแล้วด้วยของที่มา {short(closed)}'
                                f' — บิลนี้อาจไม่มีรอบแจ้ง ตรวจแล้วใส่ "req"')
                elif (recv_day - d).days > 90:
                    warn.append(f'{code} {name}: วันแจ้งสั่ง {short(d)} ({req_src}) เก่ากว่า 90 วัน — ตรวจแล้วใส่ "req"')
            lines.append({'idx': len(lines) + 1, 'code': code, 'lot': lot, 'exp': exp.isoformat(), 'qty': qty, 'price': price,
                          'total': total, 'bill': bill, 'po': po, 'co': co, 'prev': tco, 'req': req, 'req_src': req_src,
                          'tpl': tpl, 'form': form, 'name': name, 'unit': unit, 'tplA': k(t[0]), 'tplD': k(t[3]), 'tplE': k(t[4]),
                          'rr': rr, **TYPES[typ]})
            rr += 1
    # แถว Master หลังแทรก (bill-write.ps1 แทรกจากต้นแบบล่างสุดขึ้นบน กลุ่มต้นแบบเดียวกันเรียงตาม idx)
    for ln in lines:
        ln['mr'] = ln['tpl'] + 1 + sum(1 for o in lines if o['tpl'] < ln['tpl']) \
            + sum(1 for o in lines if o['tpl'] == ln['tpl'] and o['idx'] < ln['idx'])
    return {'lines': lines, 'warn': warn, 'snapshot': snap, 'grand_total': round(sum(x['total'] for x in lines), 2)}


def allow_recv(lines, recv_iso):
    cells = {}
    for ln in lines:
        r = ln['rr']
        c = {'O': ['date', recv_iso], 'B': ['key', ln['code']], 'C': ['key', ln['form']], 'D': ['key', ln['name']], 'E': ['text', ln['etype']],
             'F': ['key', ln['lot']], 'G': ['date', ln['exp']], 'H': ['key', ln['bill']], 'I': ['key', ln['po']],
             'J': ['num', ln['qty']], 'K': ['key', ln['unit']], 'L': ['num', ln['price']], 'M': ['num', ln['total']],
             'P': ['text', ln['pstat']], 'Q': ['text', '-'], 'R': ['text', ln['co']], 'S': ['text', ln['prev']],
             'A': ['text', '-'] if ln['req'] == '-' else ['date', ln['req']]}
        cells.update({f'{col}{r}': v for col, v in c.items() if v[1] != ''})
    return cells


def plan(input_path):
    inp = json.load(open(input_path, encoding='utf-8'))
    recv_day = parse_day(inp['date'])
    if recv_day > datetime.date.today():
        stop(f'วันรับ {inp["date"]} อยู่ในอนาคต')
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
    json.dump({'cells': {'รับยา': allow_recv(lines, recv_day.isoformat())}, 'inserted': {'รับยา': [x['rr'] for x in lines]}},
              open(os.path.join(work, 'allow_recv.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    pl = {'created': datetime.datetime.now().isoformat(timespec='seconds'), 'test': test, 'date_th': short(recv_day),
          'recv_date_iso': recv_day.isoformat(), 'recv_last_row': recv_last, 'master_last_row': master_last,
          'snapshot_sheet': res['snapshot'], 'grand_total': res['grand_total'], 'files': files, 'lines': lines, 'warn': res['warn']}
    json.dump(pl, open(os.path.join(work, 'plan.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

    bills = {x['bill'] for x in lines}
    print(f'แผนลงบิล วันรับ {short(recv_day)}{"  [โหมดทดสอบ]" if test else ""} · {len(bills)} บิล · {len(lines)} รายการ'
          f' · รวม {money(res["grand_total"])} · รับยา ต่อจากแถว {recv_last} · snapshot {res["snapshot"]}')
    for x in lines:
        req = short(datetime.date.fromisoformat(x['req'])) if x['req'] != '-' else '-'
        print(f'  รับยา!{x["rr"]} Master!{x["tpl"]}→{x["mr"]} · {x["code"]} {x["name"][:30]} [{x["unit"]}] · lot {x["lot"]}'
              f' exp {short(datetime.date.fromisoformat(x["exp"]))} · {x["qty"]:g} × {x["price"]:g} = {money(x["total"])}'
              f' · {x["bill"]} PO {x["po"]} · {x["mtype"]} · แจ้งสั่ง {req} ({x["req_src"]})')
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
             'I': ['key', ln['unit']], 'J': ['num', ln['price']], 'K': ['key', ln['lot']], 'L': ['date', ln['exp']],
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
    if pl['test']:
        print('\n✓ โหมดทดสอบจบ — เขียน+ตรวจบนสำเนาผ่าน · ไม่วางกลับ · ไม่นำเข้า')
        return
    print(f'\n✓ เขียน+ตรวจผ่าน ไฟล์อยู่ {work}\\work — เฟส 1 ยังไม่วางกลับ/นำเข้า/ดัชนี/ใบส่งบิล/po_match (ทำตาม /bill-entry ขั้นถัดไป)')


if __name__ == '__main__':
    if len(sys.argv) < 3 or sys.argv[1] not in ('plan', 'apply'):
        print(__doc__)
        sys.exit(1)
    try:
        plan(sys.argv[2]) if sys.argv[1] == 'plan' else apply(sys.argv[2])
    except Stop as e:
        print(f'\n⛔ STOP: {e}')
        sys.exit(1)
