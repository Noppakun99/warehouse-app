"""seed-tpu.py — รวม TPU ของยา (รหัส+บริษัท) + เลขผู้เสียภาษีบริษัท จากทุกแหล่งที่มี → CSV ให้ user ตรวจก่อนนำเข้า (ADR-0031)

อ่านอย่างเดียว ไม่เขียน DB ไม่แตะ Excel ของคลัง:
  python scripts/seed-tpu.py

แหล่ง (เรียงความน่าเชื่อจากมากไปน้อย — ขัดกันเลือกตัวบนแต่ติดธง):
  0 เอกสาร  — _ทะเบียนหลักฐานTPU_รายบิล.csv คอลัมน์ "TPU ที่ยืนยันจากรูป" (ตาดูรูปบิล 11/12/2569) — ชนะเหมือนคอลัมน์ N ข้างล่าง
  1 บิล     — หมายเหตุ "TPU <เลข>" ใน Desktop\\บิลยา_ตรวจรับ\\_ดัชนีบิล.csv (เริ่มจด 16/11/2569)
  2 user    — Desktop\\ยอดคงคลัง\\ฐานข้อมูลส่วนกลางคลังยา.xlsx (user ลงเอง)
             แถวที่มีคอลัมน์ N "หลักฐาน TPU" = ยืนยันจากเอกสารจริง (บิล/COA/ใบเสนอราคา/รูปตรวจรับ — 04/12/2569)
             → ชนะทุกแหล่งแม้ check() ติดธงชื่อ (ชื่อยา Master เป็นชื่อการค้าเช่น Hista-oph) · ไม่ติดธงแหล่งขัดกัน
  3 ส่งแล้ว — ไฟล์ INVENTORY ที่เคยส่ง (8.4 · 23.4 · 30.4 · 15.6 · 13.8.69)
  4 ทำเอง   — พี่โบว์\\รายงาน5แฟ้ม\\ทำเอง_4.xlsx ชีท TPUID (รู้ว่ามีค่าผิดปน)
  5 จัดซื้อ — รายงาน5แฟ้ม_DMSIC\\Drug purchase report FY2569-2570.xlsx (TOR เว็บจัดซื้อ หัวหน้าส่ง 04/12/2569)
             ไม่มีรหัสยาคลัง → ผูกด้วยบริษัทเดียวกัน + ตัวยาตัวแรก/ความแรง/รูปแบบต้องตรง TMT (strict_ok) · ได้หลายตัวไม่เลือกให้

ตรวจทุก TPU กับ MasterTMT_20260420 + l_ttmt_master (ใน Inventory_5แฟ้ม.xlsx):
  มีรหัสใน TMT ไหม · ยกเลิกแล้วไหม · ตัวยาตรงชื่อยาใน Master ไหม · ความแรงตรงไหม
ผล → Desktop\\ยอดคงคลัง\\รายงาน5แฟ้ม_DMSIC\\_TPU_ตรวจ.csv · _เลขภาษีบริษัท_ตรวจ.csv
"""
import csv
import os
import re
import sys
from collections import defaultdict

import openpyxl

