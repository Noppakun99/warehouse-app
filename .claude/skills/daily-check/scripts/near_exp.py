# ยาใกล้หมดอายุที่คาดว่าใช้ไม่ทัน แยกตามกลุ่ม (อ่านอย่างเดียว)
#   python -B .claude/skills/daily-check/scripts/near_exp.py [--days 200]
# คาดเหลือ = ของที่มีเรียงตามวันหมดอายุ − (เบิกเฉลี่ย 12 เดือน × เวลาถึงวันหมดอายุ)
# กลุ่มอยู่ในทะเบียน _กลุ่มยาใกล้หมดอายุ.csv (คนตัดสิน) — ยาที่ยังไม่มีกลุ่มขึ้น ✗ ให้จัดก่อน ห้ามเดา
import csv, datetime as dt, os, shutil, sys, tempfile, warnings
from collections import defaultdict
import openpyxl
warnings.filterwarnings('ignore'); sys.stdout.reconfigure(encoding='utf-8')
HOME = os.path.expanduser('~')
REG = os.path.join(HOME, 'Desktop', 'ยอดคงคลัง', 'รายการยาใกล้หมดอายุ_คลัง', '_กลุ่มยาใกล้หมดอายุ.csv')
NAME = {'1': 'ตามให้เบิก + ขอแพทย์ช่วยเลือกใช้เมื่อมีข้อบ่งใช้', '2': 'คืนบริษัทได้ — ไม่ต้องตาม เก็บไว้คืน',
        '3': 'ห้ามเร่งใช้ — ใช้ตามข้อบ่งใช้เท่านั้น', '4': 'ปล่อยหมดอายุได้ — ไม่ต้องตาม',
        '5': 'ยาสนับสนุน — กระจายให้หน่วยงาน/รพ.สต.'}
days = int(sys.argv[sys.argv.index('--days') + 1]) if '--days' in sys.argv else 200
num = lambda v: v if isinstance(v, (int, float)) else 0
tmp = os.path.join(tempfile.mkdtemp(), 'm.xlsm')
shutil.copy(os.path.join(HOME, 'OneDrive', 'ยอดคลังยา_69.xlsm'), tmp)
wb = openpyxl.load_workbook(tmp, read_only=True, data_only=True)
rate = {}
for r in wb['วิเคราะห์สั่งซื้อ'].iter_rows(min_row=4, values_only=True):
    if r[0] is not None:
        rate[(str(r[0]).strip(), str(r[3]).strip())] = sum(num(x) for x in r[4:16]) / 12
rows = wb['Master'].iter_rows(values_only=True); head = [str(c or '').strip() for c in next(rows)]
C = {k: head.index(k) for k in ('รหัสHosxp', 'รายการยา', 'หน่วย', 'ราคา/หน่วย', 'Lot Number', 'Exp', 'คงเหลือหลังจ่าย')}
lots = defaultdict(list)
for r in rows:
    if r[C['รหัสHosxp']] is not None and num(r[C['คงเหลือหลังจ่าย']]) > 0 and isinstance(r[C['Exp']], dt.datetime):
        lots[(str(r[C['รหัสHosxp']]).strip(), str(r[C['หน่วย']]).strip())].append(r)
wb.close(); shutil.rmtree(os.path.dirname(tmp), ignore_errors=True)
reg = {r['รหัส']: r for r in csv.DictReader(open(REG, encoding='utf-8-sig'))} if os.path.exists(REG) else {}
now = dt.datetime.combine(dt.date.today(), dt.time()); out = defaultdict(list)
for (code, unit), ls in lots.items():
    have = 0; gone = 0   # gone = ที่นับว่าหมดอายุไปแล้วใน lot ก่อนหน้า
    for r in sorted(ls, key=lambda r: r[C['Exp']]):
        left_days = (r[C['Exp']] - now).days
        if left_days > days: break
        q = r[C['คงเหลือหลังจ่าย']]; have += q
        left = min(q, have - gone - rate.get((code, unit), 0) * max(left_days, 0) / 30.4)
        if left < 0.5: continue
        gone += left
        e = r[C['Exp']]
        out[reg.get(code, {}).get('กลุ่ม', '?')].append((left_days, f"{code} {r[C['รายการยา']]} · lot {r[C['Lot Number']]} · exp {e.day}/{e.month}/{e.year + 543} (อีก {left_days} วัน) · มี {q:g} x {unit} · คาดเหลือ ~{left:.0f} (~{left * num(r[C['ราคา/หน่วย']]):,.0f} บาท)", reg.get(code, {}).get('ทำอะไร', '')))
for g in sorted(out, key=lambda g: (g != '?', g)):
    print(f"\n■ {'✗ ยังไม่จัดกลุ่ม — จัดก่อน (เกณฑ์ใน SKILL.md)' if g == '?' else f'กลุ่ม {g}: {NAME[g]}'}")
    for _, line, todo in sorted(out[g]): print('  •', line + (f'\n      → {todo}' if todo else ''))
if not out: print(f'✓ ไม่มียาที่คาดว่าใช้ไม่ทันใน {days} วัน')
