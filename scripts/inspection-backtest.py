"""ตัววัดผลสคริปต์ลงตรวจรับ (RSI ข้อ 1–2 ตามนิยาม 9arm: เป้าเป็นตัวเลข + ตัวตรวจอัตโนมัติ · docs/reference-9arm-live-ai-rsi.md)
เล่นซ้ำรอบตรวจรับเก่าทุกรอบใน _ดัชนีบิล.csv ผ่าน build() ของ inspection-entry.py — เฉลย = แถว/ชื่อรูป/แถวดัชนีที่ลงไว้จริง
  python -B scripts/inspection-backtest.py [--only 2569-12-09] [--no-history] [--note "ลองอะไร"]
อ่านอย่างเดียว: สำเนาไฟล์ Excel 2 ไฟล์ไป temp · รูปเป็นไฟล์ว่างใน temp · ไม่แตะ DB/ไฟล์จริง/โฟลเดอร์พัก
คะแนน: รอบผ่าน (แถว รหัส+lot+บิล · ชื่อรูปปลายทาง · แถวดัชนี 11 ช่องแรก ตรงเฉลยทั้งหมด) · แถวตรง · ช่องกรอกเอง
  ช่องกรอกเอง = short/codes ที่สคริปต์หาเองไม่ได้ (ต้องหยุดถามคน) — ยิ่งน้อยยิ่งดี
  ชื่อย่อในชื่อรูปเฉลยที่เป็น "ชื่อที่เคยใช้" ใน _ชื่อย่อบริษัท.csv นับเป็นชื่อมาตรฐาน (ตัววัดเปลี่ยน 09/12/2569 ตอนตั้งตาราง
  — เฉลยเก่าสะกดไม่คงที่ ไม่ใช่สคริปต์ผิด) · รายงานแยกจำนวน "ชื่อย่อเฉลยนับตามตาราง" ทุกครั้ง ไม่ซ่อน
ประวัติคะแนน: HISTORY (1 แถว/ครั้ง) · ผลแย่กว่าครั้งที่ดีที่สุด = exit 1 (loop ใช้ตัดสินว่าทิ้งการแก้นั้น)
"""
import csv, datetime, importlib.util, os, re, shutil, subprocess, sys, tempfile
from collections import Counter

sys.stdout.reconfigure(encoding='utf-8')
HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('inspection_entry', os.path.join(HERE, 'inspection-entry.py'))
ie = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ie)
from bill_handover import arg  # noqa: E402

HISTORY = r'C:\Users\PRH0000484\Desktop\ยอดคงคลัง\RSI\ตรวจรับ_backtest.csv'
REPORT = r'C:\Users\PRH0000484\Desktop\ยอดคงคลัง\RSI\ตรวจรับ_backtest_ล่าสุด.txt'
TRIED = r'C:\Users\PRH0000484\Desktop\ยอดคงคลัง\RSI\ตรวจรับ_ลองแล้ว.md'   # เหตุผลว่าลองอะไรแล้วได้/ไม่ได้ — อ่านก่อนแก้ จดหลังรัน (22/12/2569)
NAME = re.compile(r'^\d{4}-\d{2}-\d{2}_[^_]+_([^_]+)_([^_]+)_รูปตรวจรับ(\d*)$')   # แบบปัจจุบัน 5 ส่วน (label ห้ามมี _)
COLS = ['วันที่รับ', 'เลขที่บิล', 'บริษัท', 'รหัส', 'รายการยา', 'Lot', 'Exp', 'จำนวน', 'หน่วย', 'ประเภท', 'เอกสาร']


def norm(v):
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return str(v if v is not None else '').strip()


def round_date(r):
    m = re.search(r'ตรวจรับ (\d+)/(\d+)/(\d+)', r['หมายเหตุ'])
    if m:
        d, mo, y = map(int, m.groups())
        return datetime.date(y - 543, mo, d)
    return None


def before(r, day):
    """แถวนี้มีอยู่ในดัชนีแล้วก่อนรอบ day ไหม (ใช้ทำดัชนี ณ วันนั้น — กันสคริปต์เห็นเฉลยของรอบตัวเอง)
    เอกสารอื่น (บิล/COA ลงตอนรับของ) = วันรับ ≤ day"""
    insp = r['เอกสาร'].strip() == 'รูปตรวจรับ'
    rd = round_date(r) if insp else None
    if rd:
        return rd < day
    try:
        got = ie.parse_th(r['วันที่รับ'])
    except Exception:
        return not insp
    return got < day if insp else got <= day


def std_name(r, table):
    """ชื่อรูปเฉลย → ชื่อที่ชื่อย่อเป็นชื่อมาตรฐานตามตาราง (ชื่อย่อเป็นชื่อที่เคยใช้ของบริษัทนั้น) · ไม่เปลี่ยน = คืนชื่อเดิม"""
    bn = os.path.basename(r['ไฟล์รูป'])
    stem, ext = os.path.splitext(bn)
    m = NAME.match(stem)
    std, alias = table
    comp = r['บริษัท'].strip()
    if m and comp in std and m.group(1) in alias.get(comp, ()):
        return stem[:m.start(1)] + std[comp] + stem[m.end(1):] + ext
    return bn


