"""ใบเบิกห้องยาที่มียาฝาก → ใบแยก 2 แผ่น (จัดวันนี้ / ยาฝาก) × 2 ฉบับ (คลังเรียง log · พี่เก๋/พี่เจี๊ยบเรียงตามใบเบิก) = 4 PDF

    python -B deposit_split.py --receipt บย.70/0157 --date 21.12.69 --out <scratchpad>\\split
        --deposit "9938:10,9949:800,9964:120"      แถวชีทเบิก:จำนวนที่ฝาก (ครบทุกแถวที่หมายเหตุขึ้นต้น ฝากยา)
        [--extra "<ค่าเดียวกับ -Extra ของ dispense-pdf.ps1>"]   ขึ้นเฉพาะใบจัดวันนี้
        [--commit]   วางไฟล์จริง + ลง _สถานะพิมพ์.csv (ใช้ PDF ที่ทำและดูภาพแล้วใน --out ไม่ทำใหม่)

ไม่ใส่ --commit = ทำ PDF ใน --out + ตรวจเส้นตาราง + ภาพ png อย่างเดียว · อ่านชีทจากสำเนา ไม่แตะไฟล์จริง
"""
import argparse, csv, datetime as dt, filecmp, io, os, re, shutil, subprocess, sys
import openpyxl

sys.stdout.reconfigure(encoding='utf-8')
sys.stderr.reconfigure(encoding='utf-8')
REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..', '..'))
HOME = os.path.expanduser('~')
PDF_DIR = os.path.join(HOME, 'Desktop', 'รวมเบิกยา', 'PDF')
USE_DIR = os.path.join(HOME, 'Desktop', 'ยอดคงคลัง', 'ใช้')
ROOMS = {'ห้องยา1': ('ห้องยา_1', 'เบิกยา ชั้น1', 'พี่เก๋', 'ห้องยา 1 พี่เก๋'),
         'ห้องยาG': ('ห้องยา_G', 'เบิกยา ชั้นG', 'พี่เจี๊ยบ', 'ห้องยาG พี่เจี๊ยบ')}

p = argparse.ArgumentParser()
p.add_argument('--receipt', required=True)
p.add_argument('--date', required=True, help='ว.ด.ปป ในชื่อไฟล์ เช่น 21.12.69')
p.add_argument('--deposit', required=True)
p.add_argument('--out', required=True)
p.add_argument('--extra', default='')
p.add_argument('--stock', default=os.path.join(HOME, 'OneDrive', 'ยอดคลังยา_69.xlsm'))
p.add_argument('--commit', action='store_true')
a = p.parse_args()
out = os.path.abspath(a.out)
os.makedirs(out, exist_ok=True)
num = lambda x: f'{float(x):.15g}'
dep = {int(k): float(v) for k, v in (x.split(':') for x in a.deposit.split(','))}

stock = os.path.join(out, 'stock.xlsm')
if not a.commit:
    shutil.copy2(a.stock, stock)
ws = openpyxl.load_workbook(stock, read_only=True, data_only=True)['เบิก ']
R = {}
for i, r in enumerate(ws.iter_rows(min_row=7, max_col=30, values_only=True), 7):
    if r[29] == a.receipt:
        R[i] = dict(code=r[4], lot=r[9], qty=float(r[13]), dept=r[15], note=str(r[16] or ''))
if not R:
    sys.exit(f'✗ ไม่พบแถวของ {a.receipt} ในชีทเบิก')
depts = {v['dept'] for v in R.values()}
if len(depts) != 1 or not depts <= set(ROOMS):
    sys.exit(f'✗ ใช้ได้เฉพาะใบห้องยา1/ห้องยาG — ใบนี้คือ {depts}')
noted = {i for i, v in R.items() if 'ฝากยา' in v['note']}
if noted != set(dep):
    sys.exit(f'✗ แถวที่หมายเหตุเขียน ฝากยา {sorted(noted)} ไม่ตรงกับ --deposit {sorted(dep)}')
bad = [i for i, q in dep.items() if not 0 < q <= R[i]['qty']]
if bad:
    sys.exit(f'✗ จำนวนฝากต้องมากกว่า 0 และไม่เกินจำนวนที่เบิก: แถว {bad}')

part = [i for i in dep if dep[i] < R[i]['qty']]          # ฝากบางส่วน = ขึ้นทั้ง 2 แผ่น
today = [i for i in R if i not in dep or i in part]
later = [i for i in R if i in dep]


