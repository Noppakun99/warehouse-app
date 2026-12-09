"""ลงตรวจรับจากรูปในโฟลเดอร์พัก รูปตรวจรับยา\\ ครบวงจร (RSI นำร่อง 09/12/2569 — เดิมทำมือ ~25 tool call ต่อรอบ)
ขั้น 1 plan  : python -B scripts/inspection-entry.py plan <input.json> [--workdir <dir>] [--allow-partial]
               เช็ค Excel ไม่เปิด/ไม่มีไฟล์ล็อก → สำเนา 2 ไฟล์ไป <workdir>\\orig + work → หาแถว รับยา/รับเข้า/Master
               → <workdir>\\plan.json + พรีวิว 1 บรรทัด/แถว + ชื่อรูปปลายทาง · ไม่แตะไฟล์จริง
ขั้น 2 apply : python -B scripts/inspection-entry.py apply <workdir>
               inspection-write.ps1 (ไฟล์รับยาก่อน แล้วยอดคลัง) → xlsm_verify.py --allow ทั้ง 2 ไฟล์ → cmp ไฟล์จริง = orig
               → วางกลับ + cmp → import:receive / import:master (dry-run ผ่าน → --commit → DB ตรงไฟล์)
               → ดัชนีบิล + ย้ายรูป (ก่อนเอกสารสรุป — photo_index() อ่านดัชนี)
               → inspection_ack.py --date (แถวในใบ = แถวการซื้อในแผนพอดี จึง --commit) → print-queue.py
               ด่านไหนไม่ผ่าน = หยุดทันที · สั่ง apply ซ้ำได้ ข้ามขั้นที่เสร็จแล้ว (<workdir>\\state.json)
input.json: {"date": "09/12/2569",            ← วันตรวจรับ = วันส่งรูป (memory inspection-date-is-photo-day)
  "photos": [{"photo": "S__57778289_0.jpg", "bill": "IV6964818", "label": "Amiodarone-inj", "note": "กล่อง + บิล",
              "short": "ภิญโญ", "codes": ["…"], "lots": ["…"], "seq": "2"}]}   ← 4 ช่องหลังใส่เมื่อจำเป็น
  short      = ชื่อย่อบริษัทในชื่อรูป (GPO ไม่ใช่ อภ) — ไม่ใส่ = หาจากชื่อรูปตรวจรับเก่าในดัชนีบิล ไม่เจอ = หยุด
  codes/lots = บิลหลายยาต้องระบุ (รูปแยกต่อยา) · seq "2" = รูปเสริมของแถวเดิม
  --allow-partial = แถวรอตรวจรับของบิลที่ไม่มีรูปครอบ ไม่ลง (รายงานไว้) — ไม่ใส่ = หยุด
ทดสอบ (ไม่แตะไฟล์จริง/DB): plan ... --src-recv <xlsm> --src-stock <xlsm> --inbox <dir> --index <csv> --dest <dir>
  ใส่ครบ 5 ตัว = แผนโหมดทดสอบ: apply ไม่วางกลับ · ไม่นำเข้า · ไม่ออกเอกสาร · ดัชนี/รูปเขียนลง path ที่ให้
"""
import csv, datetime, filecmp, io, json, os, re, shutil, subprocess, sys, tempfile, warnings
from collections import Counter

import openpyxl

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from bill_handover import arg, money, short  # noqa: E402

sys.stdout.reconfigure(encoding='utf-8')
warnings.filterwarnings('ignore')

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RECV = r'C:\Users\PRH0000484\OneDrive\รับจากการซื้อ_ยืม_ตุลา2567-2569.xlsm'
STOCK = r'C:\Users\PRH0000484\OneDrive\ยอดคลังยา_69.xlsm'
INBOX = r'C:\Users\PRH0000484\OneDrive\เอกสารคลังยา_รอลง\รูปตรวจรับยา'
INDEX = r'C:\Users\PRH0000484\Desktop\บิลยา_ตรวจรับ\_ดัชนีบิล.csv'
DEST_ROOT = r'C:\Users\PRH0000484\Desktop\บิลยา_ตรวจรับ'
MONTHS = ['', 'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.']
WAIT, DONE = 'รอตรวจรับ', 'ตรวจรับแล้ว'
BAD_NAME = re.compile(r'[\\/:*?"<>|_]')
PY = [sys.executable, '-B']
ENV = {**os.environ, 'PYTHONIOENCODING': 'utf-8'}