HOME = os.path.expanduser('~')
DESK = os.path.join(HOME, 'Desktop', 'ยอดคงคลัง')
BOW = os.path.join(DESK, 'พี่โบว์')
LIVE = os.path.join(HOME, 'OneDrive', 'ยอดคลังยา_69.xlsm')
BILL_INDEX = os.path.join(HOME, 'Desktop', 'บิลยา_ตรวจรับ', '_ดัชนีบิล.csv')
USER_FILE = os.path.join(DESK, 'ฐานข้อมูลส่วนกลางคลังยา.xlsx')
TMT_FILE = os.path.join(DESK, 'ใช้', 'ใช้69', 'รายงาน5แฟ้ม', 'Inventory_5แฟ้ม.xlsx')
SENT_FILES = [  # (ไฟล์, ป้าย) — เก่า → ใหม่ (ใหม่ทับเก่าในแหล่งเดียวกัน)
    (os.path.join(BOW, 'Inventory_8.4.69.xlsx'), 'ส่ง 8.4.69'),
    (os.path.join(HOME, 'Downloads', '5_Inventory_filled_ส่งข้อมูล_ตัดรายการที่ไม่มีออก23.4.2026.xlsx'), 'ส่ง 23.4.69'),
    (os.path.join(BOW, 'Inventory_30.4.69.xlsx'), 'ส่ง 30.4.69'),
    (os.path.join(BOW, 'Inventory_15.6.69.xlsx'), 'ส่ง 15.6.69'),
    (os.path.join(BOW, 'Inventory_13.8.69.xlsx'), 'ส่ง 13.8.69'),
]
SELF_FILE = os.path.join(BOW, 'รายงาน5แฟ้ม', 'ทำเอง_4.xlsx')
# รหัสยาที่คลังเปลี่ยนตาม HOSxP (21/12/2569) — ไฟล์ส่งแล้ว/ทำเองยังเป็นรหัสเดิม และรหัสเดิมบางเลขถูกใช้กับยาอื่นแล้ว
CODE_CHANGES = os.path.join(DESK, 'HosXP', '_ทะเบียนเปลี่ยนรหัสยา.csv')
OUT_DIR = os.path.join(DESK, 'รายงาน5แฟ้ม_DMSIC')
PUR_FILE = os.path.join(OUT_DIR, 'Drug purchase report FY2569-2570.xlsx')
TAX_EVIDENCE = os.path.join(OUT_DIR, '_เลขภาษี_หลักฐาน.csv')  # บริษัท,เลขภาษี,หลักฐาน — อ่านจากหัวบิล/ใบเสนอราคา
# ตาดูรูปบิลทีละใบ (11/12/2569) — คอลัมน์ 'TPU ที่ยืนยันจากรูป' = เลขที่บิลพิมพ์ ถือเป็นเอกสารจริงเหมือนคอลัมน์ N ของ ฐานข้อมูลส่วนกลางคลังยา.xlsx
BILL_REGISTER = os.path.join(OUT_DIR, '_ทะเบียนหลักฐานTPU_รายบิล.csv')
HCODE = re.compile(r'[A-Z]{2}\d{7}')  # รหัสหน่วยบริการ 9 หลักใหม่ = VENDOR_TAX_ID ของ รพ./สสจ. (แม่แบบ DMSIC)
MASTER_SHEETS = ['Master', 'Master_พ.ย.69', 'Master_ต.ค.69', 'Master_ก.ย.69']
NON_DRUG = 'เวชภัณฑ์มิใช่ยา'
PRIORITY = {'เอกสาร': 0, 'บิล': 1, 'user': 2, 'ส่งแล้ว': 3, 'ทำเอง': 4, 'จัดซื้อ': 5}
FORM = {'Tablet': ('tablet',), 'Capsule': ('capsule',), 'Injection': ('injection', 'infusion')}


def txt(v):
    return re.sub(r'\s+', ' ', str(v if v is not None else '')).strip()


def tax_checksum_ok(n):
    """เลขประจำตัวผู้เสียภาษี 13 หลัก — หลักสุดท้าย = (11 − Σ dᵢ×(13−i) mod 11) mod 10"""
    if not re.fullmatch(r'\d{13}', n):
        return False
    s = sum(int(n[i]) * (13 - i) for i in range(12))
    return (11 - s % 11) % 10 == int(n[12])


def code_of(v):
    if v is None or v == '':
        return ''
    if isinstance(v, float):
        v = int(v)
    return txt(v).replace('.0', '') if re.fullmatch(r'\d+\.0', txt(v)) else txt(v)


def company_of(v):
    s = txt(v)
    return s if s and s not in ('(blank)',) else '-'


def tpu_of(v):
    s = code_of(v)
    return s if re.fullmatch(r'\d{3,8}', s) else ''


def rows_with_header(ws, must='WORKING_CODE'):
    """คืน (header_index_map, rows) — หาแถวหัวตารางที่มีคำ must (ไฟล์ 8.4 มีแถวคำอธิบายนำหน้า)"""
    it = ws.iter_rows(values_only=True)
    for r in it:
        cells = [txt(c) for c in r]
        if must in cells:
            return {h: i for i, h in enumerate(cells) if h}, it
    return None, iter(())


