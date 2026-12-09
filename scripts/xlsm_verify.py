# ตรวจไฟล์ .xlsm หลังแก้ผ่าน COM (ขั้น 7–8 ของ /excel-com) — เทียบทีละเซลล์ + codepage/โมดูล VBA
# ใช้: python -B scripts/xlsm_verify.py <ไฟล์เดิม> <ไฟล์ที่แก้> [--plan <plan.json จาก location-moves.mjs>]
#   ไม่มี --plan = แสดงส่วนต่างอย่างเดียว (คนตัดสิน) · มี --plan = เซลล์ที่ต่างต้องอยู่ใน D/E ของแถวในแผนเท่านั้น
#   --allow <allow.json> = โหมดแผนเซลล์ + ผลคำนวณตาม (ใช้โดย inspection-entry.py) ดู verify_allow()
#   exit 0 = ผ่าน · 1 = ไม่ผ่าน (ห้ามวางกลับ)
import datetime, json, re, sys, warnings, zipfile
from collections import Counter

import olefile
import openpyxl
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
    return isinstance(got, str) and got.strip() == want


def verify_allow(orig, work, allow):
    """allow.json = {"cells": {"<ชีท>": {"P3271": ["text", "ตรวจรับแล้ว"], "Q3271": ["date", "2026-12-09"]}}}
    ผ่านเมื่อ: เซลล์ในแผนได้ค่าที่คาด (และเป็นค่าคงที่) · เซลล์อื่นที่ต่างต้องเป็นผลคำนวณตาม = สูตรข้อความเดิม
    หรืออยู่ในช่วง spill ของสูตร array ที่ข้อความเดิม · Master AQ/AR/AC เปลี่ยน = ไม่ผ่าน · error # / "ไม่ถูกต้อง" เพิ่ม = ไม่ผ่าน
    · ค่าคงที่ในสูตร array {…} ใน sheet XML เท่าเดิม · VBA codepage + โมดูลเท่าเดิม"""
    plan = {sn: {k: tuple(v) for k, v in cells.items()} for sn, cells in allow['cells'].items()}
    ok = True
    va, vb = sheet_cells(orig, True), sheet_cells(work, True)
    fa, fb = sheet_cells(orig, False), sheet_cells(work, False)
    if list(va) != list(vb):
        print('✗ รายชื่อชีทไม่เท่าเดิม')
        return False
    for sn in va:
        want = plan.get(sn, {})
        boxes = spill_boxes(fa[sn], fb[sn])
        derived, bad, planned = Counter(), [], 0
        keys = {k for k in set(va[sn]) | set(vb[sn]) if not same(va[sn].get(k), vb[sn].get(k))}
        keys |= {k for k in set(fa[sn]) | set(fb[sn]) if not same(fa[sn].get(k), fb[sn].get(k))}
        for k in sorted(keys):
            col = get_column_letter(k[1])
            addr = f'{col}{k[0]}'
            if addr in want:
                continue
            if col in PROTECT.get(sn, ()):
                bad.append(f'{addr} คอลัมน์ห้ามเปลี่ยน {va[sn].get(k)!r} → {vb[sn].get(k)!r}')
            elif is_formula(fb[sn].get(k)) and ftext(fa[sn].get(k)) == ftext(fb[sn].get(k)):
                derived[col] += 1
            elif any(r1 <= k[0] <= r2 and c1 <= k[1] <= c2 for r1, c1, r2, c2 in boxes):
                derived[col + '(spill)'] += 1
            else:
                bad.append(f'{addr} นอกแผน {fa[sn].get(k)!r} → {fb[sn].get(k)!r} (ค่า {va[sn].get(k)!r} → {vb[sn].get(k)!r})')
        for addr, exp in want.items():
            k = coordinate_to_tuple(addr)
            if not expect_ok(vb[sn].get(k), exp) or is_formula(fb[sn].get(k)):
                bad.append(f'{addr} ในแผนแต่ได้ {vb[sn].get(k)!r} (คาด {exp[1]})')
            else:
                planned += 1
        ea = sum(1 for v in va[sn].values() if isinstance(v, str) and v.startswith('#'))
        eb = sum(1 for v in vb[sn].values() if isinstance(v, str) and v.startswith('#'))
        if eb > ea:
            bad.append(f'error # เพิ่ม {ea} → {eb}')
        na = sum(1 for v in va[sn].values() if isinstance(v, str) and 'ไม่ถูกต้อง' in v)
        nb = sum(1 for v in vb[sn].values() if isinstance(v, str) and 'ไม่ถูกต้อง' in v)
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
