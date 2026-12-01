"""ดึงใบ PO + ใบเสนอราคา จากระบบติดตามการสั่งซื้อ มาเก็บในเครื่อง + เทียบมูลค่า (อ่านอย่างเดียว — ไม่เขียนอะไรลงระบบ)
usage: python -B scripts/po_docs.py [--po "PO 100.05/2570"] [--redo]
- user สั่ง 01/12/2569: ดึงทุก PO ที่มีในระบบเก็บไว้เทียบ + ทุกครั้งที่มี PO ใหม่ (po_match.py เรียก sync() ท้ายรอบ)
- ดาวน์โหลดผ่าน api_downloadFile = ปุ่ม "ดาวน์โหลด" ในระบบ (สคริปต์รันในนามเจ้าของระบบ — บัญชีคลังไม่มีสิทธิ์เปิดไฟล์ใน Drive ตรงๆ)
- เก็บ DOCS_DIR\\PO_<เลข>_<ปี>\\ : ใบPO_… (รูป) · ใบเสนอราคา_… (pdf) · ข้อมูลในระบบ.json · รายการใบเสนอราคา.json
  มีไฟล์แล้วและ URL เดิม = ข้าม · จัดซื้ออัปโหลดใบใหม่ (URL เปลี่ยน) = โหลดใหม่ ใบเก่าย้ายไป ฉบับเก่า\\
- ใบเสนอราคา PDF (แบบระบบค้นหายา GPO) อ่านตารางอัตโนมัติ → จำนวนรายการ · ยอดรวมสุทธิ → เทียบยอดในระบบ
  ใบ PO เป็นรูป อ่านอัตโนมัติไม่ได้ → คอลัมน์ วันที่บนใบPO/ยอดใบPO/หมายเหตุ ให้ Claude อ่านรูปแล้วกรอกเอง (สคริปต์เก็บค่าเดิมไว้ทุกรอบ)
- สรุปทุก PO ที่ DOCS_DIR\\_เทียบมูลค่า_PO_ใบเสนอราคา.csv (เขียนทับ แต่คงคอลัมน์ที่กรอกมือ)
"""
import sys, os, re, csv, json, base64, shutil, datetime, warnings

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import po_match as pm  # noqa: E402

warnings.filterwarnings('ignore')
DOCS_DIR = r'C:\Users\PRH0000484\Desktop\ยอดคงคลัง\ส่งบิลให้พี่โก้\ใบPO_ใบเสนอราคา'
CMP_CSV = os.path.join(DOCS_DIR, '_เทียบมูลค่า_PO_ใบเสนอราคา.csv')
KINDS = (('ใบPO', 'PO_Image_URL'), ('ใบเสนอราคา', 'Quotation_File_URL'))
MANUAL = ('วันที่บนใบPO', 'ยอดใบPO', 'หมายเหตุ')   # Claude กรอกจากรูปใบ PO — ห้ามเขียนทับ
COLS = ('เลขที่PO', 'สถานะในระบบ', 'บริษัท', 'วันออกPO(ระบบ)', 'ยอดในระบบ', 'ยอดใบเสนอราคา', 'จำนวนรายการ',
        'ผลเทียบ ระบบ↔ใบเสนอราคา', *MANUAL, 'ไฟล์ใบPO', 'ไฟล์ใบเสนอราคา')


def tag_of(po):
    m = pm.PO_RE.search(po)
    return f'{int(m.group(1)):03d}.{m.group(2)}_{m.group(3)}' if m else None


def po_dir(po):
    return os.path.join(DOCS_DIR, 'PO_' + tag_of(po))


def money(s):
    s = re.sub(r'[^\d.]', '', str(s or ''))
    return float(s) if s else None


def fix_thai(s):
    """PDF ใบเสนอราคาเรียงวรรณยุกต์ผิดตอนดึงข้อความ ("30เมด็" → "30เม็ด") — ใช้กับช่องขนาดบรรจุ (ไม่มีช่องว่าง)"""
    return re.sub(r'([ก-ฮ])([ก-ฮ])([่้๊๋็์])', r'\1\3\2', s)