# ---------- TMT / TTMT ----------
def load_tmt():
    wb = openpyxl.load_workbook(TMT_FILE, read_only=True, data_only=True)
    tmt = {}
    for sheet, key in (('MasterTMT_20260420', 'TPUCode'), ('l_ttmt_master', 'TTMTCode')):
        hdr, it = rows_with_header(wb[sheet], key)
        for r in it:
            c = code_of(r[hdr[key]])
            if not c:
                continue
            g = lambda k: txt(r[hdr[k]]) if k in hdr else ''
            tmt[c] = {'ingredient': g('ActiveIngredient'), 'strength': g('Strength'), 'form': g('Dosageform'),
                      'disp': g('DispUnit'), 'trade': g('TradeName'), 'mfr': g('Manufacturer'), 'fsn': g('FSN'),
                      'status': g('Status'), 'herb': sheet == 'l_ttmt_master'}
    return tmt


def trade_name(t):
    """FSN → ชื่อการค้า (ตัวยา ความแรง) รูปแบบ — ตัดผู้ผลิตและขนาดบรรจุท้าย (CONTEXT §ชื่อการค้าในรายงาน)"""
    fsn = t['fsn']
    if not fsn:
        return ''
    if t['mfr']:
        fsn = fsn.replace(f" ({t['mfr']})", '', 1)
    fsn = re.sub(r',\s*[^,]*\((TPU|TTMT)\)\s*$', '', fsn)
    return re.sub(r'\s*\((TPU|TTMT)\)\s*$', '', fsn).strip()


def words(s):
    s = re.sub(r'([a-z])([A-Z])', r'\1 \2', s or '')
    return {w for w in re.findall(r'[a-z]{4,}', s.lower())}


STRENGTH = re.compile(r'(\d+(?:\.\d+)?)\s*(mg|mcg|g|gm|%|iu|mu|miu|ml|meq|unit)', re.I)
# ชื่อใน Master ที่ TMT ใช้ชื่ออื่น (11/12/2569 — เดิมติดธง "ตัวยาไม่ตรง" ทั้งที่ยาตัวเดียวกัน)
SYN = {'glucose': 'dextrose', 'acetaminophen': 'paracetamol', 'acyclovir': 'aciclovir', 'methimazole': 'thiamazole',
       'glycerylguaiacolate': 'guaifenesin', 'remdisivir': 'remdesivir', 'ismo': 'isosorbide',
       'antacidgel': 'aluminium', 'phytonadione': 'phytomenadione'}
UNIT = {'mg': ('m', 1), 'mcg': ('m', 0.001), 'g': ('m', 1000), 'gm': ('m', 1000), 'iu': ('u', 1), 'unit': ('u', 1),
        'mu': ('u', 1e6), 'miu': ('u', 1e6), 'meq': ('q', 1)}
# วงเล็บคั่นได้ — KCl "500mg(6.67meq)/5ml" = 100mg/mL
RATIO = re.compile(r'(\d+(?:\.\d+)?)\s*(mg|mcg|gm|g|iu|unit|meq|miu|mu)\.?\s*(?:\([^)]*\))?\s*/\s*(\d+(?:\.\d+)?)?\s*(?:ml|g)\b', re.I)
PCT = re.compile(r'(\d+(?:\.\d+)?)\s*%')
# ขนาดบรรจุ — Master: ml/cc ที่ไม่ใช่ตัวหารความเข้มข้น · TMT: "<n> mL <ภาชนะ> (TPU)" ท้าย FSN (TPU แยกตามขนาดบรรจุ)
MASTER_VOL = re.compile(r'(?<![/\d.])(\d+(?:\.\d+)?)\s*(?:ml|cc)\b', re.I)
TMT_VOL = re.compile(r'(\d+(?:\.\d+)?)\s*(mL|L)\s+[a-z -]+\((?:TPU|TTMT)\)\s*$', re.I)


def amounts(s):
    """ความแรงเป็นชุด (มิติ, ค่า) — มวลเป็น mg (0.6mg = 600mcg) · ความเข้มข้นต่อ mL (250mg/10ml = 25mg/1mL · 2% = 20mg/mL)
    · unit = iu · ไม่เอา ml เดี่ยว (ขนาดขวด ไม่ใช่ความแรง)"""
    s = s or ''
    out = set()
    for n, u in STRENGTH.findall(s):
        if u.lower() in UNIT:
            d, f = UNIT[u.lower()]
            out.add((d, float(n) * f))
    for n, u, dn in RATIO.findall(s):
        d, f = UNIT[u.lower()]
        out.add(('c' + d, float(n) * f / float(dn or 1)))
    for n in PCT.findall(s):
        out.add(('cm', float(n) * 10))
    return out


