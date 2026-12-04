# ด่านตรวจยอดปิดเดือน (user สั่ง 03/12/2569) — อ่านอย่างเดียว ไม่เขียนไฟล์ใด
# ใช้: python -B scripts/close-month-check.py --month พ.ย.69 --from 03/11/2569 --to 02/12/2569 [--register <ไฟล์สรุปยอดส่งบัญชี>] [--stock <สำเนา>]
#   --from/--to = วันที่เบิกแรก/สุดท้ายของงวด (รวมทั้งสองวัน)
# ตรวจ: 1 สมการ  2 ยกมา = คงคลังเดือนก่อน  3 ซื้อ  4 เบิก  5 คงคลัง  6 ยกไปเดือนใหม่  7 แบบรายงานพัสดุ
# ⛔ ขึ้นแม้ข้อเดียว = ห้ามส่งรายงาน/ห้าม import:ledger --commit · exit code 1
import argparse, csv, datetime, os, shutil, sys, tempfile, warnings
from collections import defaultdict

import openpyxl

sys.stdout.reconfigure(encoding='utf-8')
warnings.filterwarnings('ignore')
HOME = r'C:\Users\PRH0000484'
ACC = os.path.join(HOME, r'Desktop\ยอดคงคลัง\ยอดคงคลังส่งบัญชี')
MON = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.']
NON = 'เวชภัณฑ์มิใช่ยา'
EXCL = {'สนับสนุน', 'สนับสนุน2', 'บริจาค', 'บริจาค-ยกยอด', 'บริจาค-ซื้อยา', 'ยาโครงการ'}

ap = argparse.ArgumentParser()
ap.add_argument('--month', required=True)
ap.add_argument('--from', dest='d0', required=True)
ap.add_argument('--to', dest='d1', required=True)
ap.add_argument('--register')
ap.add_argument('--stock', default=os.path.join(HOME, r'OneDrive\ยอดคลังยา_69.xlsm'))
a = ap.parse_args()


def be(s):
    d, m, y = map(int, s.split('/'))
    return datetime.datetime(y - 543, m, d)


d0, d1 = be(a.d0), be(a.d1) + datetime.timedelta(days=1)
i, yy = MON.index(a.month[:-2]), int(a.month[-2:])
prev = f'{MON[i - 1]}{yy if i else yy - 1}'
bad = []


def check(ok, title, detail=''):
    print(('✓ ' if ok else '⛔ ') + title + (f' — {detail}' if detail else ''))
    if not ok:
        bad.append(title)


num = lambda x: float(x) if isinstance(x, (int, float)) and not isinstance(x, bool) else 0.0
same = lambda x, y: abs(x - y) < 0.005
B = lambda x: f'{x:,.2f}'

tmp = os.path.join(tempfile.gettempdir(), 'close_month_check.xlsm')
shutil.copyfile(a.stock, tmp)
wb = openpyxl.load_workbook(tmp, data_only=True, read_only=True)
COL = {c: k for k, c in enumerate('A B C D E F G H I J K L M N O P Q R S T U V W X Y Z AA AB AC AD AE AF AG AH AI AJ AK'.split())}


def load(sn):
    rows, foot = [], {}
    for n, v in enumerate(wb[sn].iter_rows(min_row=2, max_col=37, values_only=True), 2):
        v = list(v) + [None] * (37 - len(v))
        if v[COL['F']] is not None:
            rows.append((n, v))
        else:
            t = str(v[COL['X']] or '')
            if t.startswith('ยอด ยา นำไปใช้'):
                foot['ยา'] = v
            elif t.startswith('ยอด เวชภัณฑ์มิใช่ยา นำไปใช้'):
                foot['มิใช่ยา'] = v
    return rows, foot


for sn in (f'Master_{a.month}', f'Master_{prev}', 'Master'):
    if sn not in wb.sheetnames:
        sys.exit(f'⛔ ไม่มีชีท {sn}')
