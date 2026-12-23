"""loop RSI ลด token (ข้อ 2) — วัดของที่โหลดทุก session + ตรวจว่า "ย้าย ไม่ลบ"

  python -B scripts/tok-static.py                     วัดขนาด (ตัวอักษร) ของที่โหลดตอนเริ่ม session
  python -B scripts/tok-static.py --check HEAD        ตรวจทุกบรรทัดที่หายจาก CLAUDE.md เทียบ git ref
                                                      ต้องมีคำต่อคำในไฟล์ปลายทาง (docs/ · skill · CONTEXT.md · memory)
  python -B scripts/tok-static.py --log "หมายเหตุ"    วัด + จดแถวใน Desktop\\ยอดคงคลัง\\RSI\\token_static.csv

ตัวเลขเป้า = "รวม" (ยิ่งน้อยยิ่งดี) · ผลจริงเป็น token ดูด้วย scripts/tok.py (เริ่ม session · token ต่อครั้ง)
กติกาตัวตรวจ: ย่อบรรทัดในที่ได้ แต่ตัวเต็มต้องย้ายไปปลายทางคำต่อคำ (แบบ code-rules-full.md) — ตก = ย้อนกลับ
"""
import argparse, csv, datetime, difflib, glob, os, re, subprocess, sys
sys.stdout.reconfigure(encoding='utf-8')

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HOME = os.path.expanduser('~')
MEM_DIR = os.path.join(HOME, r'.claude\projects\c--Users-PRH0000484-warehouse-app\memory')
RSI_DIR = os.path.join(HOME, r'Desktop\ยอดคงคลัง\RSI')
LOG = os.path.join(RSI_DIR, 'token_static.csv')
AUTO_FILES = ['CLAUDE.md']  # ไฟล์ใน repo ที่โหลดทุก session (ตรวจ --check ได้เพราะอยู่ใน git)


def read(p):
    with open(p, encoding='utf-8') as f:
        return f.read()


def skill_desc_chars(pattern):
    n = 0
    for p in glob.glob(pattern):
        m = re.search(r'^description:\s*(.*?)(?=^[\w-]+:|^---)', read(p), re.S | re.M)
        n += len(m.group(1).strip()) if m else 0
    return n


def measure():
    r = {
        'CLAUDE.md': len(read(os.path.join(ROOT, 'CLAUDE.md'))),
        'MEMORY.md': len(read(os.path.join(MEM_DIR, 'MEMORY.md'))),
        'skill โปรเจกต์': skill_desc_chars(os.path.join(ROOT, '.claude', 'skills', '*', 'SKILL.md')),
        'skill ผู้ใช้': skill_desc_chars(os.path.join(HOME, '.claude', 'skills', '*', 'SKILL.md')),
    }
    r['รวม'] = sum(r.values())
    return r


def norm(s):
    s = re.sub(r'^\s*(?:[-*]|\d+\.)\s+', '', s)
    s = re.sub(r'\]\((?:\./|docs/)', '](', s)  # ลิงก์จาก root (docs/x) กับจากใน docs/ (./x) = ที่เดียวกัน
    return re.sub(r'\s+', ' ', s).strip()


def check(ref):
    dest_files = [os.path.join(ROOT, 'CONTEXT.md'), os.path.join(ROOT, 'src', 'CLAUDE.md')]
    dest_files += glob.glob(os.path.join(ROOT, 'docs', '**', '*.md'), recursive=True)
    dest_files += glob.glob(os.path.join(ROOT, '.claude', 'skills', '**', '*.md'), recursive=True)
    dest_files += glob.glob(os.path.join(MEM_DIR, '*.md'))
    corpus = '\n'.join(norm(l) for p in dest_files for l in read(p).splitlines())
    bad = 0
    for f in AUTO_FILES:
        old = subprocess.run(['git', 'show', f'{ref}:{f}'], cwd=ROOT, capture_output=True, encoding='utf-8').stdout
        new = {norm(l) for l in read(os.path.join(ROOT, f)).splitlines()}
        for l in old.splitlines():
            n = norm(l)
            if len(n) < 20 or n in new or n.startswith('|---') or n.startswith('#'):
                continue
            # แก้ในที่แต่ไม่สั้นลง (เติมคำ) = ไม่มีอะไรหาย
            if any(len(x) >= len(n) and difflib.SequenceMatcher(None, n, x).ratio() >= 0.9 for x in new):
                continue
            if n not in corpus:
                bad += 1
                print(f'✗ {f}: บรรทัดหายแต่ไม่พบตัวเต็มในปลายทาง → {n[:120]}')
    print('✓ ทุกบรรทัดที่หายมีตัวเต็มในปลายทาง' if not bad else f'✗ ไม่ผ่าน {bad} บรรทัด — ย้อนกลับหรือย้ายตัวเต็มก่อน')
    return bad


ap = argparse.ArgumentParser()
ap.add_argument('--check', metavar='GIT_REF')
ap.add_argument('--log', metavar='หมายเหตุ')
a = ap.parse_args()

if a.check:
    sys.exit(1 if check(a.check) else 0)

r = measure()
for k, v in r.items():
    print(f'{k:16s} {v:8,d}')
if a.log is not None:
    head = subprocess.run(['git', 'rev-parse', '--short', 'HEAD'], cwd=ROOT, capture_output=True, encoding='utf-8').stdout.strip()
    dirty = subprocess.run(['git', 'status', '--porcelain', '--', *AUTO_FILES], cwd=ROOT, capture_output=True, encoding='utf-8').stdout.strip()
    new = not os.path.exists(LOG)
    with open(LOG, 'a', encoding='utf-8-sig' if new else 'utf-8', newline='') as f:
        w = csv.writer(f)
        if new:
            w.writerow(['เวลา', 'โค้ด', *r.keys(), 'หมายเหตุ'])
        w.writerow([datetime.datetime.now().strftime('%Y-%m-%d %H:%M'), head + ('+แก้ค้าง' if dirty else ''), *r.values(), a.log])
    print(f'จดแล้ว → {LOG}')
