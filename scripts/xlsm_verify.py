# ตรวจไฟล์ .xlsm หลังแก้ผ่าน COM (ขั้น 7–8 ของ /excel-com) — เทียบทีละเซลล์ + codepage/โมดูล VBA
# ใช้: python -B scripts/xlsm_verify.py <ไฟล์เดิม> <ไฟล์ที่แก้> [--plan <plan.json จาก location-moves.mjs>]
#   ไม่มี --plan = แสดงส่วนต่างอย่างเดียว (คนตัดสิน) · มี --plan = เซลล์ที่ต่างต้องอยู่ใน D/E ของแถวในแผนเท่านั้น
#   --allow <allow.json> = โหมดแผนเซลล์ + ผลคำนวณตาม (ใช้โดย inspection-entry.py · bill-entry.py) ดู verify_allow()
#     มี "inserted" = โหมดแถวแทรก (ลงบิล: แทรกกลาง Master + ต่อท้าย รับยา/รับเข้า) เทียบหลังแปลงพิกัด work → orig
#   exit 0 = ผ่าน · 1 = ไม่ผ่าน (ห้ามวางกลับ)
import bisect, datetime, json, re, sys, warnings, zipfile
from collections import Counter

import olefile
import openpyxl
from openpyxl.formula.translate import Translator
from openpyxl.utils import coordinate_to_tuple, get_column_letter, range_boundaries
from oletools import olevba

sys.stdout.reconfigure(encoding='utf-8')
warnings.filterwarnings('ignore')


def cell_diffs(fa, fb):
    a = openpyxl.load_workbook(fa, read_only=True, data_only=True)
    b = openpyxl.load_workbook(fb, read_only=True, data_only=True)
    if a.sheetnames != b.sheetnames:
        return None
    out = []
    for sn in a.sheetnames:
        ra = list(a[sn].iter_rows(values_only=True))
        rb = list(b[sn].iter_rows(values_only=True))
        for i in range(max(len(ra), len(rb))):
            x = ra[i] if i < len(ra) else ()
            y = rb[i] if i < len(rb) else ()
            for j in range(max(len(x), len(y))):
                u = x[j] if j < len(x) else None
                v = y[j] if j < len(y) else None
                if (u or None) != (v or None) and not (isinstance(u, (int, float)) and isinstance(v, (int, float)) and abs(u - v) < 1e-9):
                    out.append((sn, f'{get_column_letter(j + 1)}{i + 1}', u, v))
    return out


def vba_info(fn):
    raw = zipfile.ZipFile(fn).read('xl/vbaProject.bin')
    d = olevba.decompress_stream(bytearray(olefile.OleFileIO(raw).openstream('VBA/dir').read()))
    i = d.find(b'\x03\x00\x02\x00\x00\x00')
    cp = int.from_bytes(d[i + 6:i + 8], 'little')
    mods = {f'{s}|{p}': c for (_, s, p, c) in olevba.VBA_Parser(fn).extract_macros()}
    return cp, mods


PROTECT = {'Master': {'AQ', 'AR', 'AC'}}  # packsize/หน่วยย่อย (REGEXREPLACE เพี้ยนเงียบ) · มูลค่าคงคลังเดือนก่อน


def norm(v):
    # ArrayFormula เทียบด้วย object — ใช้ข้อความ+ช่วงแทน (/excel-com)
    return ('{array}', v.text, v.ref) if hasattr(v, 'text') and hasattr(v, 'ref') else v


def sheet_cells(fn, data_only):
    wb = openpyxl.load_workbook(fn, read_only=True, data_only=data_only)
    out = {}
    for sn in wb.sheetnames:
        d = {}
        for i, row in enumerate(wb[sn].iter_rows(values_only=True), 1):
            for j, v in enumerate(row, 1):
                if v is not None and v != '':
                    d[(i, j)] = norm(v)
        out[sn] = d
    wb.close()
    return out


def same(u, v):
    if u == v:
        return True
    return isinstance(u, (int, float)) and isinstance(v, (int, float)) and abs(u - v) <= 1e-9 * max(1, abs(u))


def is_array(v):
    return isinstance(v, tuple) and len(v) == 3 and v[0] == '{array}'