cur, cf = load(f'Master_{a.month}')
old, of = load(f'Master_{prev}')
now, nf = load('Master')
g = lambda v, c: v[COL[c]]
kind = lambda v: 'มิใช่ยา' if g(v, 'G') == NON else 'ยา'
acct = lambda v: g(v, 'G') != 'Herb_สสจ' and g(v, 'M') not in EXCL


def tot(rows, c):
    out = {'ยา': 0.0, 'มิใช่ยา': 0.0}
    for _, v in rows:
        if acct(v):
            out[kind(v)] += num(g(v, c))
    return out


AC, AA, Z, AB = (tot(cur, c) for c in ('AC', 'AA', 'Z', 'AB'))
oAB, nAC, nAB = tot(old, 'AB'), tot(now, 'AC'), tot(now, 'AB')
print(f'=== {a.month} งวด {a.d0}–{a.d1} เทียบ {prev} ===')
for k in ('ยา', 'มิใช่ยา'):
    check(same(AC[k] + AA[k] - Z[k], AB[k]), f'1 สมการ {k}', f'ยกมา {B(AC[k])} + ซื้อ {B(AA[k])} − เบิก {B(Z[k])} = คงคลัง {B(AB[k])}')
    fv = cf[k]
    check(all(same(num(g(fv, c)), t[k]) for c, t in (('AC', AC), ('AA', AA), ('Z', Z), ('AB', AB))), f'1 รวมรายแถว = แถว "นำไปใช้เดือนถัดไป" {k}')
    check(same(AC[k], oAB[k]), f'2 ยกมา {a.month} = คงคลัง {prev} {k}', f'{B(AC[k])} / {B(oAB[k])}')
    check(same(nAC[k], AB[k]), f'6 ยกมาใน Master เดือนใหม่ = คงคลัง {a.month} {k}', f'{B(nAC[k])} / {B(AB[k])}')

key = lambda v: (str(g(v, 'F')), str(g(v, 'K')), str(g(v, 'R')), round(num(g(v, 'J')), 4))


def by(rows, c):
    d = defaultdict(float)
    for _, v in rows:
        d[key(v)] += num(g(v, c))
    return d


def cmpkey(x, y):
    return [(k, x.get(k, 0), y.get(k, 0)) for k in sorted(set(x) | set(y)) if not same(x.get(k, 0), y.get(k, 0))]


def diff_show(title, d, hard=True):
    check(not d, title, f'ต่าง {len(d)}' if d else '') if hard else print(('✓ ' if not d else '⚠ ') + title + (f' — ต่าง {len(d)} (อ่านทีละแถว)' if d else ''))
    for k, x, y in d[:15]:
        print(f'     {k[0]} lot {k[1]} บิล {k[2]} ราคา {k[3]}: {x:,.2f} / {y:,.2f}')


diff_show(f'2 ยกมารายแถว (รหัส+lot+บิล+ราคา) มูลค่า AC = AB {prev}', cmpkey(by(cur, 'AC'), by(old, 'AB')), hard=False)
diff_show(f'6 จำนวนยกไป N เดือนใหม่ = U {a.month}', cmpkey(by(now, 'N'), by([x for x in cur], 'U')), hard=False)

# 3 ซื้อ
bills, reg = defaultdict(float), None
for n, v in cur:
    if g(v, 'B') == 'ส่งแล้ว' and num(g(v, 'AA')):
        bills[str(g(v, 'R')).strip()] += num(g(v, 'AA'))
buy = AA['ยา'] + AA['มิใช่ยา']
check(same(sum(bills.values()), buy), '3 ซื้อ = ผลรวมบิลที่ B = ส่งแล้ว', f'{len(bills)} บิล {B(buy)}')
wrong = [(n, g(v, 'F'), g(v, 'H'), num(g(v, 'AA')), num(g(v, 'P')) * num(g(v, 'J'))) for n, v in cur
         if num(g(v, 'AA')) and abs(num(g(v, 'AA')) - num(g(v, 'P')) * num(g(v, 'J'))) > 0.05]