def today_note(i):
    rest = [s for s in R[i]['note'].split(' · ') if not re.match(r'(ฝากยา|จัดไป)', s)]
    return ' · '.join([f"จัดวันนี้ {num(R[i]['qty'] - dep[i])} (อีก {num(dep[i])} อยู่ใบยาฝาก)"] + rest)


set_today = ' ; '.join(f"{i}|{num(R[i]['qty'] - dep[i])}|{today_note(i)}" for i in part)
set_later = ' ; '.join(f'{i}|{num(dep[i])}|' for i in part)
s1, s2 = sum(R[i]['qty'] - dep.get(i, 0) for i in today), sum(dep.values())
total = sum(v['qty'] for v in R.values())
assert abs(s1 + s2 - total) < 1e-6
print(f'{a.receipt}: จัดวันนี้ {len(today)} แถว รวม {num(s1)} + ยาฝาก {len(later)} แถว รวม {num(s2)} = {num(total)} เท่าใบเดิม')

dept = depts.pop()
folder, use, who, who_title = ROOMS[dept]
jobs = []
for kind, label, rows, sq, extra in (('ใบจัดวันนี้', 'จัดวันนี้', today, set_today, a.extra), ('ใบยาฝาก', 'ยาฝาก', later, set_later, '')):
    jobs.append((f'{dept} {kind}_{a.date}.pdf', f'{dept} {label}', True, rows, sq, extra, os.path.join(PDF_DIR, folder)))
    jobs.append((f'{dept} {kind} {who}_{a.date}.pdf', f'{who_title} {label}', False, rows, sq, extra, os.path.join(USE_DIR, use)))

if not a.commit:
    for name, title, sort, rows, sq, extra, _ in jobs:
        pdf, log = os.path.join(out, name), os.path.join(out, name[:-4] + '.log')
        if os.path.exists(pdf):
            os.remove(pdf)
        sig = ' ; '.join(f"{R[i]['code']}|{R[i]['lot']}|{num(R[i]['qty'])}|{R[i]['dept']}" for i in rows)
        cmd = ['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', os.path.join(REPO, 'scripts', 'dispense-pdf.ps1'),
               '-StockPath', stock, '-LogPath', log, '-Out', pdf, '-Rows', ','.join(map(str, rows)), '-Sig', sig, '-Title', title]
        cmd += (['-SetQty', sq] if sq else []) + (['-Extra', extra] if extra else []) + (['-SortLog'] if sort else [])
        subprocess.run(cmd, capture_output=True)
        text = open(log, encoding='utf-8-sig').read()
        if 'ERROR' in text or not os.path.exists(pdf):
            sys.exit(f'✗ {name}\n' + '\n'.join(l for l in text.splitlines() if 'ERROR' in l))
    r = subprocess.run([sys.executable, '-B', os.path.join(REPO, 'scripts', 'pdf-table-check.py'), *(os.path.join(out, j[0]) for j in jobs),
                        '--png', os.path.join(out, 'png')], env={**os.environ, 'PYTHONUTF8': '1'})
    print(f'ดูภาพใน {os.path.join(out, "png")} ทุกหน้า แล้วรันซ้ำด้วย --commit' if r.returncode == 0 else '✗ ตารางไม่ผ่าน ห้ามเข้าคิวพิมพ์')
    sys.exit(r.returncode)

dst = [os.path.join(j[6], j[0]) for j in jobs]
exist = [d for d in dst if os.path.exists(d)]
if exist:
    sys.exit('✗ มีไฟล์อยู่แล้ว ไม่ทับ:\n' + '\n'.join(exist))
for j, d in zip(jobs, dst):
    shutil.copy2(os.path.join(out, j[0]), d)
    assert filecmp.cmp(os.path.join(out, j[0]), d, False)
now = dt.datetime.now()
stamp = f'{now:%d/%m}/{now.year + 543} {now:%H:%M}'
buf = io.StringIO(newline='')
csv.writer(buf, lineterminator='\r\n').writerows([stamp, os.path.relpath(d, PDF_DIR) if d.startswith(PDF_DIR + os.sep) else d, '', ''] for d in dst)
reg = os.path.join(PDF_DIR, '_สถานะพิมพ์.csv')
old = open(reg, 'rb').read()
with open(reg, 'ab') as f:
    f.write((b'' if old.endswith(b'\n') else b'\r\n') + buf.getvalue().encode('utf-8'))
print('✓ วาง 4 ไฟล์ + ลงทะเบียนพิมพ์แล้ว → รัน python scripts/print-queue.py')
