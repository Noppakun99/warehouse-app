# ยาเปลี่ยนบริษัทที่จ่ายออกจากคลังแล้ว → ร่างไลน์แจ้งพี่โบว์ปรับ code HosXP (user สั่งให้ตรวจทุกครั้ง 29/12/2569)
#   python -B .claude/skills/dispense-entry/scripts/supplier_change_draft.py [--receipt บย.70/0178,…] [--file <xlsm>]
#   … --log    ลงทะเบียนว่าร่างแล้ว (Desktop\ยอดคงคลัง\_แจ้งเปลี่ยนบริษัท.csv) · … --sent <รหัส>,<รหัส>  = user ยืนยันว่าส่งแล้ว
#   … --json   ให้ check-complete.py
# ไม่ใส่ --receipt = ทุกใบตั้งแต่ SINCE (24/12/2569 — user: ไม่แจ้งย้อนหลังก่อนหน้านั้น)
# เทียบบริษัทของ lot ที่จ่าย กับบริษัทของ lot ที่จ่ายครั้งก่อนหน้าของรหัสเดียวกัน (ชีท รับเข้า · ไม่เจอใช้ Master)
# สลับกลับไปบริษัทที่เพิ่งจ่ายภายใน BACK_DAYS วัน = แสดงให้ดู ไม่ร่าง (ของ 2 บริษัทจ่ายสลับกันอยู่ code มีครบแล้ว)
import csv, datetime as dt, json, os, re, shutil, sys, tempfile, warnings
import openpyxl
warnings.filterwarnings('ignore'); sys.stdout.reconfigure(encoding='utf-8')
args = sys.argv[1:]
opt = lambda k: args[args.index(k) + 1] if k in args else ''
HOME = os.path.expanduser('~')
SINCE, BACK_DAYS = dt.datetime(2026, 12, 24), 30
REG = os.path.join(HOME, 'Desktop', 'ยอดคงคลัง', '_แจ้งเปลี่ยนบริษัท.csv')
HEAD = ['วันที่ร่าง', 'เลขรับ', 'รหัส', 'รายการยา', 'บริษัทเดิม', 'บริษัทใหม่', 'lot', 'ส่งแล้ว']
NOT_USAGE = {'เบิกเพิ่มจากความผิดพลาด', 'คืนยา', 'เบิกยาหมดอายุจากคลัง', 'เบิกเพื่อแลกเปลี่ยนคืนยา'}
t = lambda v: str(v if v is not None else '').strip()
num = lambda v: v if isinstance(v, (int, float)) else 0
short = lambda s: re.sub(r'\s+', ' ', re.sub(r'บริษัท|จำกัด|\(มหาชน\)|ห้างหุ้นส่วน', '', s)).strip()
key = lambda s: re.sub(r'[\s.()]|ประเทศไทย', '', short(s)).lower()
be = lambda d: f'{d.day:02d}/{d.month:02d}/{d.year + 543}'


def read_reg():
    if not os.path.exists(REG):
        return []
    with open(REG, encoding='utf-8-sig', newline='') as f:
        return list(csv.DictReader(f))


def write_reg(rows):
    tmp = REG + '.tmp'
    with open(tmp, 'w', encoding='utf-8-sig', newline='') as f:
        w = csv.DictWriter(f, HEAD); w.writeheader(); w.writerows(rows)
    os.replace(tmp, REG)


reg = read_reg()
if '--sent' in args:
    codes = {c.strip() for c in opt('--sent').split(',')}
    n = 0
    for r in reg:
        if r['รหัส'] in codes and not r['ส่งแล้ว']:
            r['ส่งแล้ว'] = be(dt.date.today()); n += 1
    write_reg(reg); print(f'✓ ติ๊กส่งแล้ว {n} แถว'); sys.exit(0 if n else 1)

tmpd = tempfile.mkdtemp(); path = os.path.join(tmpd, 's.xlsm')
shutil.copy(opt('--file') or os.path.join(HOME, 'OneDrive', 'ยอดคลังยา_69.xlsm'), path)
wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
comp, before = {}, {}
m = wb['Master'].iter_rows(values_only=True, max_col=17); mh = [t(x) for x in next(m)]
assert (mh[5], mh[10], mh[16]) == ('รหัสHosxp', 'Lot Number', 'บริษัท'), 'หัวคอลัมน์ Master เปลี่ยน'
for r in m:
    if t(r[5]) and t(r[16]): comp[(t(r[5]), t(r[10]))] = t(r[16])