def replay(day, truth, rows, fields, recv, stock, tmp, table):
    """เล่นรอบเดียว → dict ผล"""
    res = {'day': day, 'manual': 0, 'later': 0, 'skipped': 0, 'alias': 0}
    by_photo = {}
    for r in truth:
        by_photo.setdefault(os.path.basename(r['ไฟล์รูป']), []).append(r)
    photos, kept = [], []
    for bn, rs in by_photo.items():
        m = NAME.match(os.path.splitext(bn)[0])
        if not m:   # ชื่อแบบเก่า (มี _ เกิน/ต่อท้าย) — ตัดรูปนี้ออกจากเฉลย แถวของมันจะกลายเป็น "ไม่มีรูปครอบ"
            res['skipped'] += 1
            continue
        kept += rs
        photos.append({'photo': bn, 'bill': rs[0]['เลขที่บิล'].strip(), 'label': m.group(2), 'seq': m.group(3),
                       '_short': m.group(1), '_codes': sorted({x['รหัส'].strip() for x in rs})})
    truth = kept
    res['truth'] = len({(r['รหัส'].strip(), r['Lot'].strip(), r['เลขที่บิล'].strip()) for r in truth})
    if not photos:
        res.update(status='เฉลยใช้ไม่ได้', why=f'ชื่อรูปแบบเก่าทุกรูป ({res["skipped"]} รูป)')
        return res
    rdir = os.path.join(tmp, day.isoformat())
    inbox, dest = os.path.join(rdir, 'inbox'), os.path.join(rdir, 'dest')
    os.makedirs(inbox)
    os.makedirs(dest)
    for p in photos:
        open(os.path.join(inbox, p['photo']), 'wb').close()
    idx = os.path.join(rdir, 'index.csv')
    with open(idx, 'w', encoding='utf-8-sig', newline='') as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        w.writerows(r for r in rows if before(r, day))

    inp = {'date': ie.short(day), 'photos': [{k: v for k, v in p.items() if not k.startswith('_')} for p in photos]}
    for _ in range(2 * len(photos) + 1):
        try:
            out = ie.build(inp, day, recv, stock, idx, inbox, dest, allow_partial=True, replay=True, shorts=table[0])
            break
        except ie.Stop as e:
            msg = str(e)
            p = next((x for x in inp['photos'] if msg.startswith(x['photo'] + ':')), None)
            src = next((x for x in photos if p and x['photo'] == p['photo']), None)
            if src and 'ไม่รู้ชื่อย่อบริษัท' in msg and 'short' not in p:
                p['short'] = src['_short']
            elif src and 'มีหลายยา' in msg and 'codes' not in p:
                p['codes'] = src['_codes']
            else:
                res.update(status='STOP', why=msg[:200])
                return res
            res['manual'] += 1
    else:
        res.update(status='STOP', why='วนถามช่องกรอกเองเกินจำนวนรูป')
        return res

    res['later'] = len(out['missing'])
    want = {(r['รหัส'].strip(), r['Lot'].strip(), r['เลขที่บิล'].strip()) for r in truth}
    got = {(t['code'], t['lot'], t['bill']) for t in out['targets']}
    res['rows_ok'] = len(want & got)
    wn = sorted(std_name(r, table) for r in truth)
    res['alias'] = len({os.path.basename(r['ไฟล์รูป']) for r in truth if std_name(r, table) != os.path.basename(r['ไฟล์รูป'])})
    gn = sorted(os.path.basename(p['dst']) for p in out['photos'] for _ in p['rows'])
    wi = Counter(tuple(norm(r[c]) for c in COLS) for r in truth)
    gi = Counter(tuple(norm(v) for v in x[:11]) for x in out['index_rows'])
    bad = []
    if want != got:
        bad.append(f'แถว ขาด {sorted(want - got)[:3]} เกิน {sorted(got - want)[:3]}')
    if wn != gn:
        bad.append(f'ชื่อรูป ขาด {sorted(set(wn) - set(gn))[:2]} เกิน {sorted(set(gn) - set(wn))[:2]}')
    if wi != gi:
        d1, d2 = sorted((wi - gi).elements()), sorted((gi - wi).elements())
        diff = [f'{COLS[j]}: {a[j]!r}→{b[j]!r}' for a, b in zip(d1, d2) for j in range(11) if a[j] != b[j]]
        bad.append(f'ดัชนีต่าง {len(d1)} แถว ' + ('; '.join(diff[:3]) if diff else f'ขาด {d1[:1]} เกิน {d2[:1]}'))
    res.update(status='ผ่าน' if not bad else 'ไม่ตรง', why=' | '.join(bad))
    return res