def stop(msg):
    print(f'\n⛔ STOP: {msg}')
    sys.exit(1)


def k(v):
    if v is None:
        return ''
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    return str(v).strip()


def th_or_text(v):
    return short(v.date()) if isinstance(v, datetime.datetime) else k(v)


def parse_th(s):
    d, m, y = (int(x) for x in s.strip().split('/'))
    return datetime.date(y - 543 if y > 2400 else y, m, d)


def excel_free(paths):
    out = subprocess.run(['tasklist', '/FI', 'IMAGENAME eq EXCEL.EXE', '/NH'], capture_output=True).stdout
    if b'EXCEL.EXE' in out.upper():
        stop('Excel เปิดอยู่ (EXCEL.EXE) — ให้ user Save + ปิด Excel ก่อน (ค้างไม่มีหน้าต่าง = End task เอง)')
    for p in paths:
        lock = os.path.join(os.path.dirname(p), '~$' + os.path.basename(p))
        if os.path.exists(lock):
            stop(f'มีไฟล์ล็อก {lock} — ไฟล์ยังเปิดอยู่')


def same_file(a, b):
    return os.path.exists(a) and os.path.exists(b) and filecmp.cmp(a, b, shallow=False)


def short_history(index_path):
    """{บริษัท: ชื่อย่อที่ใช้บ่อยสุด} จากชื่อรูปตรวจรับเก่า <วันรับ>_<บิล>_<ย่อ>_<ยา>_รูปตรวจรับ.jpg"""
    seen = {}
    with open(index_path, encoding='utf-8-sig', newline='') as f:
        for r in csv.DictReader(f):
            if r['เอกสาร'].strip() != 'รูปตรวจรับ':
                continue
            parts = os.path.splitext(os.path.basename(r['ไฟล์รูป']))[0].split('_')
            if len(parts) >= 5 and parts[-1].startswith('รูปตรวจรับ'):
                seen.setdefault(r['บริษัท'].strip(), Counter())[parts[-3]] += 1
    return {c: n.most_common(1)[0][0] for c, n in seen.items()}


