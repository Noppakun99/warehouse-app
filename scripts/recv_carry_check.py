"""ด่านกันซ้ำ: หน่วย/ราคาติดมาจากแถวต้นแบบหรือสูตรดึงครั้งก่อนตอนลงบิล (_บันทึกผิดพลาด.csv แถว 7 · 11 · 12 · 144)

ชีท รับยา คอลัมน์ K (หน่วย) L (ราคา) เป็นสูตรดึงแถวก่อนของรหัสเดียวกัน ลงบิลแล้วไม่พิมพ์ทับ = ค่าเก่าค้างแบบเงียบ
ชั้นนี้ตรวจหลังลง ครอบแถวที่ลงมือด้วย · ชั้นก่อนลง = bill-entry.py บังคับ "unit" ที่อ่านจากบิลทุกรายการ
  python -B scripts/recv_carry_check.py [--since 2026-10-01]   ตรวจไฟล์จริง (อ่านอย่างเดียว · exit 1 = เจอ)
  python -B scripts/recv_carry_check.py --selftest             เคสจำลอง (ตัวเลขสมมติ)
จับไม่ได้: พิมพ์ผิดเหมือนกันทั้ง รับยา และ Master
"""
import collections, datetime, os, sys, warnings

SINCE = datetime.datetime(2026, 10, 1)  # ต้นปีงบ 2570 — ก่อนหน้านี้ข้อมูลเก่าเขียนหน่วยคนละแบบ (Evoh/หลอด · vial/Vial)
RECV_COLS = ((9, 'จำนวน J'), (10, 'หน่วย K'), (11, 'ราคา L'), (12, 'ยอด M'), (13, 'ยอด N'))


def text(v):
    return '' if v is None else str(v).strip()