MONEY_RE = re.compile(r'(?<![\d.,])\d{1,3}(?:,\d{3})*\.\d{2}(?!\d)')


def read_by_vat(text):
    """ตัวอ่านสำรองสำหรับใบเสนอราคาบริษัทอื่น (แต่ละบริษัทหน้าตาต่างกัน) — ใช้ความสัมพันธ์ของตัวเลขแทนหัวตาราง
    ยอดรวม = ตัวเลขมากที่สุดที่มี "ก่อน VAT" (×1.07) อยู่ในใบด้วย · รายการ = คู่ (ราคาต่อหน่วย, จำนวนเงิน) ที่หารลงตัว
    รับรายการเฉพาะเมื่อผลรวมเท่ายอดรวม/ก่อน VAT พอดี ไม่งั้นคืนแค่ยอดรวม (ทดสอบ 01/12/2569: 68 ใบ ยอดตรงระบบ 68 · ได้รายการ 60)
    ไม่มีชื่อยา/ขนาดบรรจุ — followup จับยาที่ขาดด้วยมูลค่า"""
    xs = [float(m.group().replace(',', '')) for m in MONEY_RE.finditer(text)]
    vals = sorted(set(xs), reverse=True)
    pre_of = {t: next((p for p in vals if p < t and abs(p * 1.07 - t) <= 0.05), None) for t in vals}
    tot = next((t for t in vals if pre_of[t] is not None), None)
    if tot is None:
        return None
    pre = pre_of[tot]
    pairs, used = [], -1
    for j in range(1, len(xs)):
        for k in (j - 1, j - 2):   # ราคาที่อยู่ใกล้สุดก่อน (บางใบมีราคาก่อน VAT + รวม VAT คู่กัน)
            if k < 0 or k <= used:
                continue
            q = xs[j] / xs[k] if xs[k] > 0 else 0
            if xs[k] <= xs[j] <= tot + 0.01 and round(q) >= 1 and abs(q - round(q)) < 1e-6:
                pairs.append({'ชื่อ': '', 'ขนาดบรรจุ': '', 'จำนวน': float(round(q)), 'จำนวนเงิน': xs[j], 'ราคา': xs[k]})
                used = j
                break
    no_sum = [x for x in pairs if abs(x['จำนวนเงิน'] - tot) > 0.02 and abs(x['จำนวนเงิน'] - pre) > 0.02]
    for target in (tot, pre):
        for cand in (pairs, no_sum, pairs[:1]):
            if cand and abs(sum(x['จำนวนเงิน'] for x in cand) - target) <= 0.05:
                return {'items': cand, 'total': tot, 'วิธีอ่าน': 'ตัวเลข VAT'}
    return {'items': [], 'total': tot, 'วิธีอ่าน': 'ตัวเลข VAT (ยอดรวมอย่างเดียว)'}


def read_quotation(path):
    """ตารางใบเสนอราคา PDF → {'items': [{ชื่อ, ขนาดบรรจุ, จำนวน, จำนวนเงิน}], 'total': float} หรือ None ถ้าอ่านไม่ได้ (สแกน/รูปแบบอื่น)
    แบบระบบค้นหายา GPO อ่านจากหัวตาราง · แบบอื่นใช้ read_by_vat"""
    import pymupdf
    items, total = [], None
    with pymupdf.open(path) as doc:
        text = '\n'.join(p.get_text() for p in doc)
        for page in doc:
            for t in page.find_tables().tables:
                rows = t.extract()
                hi = next((i for i, r in enumerate(rows) if any('รายการ' in str(c or '') for c in r)
                           and any('นวนเงิน' in str(c or '') for c in r)), None)
                if hi is not None:
                    h = [re.sub(r'\s', '', str(c or '')) for c in rows[hi]]
                    ci = {k: next((i for i, x in enumerate(h) if k in x), None) for k in ('รายการ', 'ขนาดบรรจ', 'นวนเงิน')}
                    qi = ci['นวนเงิน'] - 1
                    for r in rows[hi + 1:]:
                        if not re.fullmatch(r'\d+', str(r[0] or '').strip()):
                            continue
                        items.append({'ชื่อ': re.sub(r'\s+', ' ', str(r[ci['รายการ']] or '')).strip(),
                                      'ขนาดบรรจุ': fix_thai(re.sub(r'\s+', '', str(r[ci['ขนาดบรรจ']] or ''))) if ci['ขนาดบรรจ'] is not None else '',
                                      'จำนวน': money(r[qi]), 'จำนวนเงิน': money(r[ci['นวนเงิน']])})
                for r in rows:
                    if len(r) >= 2 and str(r[0] or '').replace(' ', '').startswith('ยอดรวมส'):
                        total = money(r[1])
    if not items:
        return read_by_vat(text)
    if total is None:
        total = round(sum(x['จำนวนเงิน'] or 0 for x in items), 2)
    return {'items': items, 'total': total}