def same_strength(a, b):
    return any(x[0] == y[0] and abs(x[1] - y[1]) <= 0.05 * max(x[1], y[1]) for x in a for y in b)


def check(master_name, t):
    """ผลตรวจ TPU กับชื่อยาใน Master — คืนรายการธง (ว่าง = ผ่าน)"""
    if t is None:
        return ['ไม่พบใน TMT']
    flags = []
    if t['status'] not in ('', '0'):
        flags.append('TMT ยกเลิกแล้ว')
    if t['herb']:
        thai = re.sub(r'[^฀-๿]', '', master_name)
        ing = re.sub(r'[^฀-๿]', '', t['ingredient'])
        if thai and ing and ing[:4] not in thai and thai[:4] not in ing:
            flags.append('ตัวยาไม่ตรง')
        return flags
    mw = words(master_name)
    mw |= {SYN[w] for w in mw if w in SYN}
    tw = words(t['ingredient']) | words(t['trade'])
    # ชื่อย่อ/สะกดต่าง (Paracetamol↔paracetamol ok · Amoxy↔amoxicillin) — เทียบ 5 ตัวแรกด้วย
    if mw and not (mw & tw) and not ({w[:5] for w in mw} & {w[:5] for w in tw}):
        flags.append('ตัวยาไม่ตรง')
    elif re.search(r'(mg|mcg|g|iu|%)\s*\+', master_name, re.I) and '+' not in t['ingredient']:
        flags.append('ตัวยาไม่ตรง')  # สูตรผสม ↔ ยาเดี่ยว (Levonorgestrel 0.15+EE 0.03 ↔ levonorgestrel 30 mcg ชนเลข 0.03 mg)
    ms = amounts(master_name)
    ts = amounts(t['strength'] + ' ' + t['fsn'])
    if ms and ts:
        if not same_strength(ms, ts):
            flags.append('ความแรงไม่ตรง')
    elif ms:  # TMT ใช้หน่วยที่ไม่รู้จัก (Lf) → วิธีเดิม เลขตรงกันตัวใดก็ได้ (Tetanus 250IU ≠ toxoid 10 Lf)
        ms0 = {float(n) for n, _ in STRENGTH.findall(master_name)}
        ts0 = {float(n) for n, _ in STRENGTH.findall(t['strength'] + ' ' + t['fsn'])}
        if ts0 and not (ms0 & ts0):
            flags.append('ความแรงไม่ตรง')
    elif re.search(r'\d\s*ml', master_name, re.I) and re.search(r'tablet|capsule', t['form'] + ' ' + t['fsn'], re.I):
        flags.append('ความแรงไม่ตรง')  # Master มีแค่ขนาด ml (ยาน้ำ) แต่ TPU เป็นเม็ด (NSS 5ml ↔ NaCl 600mg tab)
    # 11/12/2569 — ตัวตรวจไม่เทียบ ml เป็นความแรงแล้ว จึงต้องเทียบขนาดบรรจุแทน (Dextran 500ml ↔ Tears Naturale 0.8 mL · MOM 60 ↔ 240 mL)
    mv = {float(n) for n in MASTER_VOL.findall(master_name)}
    if 'inject' in t['form'].lower():  # ยาฉีด ตัวหาร = ขนาดบรรจุ (Enoxaparin 60mg/0.6ml ↔ 40 mg/0.4 mL ความเข้มข้นเท่ากันแต่คนละเข็ม)
        mv |= {float(dn) for _, _, dn in RATIO.findall(master_name) if dn and float(dn) != 1}
    tv = TMT_VOL.search(t['fsn'])
    if mv and tv and float(tv.group(1)) * (1000 if tv.group(2).upper() == 'L' else 1) not in mv:
        flags.append('ขนาดบรรจุไม่ตรง')
    # คู่ความแรงสูตรผสม "25/250mcg" · "200/50" ต้องเจอทั้งสองเลข (any-match เดิมให้ XALFLU 50/250 ผ่าน · 200/50 ไม่มีหน่วยไม่ถูกเทียบเลย)
    # ไม่เอาตัวหารปริมาตร (mg/5ml) และเศษส่วนน้ำเกลือ (D-10-1/2S)
    tnums = {float(n) for n in re.findall(r'\d+(?:\.\d+)?', t['strength'] + ' ' + t['fsn'])}
    for a, b in re.findall(r'(?<![\d.])(\d+(?:\.\d+)?)\s*/\s*(\d+(?:\.\d+)?)(?!\s*(?:ml|cc)\b)(?![\d.])', master_name, re.I):
        if max(float(a), float(b)) >= 5 and not {float(a), float(b)} <= tnums:
            flags.append('ความแรงไม่ตรง')
            break
    if 'nebul' in master_name.lower() and 'nebul' not in t['form'].lower():
        flags.append('รูปแบบยาไม่ตรง')  # Pulmicort respules ↔ MDI
    return flags


