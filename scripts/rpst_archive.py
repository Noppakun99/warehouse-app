r"""เก็บสำเนาใบเบิกต้นฉบับของหน่วยงานภายนอก (รพ.สต. / ศูนย์บริการฯ / เทศบาล) เข้าโฟลเดอร์หน่วยงานนั้น

user สั่ง 02/12/2569: "ไฟล์เบิกยา รพสต เก็บเข้าโฟลเดอร์ รพสตนั้นทุกครั้ง"
  ต้นฉบับ  Desktop\รวมเบิกยา\ใบเบิก_รูป\<เดือน>\<ว.ด.ปป>_<หน่วยงาน>_<…>.<ext>   (คงไว้ — check-complete จับคู่กับ PDF)
  สำเนา    Desktop\รพ.สต_เบิกยา\<โฟลเดอร์หน่วยงาน>\ใบเบิกต้นฉบับ_ปีงบ<NN>\<ชื่อเดิม>
นับเฉพาะใบตั้งแต่ ต.ค.69 (ปีงบ 70) · ไม่เขียนทับไฟล์ที่มีอยู่แล้วแต่เนื้อไม่ตรง (รายงาน conflict)

ใช้:  python scripts/rpst_archive.py            (dry-run)
      python scripts/rpst_archive.py --commit   (คัดลอกจริง + cmp ทุกไฟล์)
check-complete.py ข้อ 8 เรียก pending() — เจอค้าง = ไม่ครบ
"""
import filecmp, glob, os, re, shutil, sys

HOME = r'C:\Users\PRH0000484'
REQ_IMG = os.path.join(HOME, r'Desktop\รวมเบิกยา\ใบเบิก_รูป')
RPST_XLSX = os.path.join(HOME, r'Desktop\รพ.สต_เบิกยา')

# ชื่อหน่วยงานในชื่อไฟล์รูป → โฟลเดอร์หน่วยงาน (ตรงกับ RPST_MAP ใน check-complete.py)
UNITS = {
    'ศ.1': 'ศูนย์บริการสาธารณสุข 1 (ชุมชนสินสมุทร)',
    'ศ.2': 'ศูนย์บริการสาธารณสุข 2 (ชุมชนรัตนโกสินทร์)',
    'ศ.3': 'ใบเบิกเวชภัณฑ์ ศ.3_เทศบาล',
    'ศ.4': 'รพสต.ศูนย์4 บริการสาธารณสุข 4 (สิริเวชชะพันธ์อุปถัมภ์)',
    'รพสตคูคต': 'รพ.สต.คูฅต_พี่โบว์',
    'เทศบาลนครรังสิต': 'เทศบาลนครรังสิต',
    'วัดประยูร': 'ใบเบิกยารพ.สต.วัดประยุร',
}
NAME_RE = re.compile(r'^(\d{1,2})\.(\d{1,2})\.(\d{2})_([^_]+)_')


def plan():
    """คืน list ของ (src, dst, สถานะ) สถานะ = 'ok' | 'copy' | 'conflict'"""
    out = []
    for src in sorted(glob.glob(os.path.join(REQ_IMG, '*', '*'))):
        if not os.path.isfile(src):
            continue
        m = NAME_RE.match(os.path.basename(src))
        if not m or m.group(4) not in UNITS:
            continue
        mm, yy = int(m.group(2)), int(m.group(3))
        if yy * 100 + mm < 6910:
            continue
        fy = yy + 1 if mm >= 10 else yy
        dst = os.path.join(RPST_XLSX, UNITS[m.group(4)], f'ใบเบิกต้นฉบับ_ปีงบ{fy}', os.path.basename(src))
        if not os.path.exists(dst):
            out.append((src, dst, 'copy'))
        elif filecmp.cmp(src, dst, shallow=False):
            out.append((src, dst, 'ok'))
        else:
            out.append((src, dst, 'conflict'))
    return out


def pending():
    return [r for r in plan() if r[2] != 'ok']


def main():
    commit = '--commit' in sys.argv
    rows = plan()
    n_ok = sum(1 for r in rows if r[2] == 'ok')
    for src, dst, st in rows:
        if st == 'ok':
            continue
        rel = os.path.relpath(dst, RPST_XLSX)
        if st == 'conflict':
            print(f'  ✗ conflict (ไฟล์ปลายทางมีแล้วแต่ไม่ตรง ไม่เขียนทับ): {rel}')
            continue
        if not commit:
            print(f'  … จะคัดลอก: {rel}')
            continue
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        shutil.copy2(src, dst)
        if not filecmp.cmp(src, dst, shallow=False):
            sys.exit(f'  ✗ คัดลอกแล้วเนื้อไม่ตรง: {rel}')
        n_ok += 1
        print(f'  ✓ คัดลอก: {rel}')
    todo = sum(1 for r in rows if r[2] != 'ok') if not commit else sum(1 for r in rows if r[2] == 'conflict')
    print(f'สำเนาครบ {n_ok}/{len(rows)} ไฟล์' + ('' if commit else ' (dry-run — ใส่ --commit เพื่อคัดลอก)') + (f' · ค้าง {todo}' if todo else ''))


if __name__ == '__main__':
    main()