def is_formula(v):
    return is_array(v) or (isinstance(v, str) and v.startswith('='))


def ftext(v):
    # สูตร array เทียบแค่ข้อความ — ช่วง spill ขยาย/หดตามจำนวนผลลัพธ์ได้
    return v[1] if is_array(v) else v


def spill_boxes(fa, fb):
    """ช่วง spill ของสูตร array ที่ข้อความสูตรเท่าเดิม (รวมช่วงเดิม+ช่วงใหม่) — เซลล์ในช่วงนี้ = ผลคำนวณตาม"""
    out = []
    for k, v in fb.items():
        if is_array(v) and is_array(fa.get(k)) and fa[k][1] == v[1]:
            for ref in {v[2], fa[k][2]}:
                if ':' in ref:
                    c1, r1, c2, r2 = range_boundaries(ref)
                    out.append((r1, c1, r2, c2))
    return out


def array_consts(fn):
    z = zipfile.ZipFile(fn)
    return {n: sorted(re.findall(rb'\{[0-9.,;]+\}', z.read(n))) for n in z.namelist() if n.startswith('xl/worksheets/sheet')}


def expect_ok(got, exp):
    kind, want = exp
    if kind == 'date':
        return isinstance(got, datetime.datetime) and got.date().isoformat() == want
    if kind == 'num':
        return isinstance(got, (int, float)) and not isinstance(got, bool) and abs(got - float(want)) < 1e-6
    if kind == 'key':   # รหัส/เลขบิลที่ Excel เก็บเป็นตัวเลขหรือข้อความก็ได้ (1501106 · '1501106')
        g = str(int(got)) if isinstance(got, float) and got.is_integer() else str(got).strip() if got is not None else ''
        return g == str(want)
    if kind == 'any':   # ค่าคงที่ใดก็ได้ — ผู้เรียกตรวจค่าเอง (รับเข้า = สำเนาแถว รับยา)
        return got is not None and got != ''
    return isinstance(got, str) and got.strip() == want


# อ้างอิงเซลล์ A1 (+ชื่อชีท) นอกข้อความ "…" และนอก [...] (structured ref / ไฟล์ภายนอก) — ไม่จับ LOG10( · ATAN2(
_REF = re.compile(r'"(?:[^"]|"")*"|\[(?:[^\[\]]|\[[^\[\]]*\])*\]|'
                  r"(?<![\w.$\]!'])(?P<pre>(?:'(?:[^']|'')+'|[^\s!'\"(),:;=+\-*/&<>^{}\[\]%]+)!)?"
                  r'(?P<c1>\$?[A-Z]{1,3})(?P<d1>\$?)(?P<r1>\d+)(?::(?P<c2>\$?[A-Z]{1,3})(?P<d2>\$?)(?P<r2>\d+))?(?![\w(.!])')


def ref_translator(inserted):
    """inserted = {ชีท: [แถวที่แทรกในไฟล์ work]} → (inv, tr) · inv(ชีท, n) = แถว work → แถว orig
    · tr(ข้อความสูตร, ชีทของสูตร) = เลขแถวทุก ref ที่ชี้ชีทมีแถวแทรกแปลงเป็นพิกัด orig
    (แทรกกลางตาราง Master หรือต่อท้าย รับยา ใช้สูตรเดียว: ช่วง $Y$2:$Y$1507 หลังแทรก 7 แถว → 1500)"""
    rows = {sn: sorted(set(v)) for sn, v in inserted.items() if v}

    def inv(sn, n):
        return n - bisect.bisect_right(rows[sn], n) if sn in rows else n

    cache = {}

    def tr(text, sheet):
        if (text, sheet) in cache:
            return cache[(text, sheet)]

        def sub(m):
            if m.group('c1') is None:
                return m.group(0)
            pre = m.group('pre') or ''
            sn = pre[:-1].strip("'").replace("''", "'") if pre else sheet
            if sn not in rows:
                return m.group(0)
            out = f'{pre}{m.group("c1")}{m.group("d1")}{inv(sn, int(m.group("r1")))}'
            if m.group('c2'):
                out += f':{m.group("c2")}{m.group("d2")}{inv(sn, int(m.group("r2")))}'
            return out

        cache[(text, sheet)] = out = _REF.sub(sub, text)
        return out

    return inv, tr