def norm_company(c):
    c = txt(c)
    for w in ('ห้างหุ้นส่วนจำกัด', 'หจก.', 'บริษัท', 'บจก.', 'จำกัด', '(มหาชน)', 'มหาชน'):
        c = c.replace(w, '')
    return re.sub(r'[\s.()]', '', c).lower()


def thai_core(s):
    return re.sub(r'ยา|แคปซูล|เม็ด|ครีม|[^฀-๿]', '', s or '')


def strict_ok(name, kind, t):
    """ผูก TPU โดยไม่มีรหัสยา (ไฟล์จัดซื้อ) — check() หลวมเกิน (Methylergometrine Maleate ↔ Chlorphenamine maleate ผ่านเพราะคำ maleate)
    จึงบังคับ: ตัวยาคำแรกของชื่อ Master อยู่ในตัวยา TMT · ความแรงต้องมีและตรง · ชนิด Tablet/Capsule/Injection ต้องตรงรูปแบบ · ยาไทยเทียบแกนชื่อ 3 ตัวแรก"""
    if t is None or check(name, t):
        return False
    tmt_text = f"{t['ingredient']} {t['trade']} {t['fsn']}"
    if t['herb'] or re.match(r'\s*[฀-๿]', name or ''):
        core = thai_core(name)
        return len(core) >= 2 and core[:3] in thai_core(tmt_text)
    first = re.findall(r'[a-z]{4,}', re.sub(r'([a-z])([A-Z])', r'\1 \2', name or '').lower())
    ing = re.findall(r'[a-z]{4,}', t['ingredient'].lower())
    # คำต่อกัน (Diclofenacsodium) ขึ้นต้นด้วยคำตัวยา หรือคำตัวยาขึ้นต้น 6 ตัวเดียวกัน — prefix 5 เดิม hydrogen↔hydrochloride ชนกัน
    if not first or not any(first[0].startswith(w) or w.startswith(first[0][:6]) for w in ing):
        return False
    form_text = (t['form'] + ' ' + t['fsn']).lower()
    low = (name or '').lower()
    if ('เคี้ยว' in low or 'chew' in low) != ('chewable' in form_text):
        return False
    if 'capsule' in low and 'capsule' not in form_text:
        return False
    ms = {float(n) for n, _ in STRENGTH.findall(name)}
    ts = {float(n) for n, _ in STRENGTH.findall(t['strength'] + ' ' + t['fsn'])}
    if ms and not (ms & ts):
        return False
    forms = FORM.get(kind)
    if forms and not any(f in (t['form'] + ' ' + t['fsn']).lower() for f in forms):
        return False
    return True


# ---------- ยาที่ต้องผูก (รหัส+บริษัท จาก Master + snapshot) ----------
def load_pairs():
    wb = openpyxl.load_workbook(LIVE, read_only=True, data_only=True)
    pairs = {}
    for sheet in MASTER_SHEETS:
        ws = wb[sheet]
        it = ws.iter_rows(values_only=True)
        hdr = [txt(c) for c in next(it)]
        ci, ki, ni, ui, qi, si = (hdr.index(h) for h in ('รหัสHosxp', 'ชนิด', 'รายการยา', 'หน่วย', 'บริษัท', 'คงเหลือหลังจ่าย'))
        for r in it:
            code = code_of(r[ci])
            if not code or txt(r[ki]) == NON_DRUG:
                continue
            key = (code, company_of(r[qi]))
            p = pairs.setdefault(key, {'name': txt(r[ni]), 'unit': txt(r[ui]), 'kind': txt(r[ki]), 'qty_oct': 0.0, 'sheets': set()})
            p['sheets'].add(sheet)
            if sheet == 'Master_ต.ค.69':
                try:
                    p['qty_oct'] += float(r[si] or 0)
                except (TypeError, ValueError):
                    pass
    return pairs