print(('✓ ' if not wrong else '⚠ ') + '3 มูลค่าซื้อรายแถว = จำนวนรับ × ราคา' + (f' — ต่าง {len(wrong)} {wrong[:5]}' if wrong else ''))
p = os.path.join(ACC, '_ทะเบียนบิลส่งบัญชี.csv')
R = list(csv.DictReader(open(p, encoding='utf-8-sig')))
mc = [c for c in R[0] if 'เดือน' in c][0]
vc = [c for c in R[0] if 'มูลค่า' in c][0]
s = sum(float(str(r[vc]).replace(',', '') or 0) for r in R if a.month in r[mc])
check(same(s, buy), '3 ซื้อ = _ทะเบียนบิลส่งบัญชี.csv', f'{B(s)} / {B(buy)}')
if a.register:
    import subprocess
    out = subprocess.run([sys.executable, '-B', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'close-month-notice.py'), '--month', a.month, '--register', a.register, '--stock', tmp],
                         capture_output=True, encoding='utf-8', errors='replace', env={**os.environ, 'PYTHONIOENCODING': 'utf-8'})
    warn = [x.strip() for x in out.stdout.splitlines() if x.strip().startswith('⛔')]
    check(out.returncode == 0 and not warn, '3 ซื้อ = ไฟล์ทะเบียนจัดซื้อ (เทียบรายบิลด้วย close-month-notice)', ' · '.join(warn) or out.stderr[-200:])
else:
    print('… 3 ยังไม่ได้เทียบไฟล์สรุปยอดส่งบัญชีของจัดซื้อ — ใส่ --register')

# 4 เบิก: รวมจากชีทเบิกใหม่ทั้งงวด ไม่เชื่อสูตร T
use = defaultdict(float)
raw = 0.0
for r in wb[wb.sheetnames[0]].iter_rows(min_row=7, max_col=20, values_only=True):
    if r[4] is None or not isinstance(r[1], datetime.datetime) or not (d0 <= r[1] < d1) or 'บันทึกเท่านั้น' in str(r[11]):
        continue
    use[(str(r[4]), str(r[9]), round(num(r[8]), 4), str(r[11]))] += num(r[13])
T = defaultdict(float)
for _, v in cur:
    T[(str(g(v, 'F')), str(g(v, 'K')), round(num(g(v, 'J')), 4), str(g(v, 'M')))] += num(g(v, 'T'))
miss = [(k, use.get(k, 0), T.get(k, 0)) for k in sorted(set(use) | set(T)) if abs(use.get(k, 0) - T.get(k, 0)) > 0.005]
# lot ที่ย้ายไปงวดถัดไปตามทะเบียนจัดซื้อ — ยอดเบิกในงวดนี้ไปนับใน T ของ Master เดือนถัดไป (สูตร T แถวนั้น +จำนวน)
MOVED = {('พ.ย.69', '1570025', '1174', 110.0, 'ซื้อยา', 5.0): 'ย้ายไป ธ.ค.69 (user 04/12/2569) — เบิก 02/12 นับใน T ของ Master ธ.ค. (+5)'}
for k, u, t in list(miss):
    why = MOVED.get((a.month, *k, round(u - t, 4)))
    if why:
        miss.remove((k, u, t))
        print(f'… 4 ยกเว้น {k}: ชีทเบิก {u:,.2f} / T {t:,.2f} — {why}')
check(not miss,'4 จำนวนเบิกจากชีทเบิก = T ใน snapshot (รหัส+lot+ราคา+ชนิดรายการ)', f'ต่าง {len(miss)}' if miss else f'{len(use):,} คู่')
for k, x, y in miss[:20]:
    print(f'     {k}: ชีทเบิก {x:,.2f} / T {y:,.2f}')