def load_quotation(po):
    """รายการใบเสนอราคาที่อ่านไว้แล้ว (ใช้ใน followup.py) — None ถ้ายังไม่ได้ดึง/อ่านไม่ได้"""
    p = os.path.join(po_dir(po), 'รายการใบเสนอราคา.json')
    return json.load(open(p, encoding='utf-8')) if os.path.exists(p) else None


def existing(d, kind):
    return next((os.path.join(d, f) for f in sorted(os.listdir(d)) if f.startswith(kind + '_')), None) if os.path.isdir(d) else None


def sync(rows=None, only=None, redo=False, log=print):
    """ดึงไฟล์ที่ยังไม่มี/ถูกเปลี่ยน + อ่านใบเสนอราคา + เขียน CSV เทียบ · คืนจำนวนไฟล์ที่โหลดใหม่"""
    rows = rows or pm.call('api_bootstrap')['rows']
    os.makedirs(DOCS_DIR, exist_ok=True)
    got = 0
    for r in rows:
        po = str(r.get('PO_Number') or '')
        if not tag_of(po) or (only and po not in only):
            continue
        d = po_dir(po)
        jp = os.path.join(d, 'ข้อมูลในระบบ.json')
        prev = json.load(open(jp, encoding='utf-8')) if os.path.exists(jp) else {}
        os.makedirs(d, exist_ok=True)
        changed = False
        for kind, key in KINDS:
            url, old = r.get(key) or '', existing(d, kind)
            if not url or (old and prev.get(key) == url and not redo):
                continue
            try:
                f = pm.call('api_downloadFile', url)
            except Exception as e:  # ไฟล์ถูกลบ/ไม่มีสิทธิ์ — ข้ามใบนี้ รอบหน้าลองใหม่
                log(f'  ! {po} {kind} โหลดไม่ได้: {str(e)[:120]}')
                continue
            if old:
                od = os.path.join(d, 'ฉบับเก่า')
                os.makedirs(od, exist_ok=True)
                b, e = os.path.splitext(os.path.basename(old))
                shutil.move(old, os.path.join(od, f'{b}_ถึง{datetime.date.today():%Y%m%d}{e}'))
            ext = os.path.splitext(f.get('name') or '')[1].lower() or '.bin'
            open(os.path.join(d, f'{kind}_PO{tag_of(po)}{ext}'), 'wb').write(base64.b64decode(f['data']))
            got += 1
            changed = True
            log(f'  {po} {kind} ({f.get("mimeType")}) ← {f.get("name")}')
        q = existing(d, 'ใบเสนอราคา')
        qj = os.path.join(d, 'รายการใบเสนอราคา.json')
        old_q = json.load(open(qj, encoding='utf-8')) if os.path.exists(qj) else None
        if q and q.endswith('.pdf') and (changed or not old_q or old_q.get('อ่านไม่ได้')):   # ตัวอ่านเก่งขึ้น = อ่านซ้ำใบเดิมเอง
            try:
                parsed = read_quotation(q)
            except Exception:
                parsed = None
            json.dump(parsed or {'items': [], 'total': None, 'อ่านไม่ได้': True}, open(qj, 'w', encoding='utf-8'),
                      ensure_ascii=False, indent=1)
        json.dump(r, open(jp, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    write_csv(rows)
    return got


def write_csv(rows):
    keep = {}
    if os.path.exists(CMP_CSV):
        with open(CMP_CSV, encoding='utf-8-sig', newline='') as f:
            for x in csv.DictReader(f):
                keep[x.get('เลขที่PO', '')] = {k: x.get(k, '') for k in MANUAL}
    out = []
    for r in sorted(rows, key=lambda r: pm.po_key(r.get('PO_Number')) or (0, '', '')):
        po = str(r.get('PO_Number') or '')
        if not tag_of(po):
            continue
        d = po_dir(po)
        q = load_quotation(po) if os.path.isdir(d) else None
        sys_amt = r.get('Total_Amount_VAT')
        qt = q.get('total') if q else None
        if not existing(d, 'ใบเสนอราคา'):
            res = 'ไม่มีใบเสนอราคาในระบบ' if not r.get('Quotation_File_URL') else 'ยังไม่ได้โหลด'
        elif qt is None:
            res = 'อ่านใบเสนอราคาอัตโนมัติไม่ได้ (สแกน/รูป) — เปิดดูเอง'
        elif sys_amt in (None, ''):
            res = 'ระบบไม่มียอด'
        else:
            diff = round(float(qt) - float(sys_amt), 2)
            res = 'ตรงกัน' if abs(diff) < 0.01 else f'ไม่ตรง ต่าง {diff:+,.2f}'
        out.append({'เลขที่PO': po, 'สถานะในระบบ': r.get('Current_Status', ''), 'บริษัท': r.get('Company_Name', ''),
                    'วันออกPO(ระบบ)': pm.short(r.get('PO_Issued_Date') or ''), 'ยอดในระบบ': sys_amt,
                    'ยอดใบเสนอราคา': qt if qt is not None else '', 'จำนวนรายการ': len(q['items']) if q and q.get('items') else '',
                    'ผลเทียบ ระบบ↔ใบเสนอราคา': res, **keep.get(po, {k: '' for k in MANUAL}),
                    'ไฟล์ใบPO': os.path.basename(existing(d, 'ใบPO') or ''),
                    'ไฟล์ใบเสนอราคา': os.path.basename(existing(d, 'ใบเสนอราคา') or '')})
    tmp = CMP_CSV + '.tmp'
    with open(tmp, 'w', encoding='utf-8-sig', newline='') as f:
        w = csv.DictWriter(f, fieldnames=COLS, lineterminator='\r\n')
        w.writeheader()
        w.writerows(out)
    with open(tmp, encoding='utf-8-sig', newline='') as f:
        if sum(1 for _ in csv.DictReader(f)) != len(out):
            raise RuntimeError('เขียน CSV เทียบไม่ครบ — ไฟล์เดิมไม่ถูกแตะ')
    os.replace(tmp, CMP_CSV)
    bad = [x for x in out if not x['ผลเทียบ ระบบ↔ใบเสนอราคา'].startswith(('ตรงกัน', 'ไม่มีใบเสนอราคา'))]
    print(f'เทียบมูลค่า {len(out)} PO · ตรงกัน {sum(x["ผลเทียบ ระบบ↔ใบเสนอราคา"] == "ตรงกัน" for x in out)}'
          f' · ต้องดูเอง {len(bad)} → {CMP_CSV}')
    scan = [x for x in bad if x['ผลเทียบ ระบบ↔ใบเสนอราคา'].startswith('อ่านใบเสนอราคาอัตโนมัติไม่ได้')]
    for x in bad:
        if x not in scan:
            print(f'  ? {x["เลขที่PO"]}: {x["ผลเทียบ ระบบ↔ใบเสนอราคา"]}')
    if scan:   # สแกน/รูปมีเป็นร้อย — ไม่พิมพ์ทีละ PO (Claude อ่านรูปเฉพาะ PO ที่จะทวง)
        print(f'  ใบเสนอราคาสแกน/รูป อ่านอัตโนมัติไม่ได้ {len(scan)} PO (ดูใน CSV)')


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    only = [x.strip() for x in (pm.arg('--po') or '').split(',') if x.strip()] or None
    n = sync(only=only, redo='--redo' in sys.argv)
    print(f'โหลดไฟล์ใหม่ {n} ไฟล์')