# ---------- แหล่ง TPU ----------
def collect():
    cand = defaultdict(list)   # (code, company) → [(tpu, src_kind, label)]
    taxes = defaultdict(lambda: defaultdict(set))  # company → tax → {labels}

    with open(BILL_INDEX, encoding='utf-8-sig', newline='') as f:
        for r in csv.DictReader(f):
            # ยาสมุนไพรบิลพิมพ์ TTMT แทน TPU (สเปก 5 แฟ้ม: สมุนไพรใช้ TTMTID) — user 24/12/2569
            m = re.search(r'(?:TPU|TTMT)\s*(\d{3,8})', r.get('หมายเหตุ') or '')
            if m and r.get('รหัส'):
                cand[(code_of(r['รหัส']), company_of(r['บริษัท']))].append((m.group(1), 'บิล', f"บิล {r['เลขที่บิล']}"))

    if os.path.exists(BILL_REGISTER):
        with open(BILL_REGISTER, encoding='utf-8-sig', newline='') as f:
            for r in csv.DictReader(f):
                t = tpu_of(r.get('TPU ที่ยืนยันจากรูป'))
                if t and r.get('รหัส'):
                    cand[(code_of(r['รหัส']), company_of(r['บริษัท']))].append(
                        (t, 'เอกสาร', f"บิล {txt(r['เลขบิล'])} (ทะเบียนรายบิล ตาดู)"))

    wb = openpyxl.load_workbook(USER_FILE, read_only=True, data_only=True)
    for r in wb['GPU_TPU'].iter_rows(min_row=4, values_only=True):
        code = code_of(r[2])
        if not code:
            continue
        for idx in (10, 12, 11):  # TPUID · TTMT · TMT
            t = tpu_of(r[idx]) if len(r) > idx else ''
            if t:
                ev = txt(r[13]) if len(r) > 13 else ''
                cand[(code, company_of(r[8]))].append((t, 'เอกสาร', f'ฐานข้อมูลส่วนกลางคลังยา.xlsx เอกสาร: {ev}') if ev else (t, 'user', 'ฐานข้อมูลส่วนกลางคลังยา.xlsx'))
                break

    with open(CODE_CHANGES, encoding='utf-8-sig', newline='') as f:
        old2new = {r['รหัสเดิม']: r['รหัสใหม่'] for r in csv.DictReader(f)}
    for path, label in SENT_FILES:
        if not os.path.exists(path):
            print(f'  ⚠ ไม่พบไฟล์ {path}')
            continue
        wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
        for ws in wb.worksheets:
            hdr, it = rows_with_header(ws)
            if not hdr or 'TPUID' not in hdr:
                continue
            for r in it:
                code = old2new.get(code_of(r[hdr['WORKING_CODE']]), code_of(r[hdr['WORKING_CODE']]))
                if not code:
                    continue
                comp = company_of(r[hdr['VENDOR_NAME']]) if 'VENDOR_NAME' in hdr else '-'
                t = tpu_of(r[hdr['TPUID']])
                if t and t != '99':
                    cand[(code, comp)].append((t, 'ส่งแล้ว', label))
                if 'VENDOR_TAX_ID' in hdr:
                    tax = re.sub(r'\D', '', txt(r[hdr['VENDOR_TAX_ID']]))
                    if comp != '-' and len(tax) in (9, 13):
                        taxes[comp][tax].add(label)

    wb = openpyxl.load_workbook(SELF_FILE, read_only=True, data_only=True)
    hdr, it = rows_with_header(wb['TPUID'])
    for r in it:
        code, t = code_of(r[hdr['WORKING_CODE']]), tpu_of(r[hdr['TPUID']])
        code = old2new.get(code, code)
        if code and t and t != '99':
            cand[(code, company_of(r[hdr['VENDOR_NAME']]))].append((t, 'ทำเอง', 'ทำเอง_4.xlsx'))
    return cand, taxes