def git_rev():
    try:
        sha = subprocess.run(['git', 'rev-parse', '--short', 'HEAD'], cwd=HERE, capture_output=True, text=True).stdout.strip()
        dirty = subprocess.run(['git', 'status', '--porcelain', '--', 'scripts/inspection-entry.py'], cwd=os.path.dirname(HERE),
                               capture_output=True, text=True).stdout.strip()
        return sha + ('+แก้ค้าง' if dirty else '')
    except OSError:
        return '?'


def main():
    only = arg('--only')
    tmp = tempfile.mkdtemp(prefix='inspection-backtest-')
    try:
        src = {}
        for key, path in (('recv', ie.RECV), ('stock', ie.STOCK)):
            src[key] = os.path.join(tmp, os.path.basename(path))
            shutil.copy2(path, src[key])
        recv, stock, table = ie.read_recv(src['recv']), ie.read_stock(src['stock']), ie.short_table()
        with open(ie.INDEX, encoding='utf-8-sig', newline='') as f:
            rd = csv.DictReader(f)
            fields, rows = rd.fieldnames, list(rd)
        rounds = {}
        for r in rows:
            day = round_date(r) if r['เอกสาร'].strip() == 'รูปตรวจรับ' else None
            if day:
                rounds.setdefault(day, []).append(r)
        results = [replay(day, rounds[day], rows, fields, recv, stock, tmp, table)
                   for day in sorted(rounds) if not only or day.isoformat() == only]
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    usable = [r for r in results if r['status'] != 'เฉลยใช้ไม่ได้']
    passed = sum(r['status'] == 'ผ่าน' for r in usable)
    rows_t = sum(r['truth'] for r in usable)
    rows_ok = sum(r.get('rows_ok', 0) for r in usable)
    manual = sum(r['manual'] for r in usable)
    alias = sum(r['alias'] for r in usable)
    lines = [f'backtest ลงตรวจรับ {datetime.datetime.now():%d/%m/%Y %H:%M} · โค้ด {git_rev()}',
             f'รอบผ่าน {passed}/{len(usable)} · แถวตรง {rows_ok}/{rows_t} · ช่องกรอกเอง {manual}'
             + (f' · เฉลยใช้ไม่ได้ {len(results) - len(usable)} รอบ' if len(results) != len(usable) else '')
             + (f' · ชื่อย่อเฉลยนับตามตาราง {alias} รูป' if alias else ''), '']
    for r in results:
        extra = ''.join(f' · {t} {r[x]}' for x, t in (('manual', 'กรอกเอง'), ('later', 'แถวไม่มีรูปครอบ'), ('skipped', 'รูปชื่อแบบเก่าข้าม'),
                                                       ('alias', 'ชื่อย่อเฉลยนับตามตาราง')) if r[x])
        lines.append(f'{r["day"]:%d/%m/}{r["day"].year + 543} {r["status"]:<6} {r.get("rows_ok", 0)}/{r["truth"]} แถว{extra}'
                     + (f'\n    {r["why"]}' if r.get('why') else ''))
    text = '\n'.join(lines)
    print(text)
    if only or '--no-history' in sys.argv:
        return 0
    os.makedirs(os.path.dirname(HISTORY), exist_ok=True)
    with open(REPORT, 'w', encoding='utf-8-sig') as f:
        f.write(text + '\n')
    prev = []
    if os.path.exists(HISTORY):
        with open(HISTORY, encoding='utf-8-sig', newline='') as f:
            prev = list(csv.DictReader(f))
    score = (passed, rows_ok, -manual)
    best = max(((int(p['รอบผ่าน']), int(p['แถวตรง']), -int(p['ช่องกรอกเอง'])) for p in prev), default=None)
    new = not os.path.exists(HISTORY)
    with open(HISTORY, 'a', encoding='utf-8-sig', newline='') as f:
        w = csv.writer(f, lineterminator='\r\n')
        if new:
            w.writerow(['เวลา', 'โค้ด', 'รอบผ่าน', 'รอบทั้งหมด', 'แถวตรง', 'แถวทั้งหมด', 'ช่องกรอกเอง', 'หมายเหตุ'])
        w.writerow([f'{datetime.datetime.now():%Y-%m-%d %H:%M}', git_rev(), passed, len(usable), rows_ok, rows_t, manual, arg('--note') or ''])
    if best is None:
        print('\nบันทึกคะแนนแรก →', HISTORY)
    elif score < best:
        print(f'\n⛔ แย่กว่าครั้งที่ดีที่สุด {best} → ทิ้งการแก้ครั้งนี้ แล้วจดลงหมวด ❌ ใน {TRIED}')
        return 1
    else:
        print(f'\n{"ดีขึ้น" if score > best else "เท่าเดิม"} (ดีสุดเดิม รอบผ่าน {best[0]} · แถวตรง {best[1]} · กรอกเอง {-best[2]})')
        print(f'รอบนี้แก้โค้ด หรือมีรอบไม่ผ่านใหม่ → จดเหตุผลลง {TRIED}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
