# เช็คลำดับจ่าย lot ตามอัตราการใช้จริงของยาตัวนั้น — กรณีเปลี่ยนบริษัท / ขอจ่าย exp ยาวก่อน (อ่านอย่างเดียว)
#   python -B .claude/skills/dispense-entry/scripts/lot_order_check.py <รหัส> [--first <lot>,<lot>] [--margin 90]
# อัตราใช้ = เบิกเฉลี่ย 12 เดือน ชีท วิเคราะห์สั่งซื้อ (ตัวเดียวกับ near_exp.py) · คิดเป็นหน่วยย่อย (Master AQ packsize) ทุก lot
# จำลองจ่ายทีละ lot ตามลำดับ: lot ต้องใช้หมดก่อน exp อย่างน้อย --margin วัน ไม่งั้น "ค้าง" (ของเหลือคาคลังตอนหมดอายุ)
# ไม่ใส่ --first = ลองทุกลำดับบริษัท (จ่ายบริษัทหนึ่งให้หมดก่อนแล้วค่อยเปลี่ยน · ใน lot บริษัทเดียวกันเรียง FEFO) เทียบกับ FEFO
import datetime as dt, itertools, os, shutil, sys, tempfile, warnings
import openpyxl
warnings.filterwarnings('ignore'); sys.stdout.reconfigure(encoding='utf-8')
args = sys.argv[1:]
if not args or args[0].startswith('--'):
    sys.exit('ใช้: lot_order_check.py <รหัส> [--first <lot>,<lot>] [--margin 90]')
CODE = args[0].strip()
opt = lambda k, d: args[args.index(k) + 1] if k in args else d
FIRST = [x.strip() for x in opt('--first', '').split(',') if x.strip()]
MARGIN = int(opt('--margin', '90'))
num = lambda v: v if isinstance(v, (int, float)) else 0
today = dt.datetime.combine(dt.date.today(), dt.time())

tmp = os.path.join(tempfile.mkdtemp(), 'm.xlsm')
shutil.copy(os.path.join(os.path.expanduser('~'), 'OneDrive', 'ยอดคลังยา_69.xlsm'), tmp)
wb = openpyxl.load_workbook(tmp, read_only=True, data_only=True)
rate = {}
for r in wb['วิเคราะห์สั่งซื้อ'].iter_rows(min_row=4, values_only=True):
    if r[0] is not None and str(r[0]).strip() == CODE:
        rate[str(r[3]).strip()] = sum(num(x) for x in r[4:16]) / 12
rows = wb['Master'].iter_rows(values_only=True); head = [str(c or '').strip() for c in next(rows)]
C = {k: head.index(k) for k in ('สถานะตรวจรับ', 'รหัสHosxp', 'รายการยา', 'หน่วย', 'Lot Number', 'Exp', 'บริษัท', 'คงเหลือหลังจ่าย', 'packsize', 'หน่วยย่อย')}
pack, base_unit = {}, ''
lots = {}
for r in rows:
    if str(r[C['รหัสHosxp']] or '').strip() != CODE:
        continue
    if num(r[C['packsize']]) > 0:   # เปลี่ยนบริษัทมักเปลี่ยนขนาดบรรจุ (100เม็ด → 500เม็ด) → เทียบกันเป็นหน่วยย่อย
        pack[str(r[C['หน่วย']]).strip()] = num(r[C['packsize']]); base_unit = str(r[C['หน่วยย่อย']] or '').strip()
    if num(r[C['คงเหลือหลังจ่าย']]) <= 0:
        continue
    exp = r[C['Exp']]
    if not isinstance(exp, dt.datetime) or exp <= today:
        continue
    k = (str(r[C['หน่วย']]).strip(), str(r[C['Lot Number']]).strip(), exp)
    l = lots.setdefault(k, {'unit': k[0], 'lot': k[1], 'exp': exp, 'qty': 0, 'co': str(r[C['บริษัท']] or '').strip(),
                            'name': r[C['รายการยา']], 'pending': False})
    l['qty'] += num(r[C['คงเหลือหลังจ่าย']])
    l['pending'] |= 'รอตรวจรับ' in str(r[C['สถานะตรวจรับ']] or '')
wb.close(); shutil.rmtree(os.path.dirname(tmp), ignore_errors=True)
if not lots:
    sys.exit(f'✗ ไม่พบ lot ที่ยังไม่หมดอายุและมีคงเหลือของรหัส {CODE}')