def collect_purchase(pairs, tmt, cand):
    if not os.path.exists(PUR_FILE):
        print(f'  ⚠ ไม่พบไฟล์ {PUR_FILE}')
        return
    wb = openpyxl.load_workbook(PUR_FILE, read_only=True, data_only=True)
    by_comp = defaultdict(set)
    for sheet, hrow in (('รายการยา', 4), ('รายละเอียดการซื้อ', 1)):
        it = wb[sheet].iter_rows(min_row=hrow, values_only=True)
        ix = {txt(h): i for i, h in enumerate(next(it))}
        for r in it:
            t = tpu_of(r[ix['TPU']])
            if t and t != '99':
                by_comp[norm_company(r[ix['บริษัท']])].add(t)
    for (code, comp), p in pairs.items():
        for t in sorted(t for t in by_comp.get(norm_company(comp), ()) if strict_ok(p['name'], p['kind'], tmt.get(t))):
            cand[(code, comp)].append((t, 'จัดซื้อ', 'TOR จัดซื้อ 69–70'))


def main():
    print('อ่าน TMT/TTMT …')
    tmt = load_tmt()
    print(f'  TMT+TTMT {len(tmt):,} รหัส')
    print('อ่านยาใน Master + snapshot …')
    pairs = load_pairs()
    print(f'  ยา (รหัส+บริษัท) {len(pairs):,} คู่')
    print('อ่านแหล่ง TPU …')
    cand, taxes = collect()
    collect_purchase(pairs, tmt, cand)

    by_code = defaultdict(set)
    for (code, comp), lst in cand.items():
        for t, _, _ in lst:
            by_code[code].add(t)

    out, stat = [], defaultdict(int)
    for (code, comp), p in sorted(pairs.items(), key=lambda kv: (kv[0][0].zfill(10), kv[0][1])):
        lst = sorted(cand.get((code, comp), []), key=lambda x: PRIORITY[x[1]])
        distinct = []
        for t, k, lab in lst:
            if t not in [d[0] for d in distinct]:
                distinct.append((t, k, lab))
        chosen, flags = None, []
        # เลือกตัวที่ผ่านการตรวจก่อน (เรียงตามความน่าเชื่อ) — ไม่มีตัวผ่านเลยเอาตัวบนสุดพร้อมธง
        checked = [(t, k, lab, check(p['name'], tmt.get(t))) for t, k, lab in distinct]
        ok = [c for c in checked if not c[3]]
        doc = [c for c in checked if c[1] == 'เอกสาร']
        if doc:
            chosen = doc[0]
            flags += [f for f in chosen[3] if f in ('ไม่พบใน TMT', 'TMT ยกเลิกแล้ว')]
            if len(doc) > 1:
                flags.append('เอกสารขัดกัน')
        elif ok:
            chosen = ok[0]
        elif checked:
            chosen = checked[0]
            flags += chosen[3]
        # บิล = เอกสารจริง (09/12/2569 · memory tpu-evidence-real-documents) — TPU จากบิลที่เทียบ TMT ผ่าน
        # และบิลทุกใบให้เลขเดียวกัน ชนะ TOR/ไฟล์ที่เคยส่ง ไม่ติดธงขัดแย้ง
        if not doc and chosen and chosen[1] == 'บิล' and not chosen[3] \
                and all(d[0] == chosen[0] for d in distinct if d[1] == 'บิล'):
            doc = [chosen]
        tor = [d[0] for d in distinct if d[1] == 'จัดซื้อ']
        if not doc and len(tor) > 1:
            flags.append('TOR จัดซื้อได้หลาย TPU')
        if not doc and len(distinct) > len(tor) >= 1 and chosen and chosen[0] not in tor:
            flags.append('TOR จัดซื้อไม่ตรง')
        if not doc and len(distinct) > 1:
            flags.append('หลายแหล่งไม่ตรงกัน')
        if not chosen:
            flags.append('ขาด TPU')
            hint = ' · '.join(sorted(by_code.get(code, set())))
        else:
            hint = ''
        t = tmt.get(chosen[0]) if chosen else None
        status = 'ผ่าน' if chosen and not flags else ('ขาด' if not chosen else 'ตรวจ')
        stat[status] += 1
        out.append({
            'รหัส': code, 'บริษัท': comp, 'รายการยา (Master)': p['name'], 'หน่วย': p['unit'], 'ชนิด': p['kind'],
            'คงเหลือ ต.ค.69': round(p['qty_oct'], 2),
            'สถานะ': status, 'ธง': ' · '.join(dict.fromkeys(flags)),
            'TPU': chosen[0] if chosen else '', 'ที่มา': chosen[2] if chosen else '',
            'ชื่อการค้า (จาก TMT)': trade_name(t) if t else '', 'DispUnit': t['disp'] if t else '',
            'ตัวยา TMT': t['ingredient'] if t else '', 'ความแรง TMT': t['strength'] if t else '', 'ผู้ผลิต TMT': t['mfr'] if t else '',
            'ตัวเลือกอื่น': ' · '.join(f'{x[0]} ({x[2]}{"/" + ",".join(x[3]) if x[3] else ""})' for x in checked if not chosen or x[0] != chosen[0]),
            'TPU รหัสเดียวกันบริษัทอื่น': hint,
            'TPU จาก TOR จัดซื้อ': ' · '.join(tor),
        })

    os.makedirs(OUT_DIR, exist_ok=True)
    f1 = os.path.join(OUT_DIR, '_TPU_ตรวจ.csv')
    with open(f1, 'w', encoding='utf-8-sig', newline='') as f:
        w = csv.DictWriter(f, fieldnames=list(out[0].keys()))
        w.writeheader()
        w.writerows(out)

    # เลขภาษี "ผ่าน" ได้เฉพาะที่มีเอกสารจริงใน TAX_EVIDENCE (09/12/2569 — ไฟล์ที่เคยส่งผิดทั้งเลขเลื่อนแถวและเลข checksum ไม่ผ่าน
    # เช่น GPO 0994000161421 ทุกไฟล์ แต่หัวบิลจริง 0994000165315) · ไม่มีเอกสาร = "ยังไม่มีเอกสาร" ให้เห็นเลขเสนอ ไม่นำเข้า
    evidence = {}
    if os.path.exists(TAX_EVIDENCE):
        with open(TAX_EVIDENCE, encoding='utf-8-sig', newline='') as f:
            for r in csv.DictReader(f):
                raw = txt(r['เลขภาษี'])
                evidence[txt(r['บริษัท'])] = (raw if HCODE.fullmatch(raw) else re.sub(r'\D', '', raw), txt(r['หลักฐาน']))
    vend = []
    companies = sorted({c for (_, c) in pairs if c != '-'})
    for comp in companies:
        found = {t: l for t, l in taxes.get(comp, {}).items() if len(t) != 13 or tax_checksum_ok(t)}
        ranked = sorted(found.items(), key=lambda kv: -len(kv[1]))
        if comp in evidence:
            tax, doc = evidence[comp]
            vend.append({'บริษัท': comp, 'เลขภาษี': tax, 'สถานะ': 'ผ่าน', 'ที่มา': f'เอกสาร: {doc}',
                         'เลขอื่น': ' · '.join(f'{t} ({",".join(sorted(l))})' for t, l in ranked if t != tax)})
            continue
        vend.append({'บริษัท': comp, 'เลขภาษี': ranked[0][0] if ranked else '',
                     'สถานะ': 'ขาด' if not ranked else ('หลายเลข' if len(ranked) > 1 else 'ยังไม่มีเอกสาร'),
                     'ที่มา': ' · '.join(sorted(ranked[0][1])) if ranked else '',
                     'เลขอื่น': ' · '.join(f'{t} ({",".join(sorted(l))})' for t, l in ranked[1:])})
    f2 = os.path.join(OUT_DIR, '_เลขภาษีบริษัท_ตรวจ.csv')
    with open(f2, 'w', encoding='utf-8-sig', newline='') as f:
        w = csv.DictWriter(f, fieldnames=list(vend[0].keys()))
        w.writeheader()
        w.writerows(vend)

    flag_count = defaultdict(int)
    for r in out:
        for fl in filter(None, r['ธง'].split(' · ')):
            flag_count[fl] += 1
    print('')
    print(f"TPU: ผ่าน {stat['ผ่าน']:,} · ต้องตรวจ {stat['ตรวจ']:,} · ขาด {stat['ขาด']:,} (รวม {len(out):,} คู่)")
    for fl, n in sorted(flag_count.items(), key=lambda kv: -kv[1]):
        print(f'  {fl}: {n:,}')
    vs = defaultdict(int)
    for v in vend:
        vs[v['สถานะ']] += 1
    print(f"เลขภาษี: ผ่าน (มีเอกสาร) {vs['ผ่าน']} · ยังไม่มีเอกสาร {vs['ยังไม่มีเอกสาร']} · หลายเลข {vs['หลายเลข']} · ขาด {vs['ขาด']} (รวม {len(vend)} บริษัท)")
    print(f'→ {f1}')
    print(f'→ {f2}')


if __name__ == '__main__':
    sys.exit(main())