# ───────────────────────────── plan ─────────────────────────────
def plan(input_path):
    inp = json.load(open(input_path, encoding='utf-8'))
    insp = parse_th(inp['date'])
    if insp > datetime.date.today():
        stop(f'วันตรวจรับ {inp["date"]} อยู่ในอนาคต')
    overrides = [arg(x) for x in ('--src-recv', '--src-stock', '--inbox', '--index', '--dest')]
    if any(overrides) and not all(overrides):
        stop('โหมดทดสอบต้องใส่ครบ --src-recv --src-stock --inbox --index --dest')
    test = all(overrides)
    src_recv, src_stock, inbox, index_path, dest_root = overrides if test else (RECV, STOCK, INBOX, INDEX, DEST_ROOT)
    dest = dest_root if test else os.path.join(DEST_ROOT, f'ตรวจรับ_{MONTHS[insp.month]}{(insp.year + 543) % 100}')
    work = arg('--workdir') or os.path.join(tempfile.gettempdir(), 'inspection-entry', f'{datetime.datetime.now():%Y%m%d_%H%M%S}')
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

    # รับยา (ไฟล์รับยา): B รหัส · D ชื่อ · E สถานะการซื้อ · F lot · G exp · H บิล · I PO · J จำนวน · K หน่วย · N มูลค่า · O วันรับ · P สถานะ · Q วันตรวจรับ · R บริษัท
    ws = openpyxl.load_workbook(files['recv']['orig'], read_only=True, data_only=True)['รับยา']
    recv = {i: r for i, r in enumerate(ws.iter_rows(min_row=2, max_col=18, values_only=True), 2) if r and r[1] is not None}
    by_bill = {}
    for i, r in recv.items():
        by_bill.setdefault(k(r[7]), []).append(i)

    hist = None
    photos, rows_order = [], []
    for p in inp['photos']:
        bill = str(p['bill']).strip()
        if bill not in by_bill:
            stop(f'{p["photo"]}: ไม่พบบิล {bill} ในชีท รับยา')
        rows = [i for i in by_bill[bill] if str(recv[i][15]).strip() == WAIT]
        if p.get('codes'):
            rows = [i for i in rows if k(recv[i][1]) in {str(c) for c in p['codes']}]
        if p.get('lots'):
            rows = [i for i in rows if k(recv[i][5]) in {str(x) for x in p['lots']}]
        if not rows:
            st = ', '.join(f'รับยา!{i} {k(recv[i][1])} lot {k(recv[i][5])} [{recv[i][15]}]' for i in by_bill[bill])
            stop(f'{p["photo"]}: บิล {bill} ไม่มีแถวรอตรวจรับที่ตรงเงื่อนไข — {st}')
        if not p.get('codes') and not p.get('lots') and len({k(recv[i][1]) for i in rows}) > 1:
            stop(f'{p["photo"]}: บิล {bill} มีหลายยา ({sorted({k(recv[i][1]) for i in rows})}) — ใส่ codes หรือ lots ให้รูปนี้')
        company = k(recv[rows[0]][17])
        sh = (p.get('short') or '').strip()
        if not sh:
            hist = hist if hist is not None else short_history(index_path)
            sh = hist.get(company, '')
            if not sh:
                stop(f'{p["photo"]}: ไม่รู้ชื่อย่อบริษัท "{company}" — ใส่ "short" ใน input')
        label, seq = str(p.get('label') or '').strip(), str(p.get('seq') or '').strip()
        if not label or BAD_NAME.search(label) or BAD_NAME.search(sh):
            stop(f'{p["photo"]}: label/short ว่างหรือมีอักขระต้องห้าม (\\ / : * ? " < > | _) — label={label!r} short={sh!r}')
        src = os.path.join(inbox, p['photo'])
        if not os.path.isfile(src):
            stop(f'ไม่พบรูป {src}')
        rd = recv[rows[0]][14]
        if not isinstance(rd, datetime.datetime):
            stop(f'รับยา!{rows[0]} วันรับ (O) ไม่ใช่วันที่: {rd!r}')
        if rd.date() > insp:
            stop(f'รับยา!{rows[0]} วันรับ {short(rd.date())} หลังวันตรวจรับ {inp["date"]}')
        ext = os.path.splitext(p['photo'])[1].lower() or '.jpg'
        fn = f'{rd.year + 543}-{rd.month:02d}-{rd.day:02d}_{bill.replace("/", "-").replace(chr(92), "-")}_{sh}_{label}_รูปตรวจรับ{seq}{ext}'
        dst = os.path.join(dest, fn)
        if os.path.exists(dst) or dst in [x['dst'] for x in photos]:
            stop(f'{p["photo"]}: ชื่อปลายทางซ้ำ {fn} — รูปที่ 2 ของแถวเดิมใส่ "seq": "2"')
        mt = datetime.datetime.fromtimestamp(os.path.getmtime(src))
        photos.append({'src': src, 'dst': dst, 'rows': rows, 'short': sh, 'note': str(p.get('note') or '').strip(),
                       'mtime': f'{mt:%d/%m/}{mt.year + 543} {mt:%H:%M}', 'bill': bill})
        rows_order += [i for i in rows if i not in rows_order]

    bills = {x['bill'] for x in photos}
    missing = [i for b in bills for i in by_bill[b] if str(recv[i][15]).strip() == WAIT and i not in rows_order]
    if missing and '--allow-partial' not in sys.argv:
        stop('แถวรอตรวจรับที่ไม่มีรูปครอบ: ' + ', '.join(f'รับยา!{i} {k(recv[i][1])} {str(recv[i][3])[:30]} lot {k(recv[i][5])}' for i in missing)
             + ' — ใส่รูปให้ครบ หรือสั่งด้วย --allow-partial')

    # ยอดคลัง: รับเข้า (คอลัมน์เดียวกับ รับยา) · Master F รหัส · K lot · R บิล · C สถานะ · AX วันตรวจรับ
    wb = openpyxl.load_workbook(files['stock']['orig'], read_only=True, data_only=True)
    keys = {(k(recv[i][1]), k(recv[i][5]), k(recv[i][7])): i for i in rows_order}
    if len(keys) != len(rows_order):
        stop('มีแถวในแผนที่ รหัส+lot+บิล ซ้ำกัน — แยกด้วยสคริปต์นี้ไม่ได้ ทำมือ')
    hits = {}
    for sn, cc, lc, bc, sc, mc in (('รับเข้า', 2, 6, 8, 16, 17), ('Master', 6, 11, 18, 3, 50)):
        for i, r in enumerate(wb[sn].iter_rows(min_row=2, max_col=mc, values_only=True), 2):
            key = (k(r[cc - 1]), k(r[lc - 1]), k(r[bc - 1]))
            if key in keys:
                hits.setdefault((sn, key), []).append((i, str(r[sc - 1]).strip()))
    wb.close()
    targets = []
    for key, i in keys.items():
        r = recv[i]
        t = {'code': key[0], 'lot': key[1], 'bill': key[2], 'recv_row': i, 'name': str(r[3]).strip(), 'type': k(r[4]),
             'purchase': k(r[4]) == 'การซื้อ', 'value': float(r[13] or 0), 'company': k(r[17])}
        for sn, field in (('รับเข้า', 'stock_row'), ('Master', 'master_row')):
            h = hits.get((sn, key), [])
            if len(h) != 1:
                stop(f'{sn} เจอ {len(h)} แถวของ {"|".join(key)} {h} — ต้อง 1 แถว (แถวยกยอด/ซ้ำ ทำมือ)')
            if h[0][1] != WAIT:
                stop(f'{sn}!{h[0][0]} {"|".join(key)} สถานะ [{h[0][1]}] ไม่ใช่ {WAIT}')
            t[field] = h[0][0]
        targets.append(t)

    if 'expect_rows' in inp:
        got = {'รับยา': sorted(t['recv_row'] for t in targets), 'Master': sorted(t['master_row'] for t in targets)}
        for sn, want in inp['expect_rows'].items():
            if sorted(want) != got.get(sn):
                stop(f'expect_rows {sn} {sorted(want)} != แผน {got.get(sn)}')

    # แถวดัชนีบิล (13 ช่อง) — รูปละ 1 แถวต่อแถวรับยา
    index_rows = []
    for p in photos:
        for i in p['rows']:
            r = recv[i]
            q = r[9]
            q = int(q) if isinstance(q, (int, float)) and float(q).is_integer() else q
            po = k(r[8]) or '-'
            note = f'ตรวจรับ {short(insp)} (วันส่งรูป · รูปเข้าโฟลเดอร์พัก {p["mtime"]}) · PO {po}' + (f' · {p["note"]}' if p['note'] else '')
            index_rows.append([short(r[14].date()), k(r[7]), k(r[17]), k(r[1]), r[3], k(r[5]), th_or_text(r[6]), q, r[10],
                               'ซื้อ' if k(r[4]) == 'การซื้อ' else k(r[4]), 'รูปตรวจรับ', p['dst'], note])
    old_ev = set()
    with open(index_path, encoding='utf-8-sig', newline='') as f:
        for r in csv.DictReader(f):
            if r['เอกสาร'].strip() == 'รูปตรวจรับ':
                old_ev.add((r['เลขที่บิล'].strip(), r['รหัส'].strip()))

    iso = insp.isoformat()
    pq = lambda col_s, col_d, row: {f'{col_s}{row}': ['text', DONE], f'{col_d}{row}': ['date', iso]}
    allow = {'recv': {'รับยา': {}}, 'stock': {'รับเข้า': {}, 'Master': {}}}
    for t in targets:
        allow['recv']['รับยา'].update(pq('P', 'Q', t['recv_row']))
        allow['stock']['รับเข้า'].update(pq('P', 'Q', t['stock_row']))
        allow['stock']['Master'].update(pq('C', 'AX', t['master_row']))
    for key in ('recv', 'stock'):
        json.dump({'cells': allow[key]}, open(os.path.join(work, f'allow_{key}.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    pl = {'created': datetime.datetime.now().isoformat(timespec='seconds'), 'test': test, 'date_th': short(insp), 'date_iso': iso,
          'files': files, 'index': index_path, 'dest': dest, 'targets': targets, 'photos': photos, 'index_rows': index_rows}
    json.dump(pl, open(os.path.join(work, 'plan.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

    print(f'แผนตรวจรับ {short(insp)}{"  [โหมดทดสอบ]" if test else ""} · {len(targets)} แถว · {len(bills)} บิล · {len(photos)} รูป'
          f' · มูลค่าการซื้อ {money(sum(t["value"] for t in targets if t["purchase"]))}')
    for t in targets:
        warn = '  ⚠ มีรูปตรวจรับในดัชนีแล้ว' if (t['bill'], t['code']) in old_ev else ''
        print(f'  รับยา!{t["recv_row"]} รับเข้า!{t["stock_row"]} Master!{t["master_row"]} · {t["code"]} {t["name"][:32]} · lot {t["lot"]}'
              f' · {t["bill"]} {t["company"][:22]} · {t["type"]} {money(t["value"])}{warn}')
    for p in photos:
        print(f'  {os.path.basename(p["src"])} → {os.path.basename(p["dst"])}  (แถว {",".join(map(str, p["rows"]))})')
    if missing:
        print('  ⚠ ไม่ลง (--allow-partial): ' + ', '.join(f'รับยา!{i} {k(recv[i][1])} lot {k(recv[i][5])}' for i in missing))
    extra = sorted(set(os.listdir(inbox)) - {os.path.basename(p['src']) for p in photos}) if os.path.isdir(inbox) else []
    if extra:
        print(f'  ⚠ รูปในโฟลเดอร์พักที่ไม่อยู่ใน input: {extra}')
    print(f'ปลายทางรูป: {dest}')
    print(f'workdir: {work}\nถัดไป: python -B scripts/inspection-entry.py apply "{work}"')


# ───────────────────────────── apply ─────────────────────────────
def run(cmd, label, ok_marks=(), bad_marks=(), timeout=900):
    print(f'\n── {label}')
    p = subprocess.run(cmd, cwd=REPO, capture_output=True, text=True, encoding='utf-8', errors='replace', env=ENV, timeout=timeout)
    out = (p.stdout or '') + (p.stderr or '')
    lines = [x for x in out.splitlines() if x.strip() and 'UV_HANDLE' not in x]
    print('\n'.join(lines[-25:]))
    good = all(m in out for m in ok_marks) and not any(m in out for m in bad_marks)
    # Node 24 บน Windows อาจล้ม UV_HANDLE_CLOSING ตอนปิด (exit ≠ 0 ทั้งที่ทำงานครบ) — สคริปต์นำเข้ายึดข้อความแทน
    if ok_marks:
        return good, out
    return p.returncode == 0 and good, out


def run_import(script, label):
    for attempt in (1, 2):
        ok, out = run(['node', script], f'{label} (dry-run)', ok_marks=('ยังไม่ได้เขียนอะไรลงฐานข้อมูล',), bad_marks=('⛔', '✗'))
        if ok:
            break
        if attempt == 1 and 'fetch failed' in out:
            continue
        stop(f'{label} dry-run ไม่ผ่าน — ยังไม่ได้เขียน DB (ไฟล์ Excel วางกลับแล้ว สั่ง apply ซ้ำได้)')
    for attempt in (1, 2):
        ok, out = run(['node', script, '--commit'], f'{label} --commit', ok_marks=('✓ เสร็จ', 'ตรงกับไฟล์'), bad_marks=('✗ เขียนไม่สำเร็จ',))
        if ok:
            return
        if attempt == 1 and 'fetch failed' in out and 'กำลังเขียน' not in out:
            continue
        stop(f'{label} --commit ไม่ผ่าน — ดูข้อความข้างบน (มีคำสั่งกู้คืนถ้าเขียนไปแล้ว)')


def write_index(pl):
    idx = pl['index']
    raw = open(idx, 'rb').read()
    eol = '\r\n' if raw.count(b'\r\n') == raw.count(b'\n') else '\n'
    existing = set(raw.decode('utf-8-sig').splitlines())
    buf = io.StringIO()
    csv.writer(buf, lineterminator=eol).writerows(pl['index_rows'])
    new_lines = buf.getvalue().splitlines()
    dup = [x for x in new_lines if x in existing]
    if dup:
        stop(f'แถวดัชนีซ้ำของเดิม {len(dup)} แถว: {dup[0][:120]}')
    os.makedirs(pl['dest'], exist_ok=True)
    for p in pl['photos']:
        if os.path.exists(p['dst']) and not same_file(p['src'], p['dst']):
            stop(f'ปลายทางมีไฟล์อื่นอยู่แล้ว {p["dst"]}')
        shutil.copy2(p['src'], p['dst'])
        if not same_file(p['src'], p['dst']):
            stop(f'copy รูปไม่ตรง {p["dst"]}')
    tmp = idx + '.tmp'
    with open(tmp, 'wb') as f:
        f.write(raw + (b'' if raw.endswith(b'\n') else eol.encode()) + buf.getvalue().encode('utf-8'))
    new = open(tmp, 'rb').read()
    if not new.startswith(raw) or len(new.decode('utf-8-sig').splitlines()) != len(raw.decode('utf-8-sig').splitlines()) + len(new_lines):
        os.remove(tmp)
        stop('ไฟล์ดัชนีที่เขียนใหม่ไม่ตรงที่คาด — ไม่แทนที่ของเดิม')
    os.replace(tmp, idx)
    print(f'\n── ดัชนีบิล +{len(new_lines)} แถว · copy รูป {len(pl["photos"])} ไฟล์ (cmp ✓) → {pl["dest"]}')


def clear_inbox(pl):
    # แยกจาก write_index — OneDrive ล็อกรูปตอน sync ได้ ลบไม่ผ่าน = สั่ง apply ซ้ำมาลบต่อ ไม่เขียนดัชนีซ้ำ
    for p in pl['photos']:
        if not os.path.exists(p['src']):
            continue
        if not same_file(p['src'], p['dst']):
            stop(f'รูปในโฟลเดอร์พักไม่ตรงปลายทาง {p["src"]} — ไม่ลบ ตรวจเอง')
        try:
            os.remove(p['src'])
        except OSError as e:
            stop(f'ดัชนีเขียนแล้ว แต่ลบรูปจากโฟลเดอร์พักไม่ได้ {p["src"]} ({e}) — ปิดโปรแกรมที่เปิดรูป/รอ OneDrive sync แล้วสั่ง apply ซ้ำ')
    print(f'── เอารูปออกจากโฟลเดอร์พัก {len(pl["photos"])} ไฟล์')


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
        ps1 = os.path.join(REPO, 'scripts', 'inspection-write.ps1')
        for key, mode in (('recv', 'recv'), ('stock', 'master')):
            logp = os.path.join(work, f'log_{mode}.txt')
            ok, _ = run(['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps1, '-Path', f[key]['work'],
                         '-PlanPath', os.path.join(work, 'plan.json'), '-Mode', mode, '-LogPath', logp], f'เขียน Excel {mode}')
            text = open(logp, encoding='utf-8-sig').read() if os.path.exists(logp) else ''
            print('\n'.join(x for x in text.splitlines() if x.startswith(('SAVED', 'ERROR'))) or '(log ไม่มี SAVED/ERROR)')
            if not ok or 'SAVED' not in text:
                stop(f'เขียน Excel ({mode}) ไม่สำเร็จ — ดู {logp} · Excel ค้าง = ให้ user End task EXCEL.EXE')
        for key in ('recv', 'stock'):
            ok, _ = run(PY + [os.path.join(REPO, 'scripts', 'xlsm_verify.py'), f[key]['orig'], f[key]['work'],
                              '--allow', os.path.join(work, f'allow_{key}.json')], f'ตรวจ {os.path.basename(f[key]["work"])}')
            if not ok:
                stop('ด่านตรวจไฟล์ไม่ผ่าน — ไม่วางกลับ')
        mark('verify')
    if not pl['test'] and 'place' not in state:
        # สั่งซ้ำหลังวางกลับไปไฟล์เดียวแล้วล้ม (Excel เปิดไฟล์ = copy ไม่ได้) — ไฟล์ที่ = work แล้วข้าม
        excel_free([f['recv']['src'], f['stock']['src']])
        for key in ('recv', 'stock'):
            if not (same_file(f[key]['src'], f[key]['orig']) or same_file(f[key]['src'], f[key]['work'])):
                stop(f'ไฟล์จริงเปลี่ยนระหว่างทำ: {f[key]["src"]} — ไม่วางกลับ ทำแผนใหม่')
        for key in ('recv', 'stock'):
            if not same_file(f[key]['src'], f[key]['work']):
                shutil.copy2(f[key]['work'], f[key]['src'])
            if not same_file(f[key]['work'], f[key]['src']):
                stop(f'วางกลับแล้วไม่ตรง {f[key]["src"]} — ตรวจด่วน')
        mark('place')
        print('\n── วางกลับ OneDrive 2 ไฟล์ (cmp ✓)')

    def index_and_photos():
        if 'index' not in state:
            if 'index_written' not in state:
                write_index(pl)
                mark('index_written')
            clear_inbox(pl)
            mark('index')

    if pl['test']:
        index_and_photos()
        print('\n✓ โหมดทดสอบจบ — ไม่วางกลับ · ไม่นำเข้า · ไม่ออกเอกสาร')
        return

    if 'import_receive' not in state:
        run_import('scripts/import-receive.mjs', 'import:receive')
        mark('import_receive')
    if 'import_master' not in state:
        run_import('scripts/import-master.mjs', 'import:master')
        mark('import_master')
    index_and_photos()
    if 'ack' not in state:
        want = sorted(t['recv_row'] for t in pl['targets'] if t['purchase'])
        if not want:
            print('\n── ไม่มีแถวการซื้อ — ไม่ต้องออกเอกสารสรุปตรวจรับ')
        else:
            ack = os.path.join(REPO, 'scripts', 'inspection_ack.py')
            ok, out = run(PY + [ack, '--date', pl['date_th']], 'เอกสารสรุปตรวจรับ (พรีวิว)')
            got = sorted(int(x) for m in re.findall(r'rows=\[([\d, ]+)\]', out) for x in m.split(','))
            if not ok or got != want:
                stop(f'แถวในใบ {got} ≠ แถวการซื้อในแผน {want} — ตรวจเองแล้วสั่ง inspection_ack.py --date {pl["date_th"]} [--bills …] --commit')
            ok, out = run(PY + [ack, '--date', pl['date_th'], '--commit'], 'เอกสารสรุปตรวจรับ --commit')
            if not ok or 'COMMITTED' not in out:
                stop('ออกเอกสารสรุปตรวจรับไม่สำเร็จ — ดูข้อความข้างบน')
        mark('ack')
    if 'queue' not in state:
        ok, _ = run(PY + [os.path.join(REPO, 'scripts', 'print-queue.py')], 'คิวพิมพ์')
        if not ok:
            stop('print-queue.py ไม่สำเร็จ')
        mark('queue')
    print(f'\n✓ ตรวจรับ {pl["date_th"]} ครบ {len(pl["targets"])} แถว — Excel 2 ไฟล์ · DB · ดัชนี/รูป · เอกสารสรุป · คิวพิมพ์')


if __name__ == '__main__':
    if len(sys.argv) < 3 or sys.argv[1] not in ('plan', 'apply'):
        print(__doc__)
        sys.exit(1)
    plan(sys.argv[2]) if sys.argv[1] == 'plan' else apply(sys.argv[2])