d = lambda e: f'{e.day:02d}/{e.month:02d}/{e.year + 543}'
short = lambda s: s.replace('บริษัท', '').replace('จำกัด', '').replace('(มหาชน)', '').strip()


def simulate(order, per_month):
    """จ่ายตามลำดับ order ที่อัตรา per_month → [(lot, เริ่ม, หมด, ค้าง, ok)]"""
    t, out = today, []
    for l in order:
        if per_month <= 0:
            out.append((l, None, None, l['qty'], False)); continue
        if t >= l['exp']:
            out.append((l, None, None, l['qty'], False)); continue
        end = t + dt.timedelta(days=l['qty'] / per_month * 30.4)
        stop = min(end, l['exp'])
        left = 0.0 if end <= l['exp'] else max(0.0, l['qty'] - (l['exp'] - t).total_seconds() / 86400 / 30.4 * per_month)
        out.append((l, t, stop, left, left < 0.5 and (l['exp'] - end).days >= MARGIN))
        t = stop
    return out


def show(title, order, per_month):
    res = simulate(order, per_month)
    ok = all(x[4] for x in res)
    print(f"\n{'✓' if ok else '✗'} {title}")
    for l, s, e, left, good in res:
        when = f"จ่าย {d(s)} → หมด {d(e)}" if s else 'ไม่ได้จ่าย (หมดอายุก่อนถึงคิว)'
        gap = f" · ก่อน exp {(l['exp'] - e).days} วัน" if e and left < 0.5 else ''
        warn = f" · ⚠ ค้าง {left:,.0f} {BU} ตอนหมดอายุ" if left >= 0.5 else ('' if good else f' · ⚠ เผื่อไม่ถึง {MARGIN} วัน')
        print(f"   lot {l['lot']} ({short(l['co'])}{' · รอตรวจรับ' if l['pending'] else ''}) exp {d(l['exp'])} "
              f"เหลือ {l['qty_txt']} · {when}{gap}{warn}")
    return ok


missing = sorted({l['unit'] for l in lots.values()} - set(pack))
if missing:
    sys.exit(f"✗ ไม่มี packsize ของหน่วย {', '.join(missing)} ใน Master AQ — แปลงเป็นหน่วยย่อยไม่ได้ เช็ค Table3 หน่วยย่อย ก่อน")
for l in lots.values():
    l['base'] = l['qty'] * pack[l['unit']]
ls = sorted(lots.values(), key=lambda l: l['exp'])
per = sum(v * pack.get(u, 0) for u, v in rate.items())
for l in ls:
    l['qty_txt'] = f"{l['qty']:,.0f} {l['unit']}"
    l['qty'] = l['base']
BU = base_unit or 'หน่วยย่อย'
if not per:
    sys.exit(f"■ {CODE} {ls[0]['name']} · ✗ ไม่มีอัตราใช้ในชีทวิเคราะห์ → จ่ายตาม FEFO")
total = sum(l['qty'] for l in ls)
print(f"■ {CODE} {ls[0]['name']} · ใช้เฉลี่ย {per:,.0f} {BU}/เดือน (12 เดือน) · รวม {total:,.0f} {BU} ≈ {total / per:,.1f} เดือน")
show('FEFO (exp ใกล้ก่อน)', ls, per)
cos = list(dict.fromkeys(short(l['co']) for l in ls))
if FIRST:
    first = [l for f in FIRST for l in ls if l['lot'] == f]
    show(f"ลำดับที่ขอ: {', '.join(FIRST)} ก่อน แล้ว FEFO", first + [l for l in ls if l not in first], per)
elif len(cos) < 2:
    print('   (บริษัทเดียว — ไม่มีลำดับบริษัทให้เทียบ ใช้ --first <lot> ถ้าจะลองลำดับอื่น)')
else:
    for perm in itertools.permutations(cos):
        show('จ่ายบริษัท ' + ' → '.join(perm) + ' (จ่ายให้หมดทีละบริษัท)',
             [l for c in perm for l in ls if short(l['co']) == c], per)
print(f"\nเกณฑ์: ✓ = ทุก lot ใช้หมดก่อน exp อย่างน้อย {MARGIN} วัน ตามอัตราใช้เฉลี่ย 12 เดือน · ✗ ลำดับนั้น = ห้ามใช้ จ่ายตาม FEFO")