def remap(cells, sn, inserted, inv, tr, values=None):
    """เซลล์ work → (แถวเดิมในพิกัด orig, แถวแทรก {พิกัด work: ค่า}) · values = ค่าคำนวณของชีท (โหมดสูตร)
    → สูตรแปลง ref เป็นพิกัด orig · ข้อความที่ขึ้นต้น "=" (ค่า = ตัวข้อความ เช่นชีท context) ไม่ใช่สูตร ไม่แปลง"""
    ins = set(inserted.get(sn, ()))
    main, new = {}, {}
    for (r, c), v in cells.items():
        if r in ins:
            new[(r, c)] = v
            continue
        if values is not None and is_formula(v) and values.get((r, c)) != v:
            if is_array(v):
                c1, r1, c2, r2 = range_boundaries(v[2])
                ref = f'{get_column_letter(c1)}{inv(sn, r1)}' + (f':{get_column_letter(c2)}{inv(sn, r2)}' if ':' in v[2] else '')
                v = ('{array}', tr(v[1], sn), ref)
            else:
                v = tr(v, sn)
        main[(inv(sn, r), c)] = v
    return main, new


def check_inserted(sn, new_f, fb_raw, boxes_w, want):
    """แถวแทรก: ค่าคงที่ต้องอยู่ในแผน · สูตรต้องเท่าสูตรแถวบนที่ใกล้ที่สุดที่เป็นสูตร (ใน work) เลื่อนมาแถวนี้
    = copy Formula2R1C1 จากแถวต้นแบบ — ข้ามแถวบนที่ช่องนั้นถูกพิมพ์ทับเป็นค่า (เช่น รับยา 3315 Speeda AB/AD 11/12/2569)"""
    bad, derived = [], Counter()
    for (r, c), v in sorted(new_f.items()):
        col = get_column_letter(c)
        addr = f'{col}{r}'
        if addr in want:
            continue
        if is_formula(v):
            ra, above = next(((x, fb_raw.get((x, c))) for x in range(r - 1, max(r - 21, 1), -1)
                              if is_formula(fb_raw.get((x, c)))), (r - 1, fb_raw.get((r - 1, c))))
            if is_formula(above):
                try:
                    exp = Translator(ftext(above), origin=f'{col}{ra}').translate_formula(addr)
                except Exception:
                    exp = None
                if exp == ftext(v):
                    derived[col] += 1
                    continue
                # Master T แถวต้นแบบบวก/ลบยอดมือท้ายสูตร — bill-write.ps1 ตัดออกให้แถวใหม่ (17/12/2569)
                if (sn == 'Master' and col == 'T' and exp and exp.startswith('=_xlfn.LET(')
                        and re.sub(r'\s*[+-]\s*\d+(\.\d+)?$', '', exp) == ftext(v)):
                    derived[col + '(ตัดยอดปรับมือแถวต้นแบบ)'] += 1
                    continue
            bad.append(f'{addr} แถวแทรก สูตรไม่เท่าแถวบน {ftext(v)!r:.120} (แถว {ra} {ftext(above)!r:.120})')
        elif any(r1 <= r <= r2 and c1 <= c <= c2 for r1, c1, r2, c2 in boxes_w):
            derived[col + '(spill)'] += 1
        else:
            bad.append(f'{addr} แถวแทรก ค่าคงที่นอกแผน {v!r}')
    return bad, derived