zz = [(n, g(v, 'F'), g(v, 'H'), g(v, 'M'), num(g(v, 'Z')), num(g(v, 'T')) * num(g(v, 'J'))) for n, v in cur
      if acct(v) and abs(num(g(v, 'Z')) - num(g(v, 'T')) * num(g(v, 'J'))) > 0.05]
print(('✓ ' if not zz else '⚠ ') + '4 มูลค่าเบิกรายแถว Z = T × ราคา' + (f' — ต่าง {len(zz)} (อ่านทีละแถว)' if zz else ''))
for z in zz[:15]:
    print('     ', z)

# 5 คงคลัง
neg = [(n, g(v, 'F'), g(v, 'H'), num(g(v, 'U'))) for n, v in cur if num(g(v, 'U')) < 0]
check(not neg, '5 ไม่มีคงเหลือติดลบ', str(neg[:5]) if neg else '')
qq = [(n, g(v, 'F'), g(v, 'M'), num(g(v, 'S')), num(g(v, 'T')), num(g(v, 'U'))) for n, v in cur if abs(num(g(v, 'S')) - num(g(v, 'T')) - num(g(v, 'U'))) > 0.005]
check(not qq, '5 จำนวน S − T = U ทุกแถว', str(qq[:5]) if qq else '')
vv = [(n, g(v, 'F'), g(v, 'H'), g(v, 'M'), g(v, 'B'), num(g(v, 'AB')), num(g(v, 'U')) * num(g(v, 'J'))) for n, v in cur
      if acct(v) and g(v, 'B') != 'ยังไม่ได้ส่ง' and abs(num(g(v, 'AB')) - num(g(v, 'U')) * num(g(v, 'J'))) > 0.05]
print(('✓ ' if not vv else '⚠ ') + '5 มูลค่าคงคลัง AB = คงเหลือ × ราคา (เว้นบิลยังไม่ส่งบัญชี)' + (f' — ต่าง {len(vv)} (อ่านทีละแถว)' if vv else ''))
for z in vv[:15]:
    print('     ', z)

# 7 แบบรายงานพัสดุ เดือนนี้ + เดือนก่อน
def report(mon):
    f = os.path.join(ACC, f'แบบรายงานผลการตรวจสอบพัสดุ_{mon}.xlsx')
    if not os.path.exists(f):
        return None
    out = {}
    for ws in openpyxl.load_workbook(f, data_only=False):
        s = dict(G=0.0, J=0.0, M=0.0)
        for r in range(9, ws.max_row + 1):
            if str(ws[f'B{r}'].value or '').startswith('ยอดรวมสุทธิ'):
                break
            for c in s:
                s[c] += num(ws[f'{c}{r}'].value)
        s['O'] = s['G'] + s['J'] - s['M']
        out['มิใช่ยา' if 'มิใช่' in ws.title else 'ยา'] = s
    return out


rn, rp = report(a.month), report(prev)
check(rn is not None, f'7 มีไฟล์แบบรายงานพัสดุ {a.month}')
for k in ('ยา', 'มิใช่ยา'):
    if rn:
        x = rn[k]
        check(same(x['G'], AC[k]) and same(x['J'], AA[k]) and same(x['M'], Z[k]) and same(x['O'], AB[k]), f'7 แบบรายงานพัสดุ {k} = snapshot', f"{B(x['G'])} + {B(x['J'])} − {B(x['M'])} = {B(x['O'])}")
    if rn and rp:
        check(same(rn[k]['G'], rp[k]['O']), f'7 ยกมาในแบบ {a.month} = คงเหลือในแบบ {prev} {k}', f"{B(rn[k]['G'])} / {B(rp[k]['O'])}")
print(f'\n{"⛔ ไม่ผ่าน " + str(len(bad)) + " ข้อ: " + " · ".join(bad) if bad else "✅ ผ่านทุกด่าน (อ่านข้อ ⚠ ประกอบ)"}')
sys.exit(1 if bad else 0)