v = wb['รับเข้า'].iter_rows(values_only=True, max_col=19); vh = [t(x) for x in next(v)]
assert (vh[1], vh[5], vh[17], vh[18]) == ('รหัส', 'Lot Number', 'บริษัท', 'บริษัทก่อนหน้า'), 'หัวคอลัมน์ รับเข้า เปลี่ยน'
for r in v:
    if t(r[1]) and t(r[17]): comp[(t(r[1]), t(r[5]))] = t(r[17])
    if re.match('บริษัท|ห้าง', t(r[18])): before[(t(r[1]), t(r[5]))] = t(r[18])
rows = [r for r in wb['เบิก '].iter_rows(min_row=7, max_row=12001, values_only=True, max_col=30)
        if t(r[4]) and num(r[13]) > 0 and isinstance(r[1], dt.datetime)
        and t(r[15]) not in NOT_USAGE and t(r[11]) != 'บันทึกเท่านั้น' and t(r[9]) not in ('', '-')]
wb.close(); shutil.rmtree(tmpd, ignore_errors=True)

want = {x.strip() for x in opt('--receipt').split(',') if x.strip()}
last, seen, hits, back, unknown = {}, {}, [], [], []
for r in rows:   # ลำดับแถวชีท = ลำดับที่จ่าย
    code, lot, no, day = t(r[4]), t(r[9]), t(r[29]), r[1]
    c = comp.get((code, lot))
    target = no in want if want else day >= SINCE
    if not c:
        if target: unknown.append(f'{code} {t(r[6])[:30]} lot {lot}')
        continue
    p = last.get(code) or ({'co': before[(code, lot)], 'price': None, 'unit': ''} if (code, lot) in before else None)   # ยังไม่เคยจ่าย → บริษัทก่อนหน้าจากชีท รับเข้า
    if target and p and key(p['co']) != key(c):
        prev = seen.get((code, key(c)))
        h = dict(code=code, name=t(r[6]), old=short(p['co']), new=short(c), oldPrice=p['price'], price=num(r[8]),
                 oldUnit=p['unit'], unit=t(r[7]), lot=lot, day=be(day), dept=t(r[15]), receipt=no)
        if prev and (day - prev).days <= BACK_DAYS:
            back.append(h)
        elif not any(x['code'] == code and x['new'] == h['new'] for x in hits):
            hits.append(h)
    last[code] = dict(co=c, price=num(r[8]), unit=t(r[7])); seen[(code, key(c))] = day

done = {(r['รหัส'], key(r['บริษัทใหม่']), r['lot']): r for r in reg}
for h in hits:
    d = done.get((h['code'], key(h['new']), h['lot']))
    h['state'] = 'new' if d is None else 'sent' if d['ส่งแล้ว'] else 'drafted'
if '--json' in args:
    print(json.dumps(dict(hits=hits, unknown=unknown), ensure_ascii=False)); sys.exit(0)
if want - {t(r[29]) for r in rows}:
    print('✗ ไม่พบในชีทเบิก: ' + ', '.join(sorted(want - {t(r[29]) for r in rows}))); sys.exit(1)

todo = [h for h in hits if h['state'] != 'sent']
print(f"ตรวจ {'ใบ ' + ', '.join(sorted(want)) if want else 'ทุกใบตั้งแต่ ' + be(SINCE)} · เปลี่ยนบริษัท {len(hits)} รายการ · ยังไม่ส่ง {len(todo)}")
if todo:
    print('\nร่างไลน์พี่โบว์:\nฝากพี่ปรับ code ยาใน HosXP ยาเปลี่ยนบริษัทที่คลังเริ่มจ่าย lot ใหม่ออกแล้ว ตามรายการด้านล่างนี้ครับ')
    for i, h in enumerate(todo, 1):
        a, b = '-' if h['oldPrice'] is None else f"{h['oldPrice']:,g}", f"{h['price']:,g}"
        price = f"ราคา {b} /{h['unit']}" if h['oldPrice'] is None else f"ราคาเดิม {a} ใหม่ {b} /{h['unit']}" if h['unit'] == h['oldUnit'] else f"ราคาเดิม {a} /{h['oldUnit']} ใหม่ {b} /{h['unit']}"
        print(f"{i}. {h['name']} ({h['code']}) {h['old']} → {h['new']} {price} เริ่มจ่าย lot {h['lot']} วันที่ {h['day']} {h['dept']} ครับ")
for h in back: print(f"  … สลับกลับ (ไม่ร่าง) {h['code']} {h['name'][:30]} {h['old']} → {h['new']} lot {h['lot']} {h['receipt']}")
for u in unknown: print(f'  ⚠ ไม่รู้บริษัท: {u}')
if '--log' in args:
    add = [h for h in hits if h['state'] == 'new']
    if add:
        write_reg(reg + [dict(zip(HEAD, [be(dt.date.today()), h['receipt'], h['code'], h['name'], h['old'], h['new'], h['lot'], ''])) for h in add])
    print(f'✓ ลงทะเบียนร่าง {len(add)} แถว')