def verify_allow(orig, work, allow):
    """allow.json = {"cells": {"<ชีท>": {"P3271": ["text", "ตรวจรับแล้ว"], "Q3271": ["date", "2026-12-09"]}},
                     "inserted": {"<ชีท>": [แถวที่แทรกในไฟล์ work]}}   ← ไม่ใส่ = ไม่มีแถวแทรก (พฤติกรรมเดิม)
    ชนิดค่าที่คาด: text · date (ISO) · num · key (ตัวเลข/ข้อความ) · any (ค่าคงที่ไม่ว่าง ผู้เรียกตรวจเอง) · พิกัดในแผน = พิกัดใน work
    ผ่านเมื่อ: เซลล์ในแผนได้ค่าที่คาด (และเป็นค่าคงที่) · เซลล์อื่นที่ต่างต้องเป็นผลคำนวณตาม = สูตรข้อความเดิม
    หรืออยู่ในช่วง spill ของสูตร array ที่ข้อความเดิม · Master AQ/AR/AC เปลี่ยน = ไม่ผ่าน · error # / "ไม่ถูกต้อง" เพิ่ม = ไม่ผ่าน
    · ค่าคงที่ในสูตร array {…} ใน sheet XML เท่าเดิม · VBA codepage + โมดูลเท่าเดิม
    แถวแทรก: แถวอื่นเทียบหลังแปลงพิกัด work → orig (ทั้งตำแหน่งเซลล์และเลขแถวใน ref ของสูตร) · ในแถวแทรก
    ค่าคงที่ต้องอยู่ในแผน สูตรต้องเท่าแถวบนเลื่อน 1 แถว (copy จากแถวต้นแบบ) — ตรวจค่าผลสูตรเป็นหน้าที่ด่านใน ps1"""
    plan = {sn: {k: tuple(v) for k, v in cells.items()} for sn, cells in allow['cells'].items()}
    inserted = {sn: sorted(set(v)) for sn, v in allow.get('inserted', {}).items()}
    inv, tr = ref_translator(inserted)
    ok = True
    va, vb_raw = sheet_cells(orig, True), sheet_cells(work, True)
    fa, fb_raw = sheet_cells(orig, False), sheet_cells(work, False)
    if list(va) != list(vb_raw):
        print('✗ รายชื่อชีทไม่เท่าเดิม')
        return False
    missing_ins = set(inserted) - set(va)
    if missing_ins:
        print(f'✗ ชีทที่มีแถวแทรกไม่มีในไฟล์: {sorted(missing_ins)}')
        return False
    for sn in va:
        want = plan.get(sn, {})
        bad = []
        if inserted:
            vb, _ = remap(vb_raw[sn], sn, inserted, inv, tr)
            fb, new_f = remap(fb_raw[sn], sn, inserted, inv, tr, vb_raw[sn])
            boxes_w = [(r1, c1, r2, c2) for v in fb_raw[sn].values() if is_array(v) and ':' in v[2]
                       for c1, r1, c2, r2 in [range_boundaries(v[2])]]
            bad, derived = check_inserted(sn, new_f, fb_raw[sn], boxes_w, want)
            ins = set(inserted.get(sn, ()))
            skip = {(inv(sn, r), c) for r, c in (coordinate_to_tuple(a) for a in want) if r not in ins}
        else:
            vb, fb = vb_raw[sn], fb_raw[sn]
            derived = Counter()
            skip = {coordinate_to_tuple(a) for a in want}
        boxes = spill_boxes(fa[sn], fb)
        planned = 0
        keys = {k for k in set(va[sn]) | set(vb) if not same(va[sn].get(k), vb.get(k))}
        keys |= {k for k in set(fa[sn]) | set(fb) if not same(fa[sn].get(k), fb.get(k))}
        for k in sorted(keys):
            col = get_column_letter(k[1])
            addr = f'{col}{k[0]}'
            if k in skip:
                continue
            if inserted.get(sn):
                addr += ' (พิกัดเดิม)'
            if col in PROTECT.get(sn, ()):
                bad.append(f'{addr} คอลัมน์ห้ามเปลี่ยน {va[sn].get(k)!r} → {vb.get(k)!r}')
            elif is_formula(fb.get(k)) and ftext(fa[sn].get(k)) == ftext(fb.get(k)):
                derived[col] += 1
            elif any(r1 <= k[0] <= r2 and c1 <= k[1] <= c2 for r1, c1, r2, c2 in boxes):
                derived[col + '(spill)'] += 1
            else:
                bad.append(f'{addr} นอกแผน {fa[sn].get(k)!r} → {fb.get(k)!r} (ค่า {va[sn].get(k)!r} → {vb.get(k)!r})')
        for addr, exp in want.items():
            k = coordinate_to_tuple(addr)
            if not expect_ok(vb_raw[sn].get(k), exp) or is_formula(fb_raw[sn].get(k)):
                bad.append(f'{addr} ในแผนแต่ได้ {vb_raw[sn].get(k)!r} (คาด {exp[0]} {exp[1]})')
            else:
                planned += 1
        ea = sum(1 for v in va[sn].values() if isinstance(v, str) and v.startswith('#'))
        eb = sum(1 for v in vb_raw[sn].values() if isinstance(v, str) and v.startswith('#'))
        if eb > ea:
            bad.append(f'error # เพิ่ม {ea} → {eb}')
        na = sum(1 for v in va[sn].values() if isinstance(v, str) and 'ไม่ถูกต้อง' in v)
        nb = sum(1 for v in vb_raw[sn].values() if isinstance(v, str) and 'ไม่ถูกต้อง' in v)
        if nb > na:
            bad.append(f'"ไม่ถูกต้อง" เพิ่ม {na} → {nb}')
        if want and planned != len(want):
            ok = False
        if planned or derived or bad:
            print(f'{sn}: ในแผน {planned}/{len(want)} · ผลคำนวณตาม {sum(derived.values())} {dict(derived) if derived else ""}')
        for b in bad[:40]:
            print(f'  ✗ {b}')
        if len(bad) > 40:
            print(f'  … อีก {len(bad) - 40}')
        ok = ok and not bad
    missing = set(plan) - set(va)
    if missing:
        print(f'✗ ชีทในแผนไม่มีในไฟล์: {sorted(missing)}')
        ok = False
    same_arr = array_consts(orig) == array_consts(work)
    print(f'ค่าคงที่ array {{…}} ใน sheet XML: {"เท่าเดิม" if same_arr else "✗ เปลี่ยน (ดู scripts/fix-stockcard-choose.ps1)"}')
    return ok and same_arr