def is_num(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def same(a, b):
    return abs(a - b) <= 0.005 if is_num(a) and is_num(b) else text(a) == text(b)


def scan(recv, master, inrows, since=SINCE):
    """recv/master/inrows = แถวจากแถว 2 ลงไป (values_only) → (จำนวนแถวที่ตรวจ, [(แถว รับยา, ข้อความ)])"""
    pair = collections.defaultdict(list)
    for i, r in enumerate(master, 2):
        if r[5] is not None:
            pair[(text(r[5]), text(r[10]) or '-', text(r[17]))].append((i, r))
    checked, found = 0, []
    for i, r in enumerate(recv, 2):
        if not r[3] or not isinstance(r[14], datetime.datetime) or r[14] < since:
            continue
        checked += 1
        why = []
        buy = text(r[4]) == 'การซื้อ'
        if not text(r[10]):
            why.append('ไม่มีหน่วย K')
        if buy and not is_num(r[11]):
            why.append(f'ราคา L ไม่ใช่ตัวเลข ({text(r[11]) or "ว่าง"})')
        # ของยืม/คืน/บริจาค ใส่ยอดเป็น 0 ได้ → ตรวจเฉพาะการซื้อ · เผื่อปัดเศษราคาต่อหน่วย
        if buy and all(is_num(r[c]) for c in (9, 11, 12)) and abs(r[9] * r[11] - r[12]) > max(0.05, 0.005 * abs(r[9])):
            why.append(f'จำนวน×ราคา {r[9] * r[11]:,.2f} ≠ ยอด M {r[12]:,.2f}')
        copy = inrows[i - 2] if i - 2 < len(inrows) else None
        if copy is None or text(copy[1]) != text(r[1]):
            why.append('ชีท รับเข้า แถวเดียวกันไม่ใช่รหัสนี้')
        else:
            why += [f'{name} {text(r[c])} ≠ รับเข้า {text(copy[c])}' for c, name in RECV_COLS if not same(r[c], copy[c])]
        rows = pair.get((text(r[1]), text(r[5]) or '-', text(r[7])), [])  # ไม่มีคู่ = ข้อ "แถวรับยา ↔ Master" ใน check-complete
        if rows:
            if not any(same(r[10], m[8]) for _, m in rows):
                why.append(f'หน่วย K {text(r[10])} ≠ Master!I{rows[0][0]} {text(rows[0][1][8])}')
            if buy and not any(same(r[11], m[9]) for _, m in rows):
                why.append(f'ราคา L {text(r[11])} ≠ Master!J{rows[0][0]} {text(rows[0][1][9])}')
        if why:
            found.append((i, f'รับยา!{i} {text(r[1])} {text(r[3])[:30]} บิล {text(r[7])}: ' + ' · '.join(why)))
    return checked, found


def selftest():
    day = datetime.datetime(2026, 12, 1)

    def case(unit='100เม็ด', price=50, total=500, kind='การซื้อ', m_unit='100เม็ด', m_price=50, copy=None, when=day):
        r = [None, 'T1', 'Tablet', 'ยาทดสอบ', kind, 'LOT1', None, 'B1', '-', 10, unit, price, total, total, when, None, None, 'บริษัท ก']
        m = [None] * 18
        m[5], m[8], m[9], m[10], m[17] = 'T1', m_unit, m_price, 'LOT1', 'B1'
        c = list(r)
        for col, v in (copy or {}).items():
            c[col] = v
        return len(scan([r], [m], [c])[1])

    tests = [
        ('แถวปกติ', case(), 0),
        ('ราคาค้างจากครั้งก่อน ยอดคิดตามราคาค้าง', case(price=55, total=550), 1),
        ('ราคาค้าง แต่ยอดพิมพ์ตามบิล ไม่มีคู่ราคาใน Master', case(price=55, total=500, m_price=55), 1),
        ('หน่วยค้างจากแถวก่อน', case(unit='500เม็ด'), 1),
        ('หน่วยว่าง', case(unit=None, m_unit=None), 1),
        ('แก้ รับยา แล้วลืมแก้ รับเข้า', case(copy={10: '500เม็ด'}), 1),
        ('ราคาไม่มีค่า', case(price=None, total=None, m_price=None), 1),
        ('บริจาค ราคา 0 ใน Master', case(kind='การบริจาค', total=0, m_price=0), 0),
        ('ปัดเศษราคาต่อหน่วย', case(price=33.33, total=333.33, m_price=33.33), 0),
        ('ก่อนวันเริ่มตรวจ', case(unit='500เม็ด', when=datetime.datetime(2026, 9, 1)), 0),
    ]
    bad = [f'{n}: ได้ {got} ต้องเป็น {want}' for n, got, want in tests if got != want]
    print('\n'.join(bad) or f'✓ เคสจำลอง {len(tests)}/{len(tests)}')
    return 1 if bad else 0


def main():
    if '--selftest' in sys.argv:
        return selftest()
    import openpyxl
    warnings.filterwarnings('ignore')
    since = datetime.datetime.fromisoformat(sys.argv[sys.argv.index('--since') + 1]) if '--since' in sys.argv else SINCE
    drive = os.path.join(os.path.expanduser('~'), 'OneDrive')
    rows = lambda wb, sheet: list(wb[sheet].iter_rows(min_row=2, max_col=18, values_only=True))
    wr = openpyxl.load_workbook(os.path.join(drive, 'รับจากการซื้อ_ยืม_ตุลา2567-2569.xlsm'), read_only=True, data_only=True)
    ws = openpyxl.load_workbook(os.path.join(drive, 'ยอดคลังยา_69.xlsm'), read_only=True, data_only=True)
    n, found = scan(rows(wr, 'รับยา'), rows(ws, 'Master'), rows(ws, 'รับเข้า'), since)
    print('\n'.join(m for _, m in found) or 'ไม่พบ')
    print(f'ตรวจ {n} แถว · เจอ {len(found)} แถว')
    return 1 if found else 0


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    sys.exit(main())