def main():
    args = sys.argv[1:]
    if len(args) < 2:
        print(__doc__ or 'usage: xlsm_verify.py <orig> <work> [--plan plan.json | --allow allow.json]')
        return 1
    orig, work = args[0], args[1]
    if '--allow' in args:
        ok = verify_allow(orig, work, json.load(open(args[args.index('--allow') + 1], encoding='utf-8')))
        ca, ma = vba_info(orig)
        cb, mb = vba_info(work)
        print(f'VBA codepage {ca} → {cb} · โมดูล {len(ma)} → {len(mb)} · {"โค้ดเหมือนเดิม" if ma == mb else "✗ โค้ดต่าง"}')
        ok = ok and ca == cb and ma == mb
        print('✓ ผ่าน' if ok else '✗ ไม่ผ่าน — ห้ามวางกลับ')
        return 0 if ok else 1
    allowed = None
    if '--plan' in args:
        plan = json.load(open(args[args.index('--plan') + 1], encoding='utf-8'))
        allowed = set()
        for m in plan['moves']:
            for r in m['rows']:
                allowed |= {('Master', f'D{r}'), ('Master', f'E{r}')}
        for l in plan['list']:
            allowed |= {('list', f'D{l["row"]}'), ('list', f'E{l["row"]}')}

    ok = True
    diffs = cell_diffs(orig, work)
    if diffs is None:
        print('✗ รายชื่อชีทไม่เท่าเดิม')
        return 1
    print(f'เซลล์ที่ต่าง {len(diffs)}')
    for sn, addr, u, v in diffs[:60]:
        flag = '' if allowed is None or (sn, addr) in allowed else '  ✗ ไม่อยู่ในแผน'
        print(f'  {sn}!{addr}: {str(u)[:40]} → {str(v)[:40]}{flag}')
        if flag:
            ok = False
    if len(diffs) > 60:
        print(f'  … อีก {len(diffs) - 60}')
        if allowed is not None and any((sn, a) not in allowed for sn, a, _, _ in diffs[60:]):
            ok = False

    ca, ma = vba_info(orig)
    cb, mb = vba_info(work)
    same = ma == mb
    print(f'VBA codepage {ca} → {cb} · โมดูล {len(ma)} → {len(mb)} · {"โค้ดเหมือนเดิม" if same else "โค้ดต่าง"}')
    if ca != cb or not same:
        ok = False
    if allowed is None and ok:
        print('VBA ผ่าน · ไม่มี --plan — ส่วนต่างเซลล์ข้างบนคนต้องตัดสินเอง')
    else:
        print('✓ ผ่าน' if ok else '✗ ไม่ผ่าน — ห้ามวางกลับ')
    return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(main())
