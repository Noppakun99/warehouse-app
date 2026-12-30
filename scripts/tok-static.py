"""loop RSI ลด token (ข้อ 2) — วัดของที่โหลดทุก session + ตรวจว่า "ย้าย ไม่ลบ"

  python -B scripts/tok-static.py                     วัดขนาด (ตัวอักษร) ของที่โหลดตอนเริ่ม session
  python -B scripts/tok-static.py --check HEAD        ตรวจทุกบรรทัดที่หายจาก CLAUDE.md เทียบ git ref
                                                      ต้องมีคำต่อคำในไฟล์ปลายทาง (docs/ · skill · CONTEXT.md · memory)
  python -B scripts/tok-static.py --check-skills HEAD ตรวจ description skill โปรเจกต์ที่ย่อ: โหลดได้ · คำเรียก (Use when …) ครบ
                                                      · description เดิมทั้งก้อนย้ายไปอยู่ในเนื้อ SKILL.md
  python -B scripts/tok-static.py --check-memory <สำเนา>  ตรวจ MEMORY.md ที่ย่อเทียบสำเนาก่อนแก้ (ไม่อยู่ใน git):
                                                      ลิงก์ครบ · คำใบ้ที่ตัดอยู่ในไฟล์ปลายทาง · โครงเดิม · คำค้นหลักครบ
  python -B scripts/tok-static.py --log "หมายเหตุ"   วัด + จดแถวใน Desktop\\ยอดคงคลัง\\RSI\\token_static.csv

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
    s = re.sub(r'\]\((?:\.\./|\./|docs/)', '](', s)  # ลิงก์จาก root (docs/x) กับจากใน docs/ (./x) = ที่เดียวกัน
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


TRIGGER_MARK = re.compile(r'\b(?:Use\b|Trigger on\b|Read before\b)|ใช้เมื่อ')
TERM_SPLIT = re.compile(r'\s*(?:·|,|/|\||;|\s—\s|\sหรือ\s|\sor\s)\s*')


def frontmatter(text, strict=False):
    """strict=True = YAML ถูกต้องเต็ม (บังคับกับ skill ที่แก้) · ไม่ strict = อ่านแบบ key: value ทีละบรรทัด
    เหมือนตัวโหลดของ Claude Code (skill เดิมบางตัวมี ': ' ใน description โดยไม่ใส่ "" ก็ยังโหลดได้)"""
    import yaml
    m = re.match(r'---\r?\n(.*?)\r?\n---\r?\n?', text, re.S)
    if not m:
        return None, text
    try:
        return yaml.safe_load(m.group(1)), text[m.end():]
    except yaml.YAMLError:
        if strict:
            raise
    fm = {}
    for line in m.group(1).splitlines():
        k = re.match(r'([\w-]+):\s*(.*)$', line)
        if k:
            v = k.group(2).strip()
            if len(v) >= 2 and v[0] == v[-1] and v[0] in '"\'':
                v = v[1:-1].replace('\\\\', '\\').replace('\\"', '"') if v[0] == '"' else v[1:-1]
            fm[k.group(1)] = v
    return fm, text[m.end():]


def flat(s):
    return re.sub(r'\s+', ' ', s or '').strip().lower()


def check_skills(ref):
    """ย่อ description skill โปรเจกต์ (รอบ 6 · 23/12/2569) — 3 ด่านต่อ skill:
    1 โหลดได้: frontmatter parse ได้ · name เดิม · description ไม่ว่าง ไม่ยาวกว่าเดิม
    2 คำเรียกครบ: ทุกคำในส่วนคำเรียกเดิม (ตั้งแต่ Use/Trigger on/Read before/ใช้เมื่อ) ยังอยู่ใน description ใหม่
    3 ย้าย ไม่ลบ: description เดิมทั้งก้อนอยู่ในเนื้อ SKILL.md คำต่อคำ (โหลดเฉพาะตอนเรียกใช้)"""
    ls = subprocess.run(['git', 'ls-tree', '-r', '--name-only', ref, '.claude/skills/'], cwd=ROOT,
                        capture_output=True, encoding='utf-8').stdout.split()
    bad, before, after, changed = 0, 0, 0, 0
    for path in [p for p in ls if p.endswith('/SKILL.md') and p.count('/') == 3]:
        name = path.split('/')[2]
        old_fm, _ = frontmatter(subprocess.run(['git', 'show', f'{ref}:{path}'], cwd=ROOT,
                                               capture_output=True, encoding='utf-8').stdout)
        old = (old_fm or {}).get('description', '')
        cur = os.path.join(ROOT, path)
        errs = []
        try:
            fm, body = frontmatter(read(cur))
        except Exception as e:
            fm, body = None, ''
            errs.append(f'frontmatter พัง: {e}')
        new = (fm or {}).get('description', '') if fm else ''
        if fm is not None:
            if fm.get('name') != (old_fm or {}).get('name'):
                errs.append(f"name เปลี่ยน {(old_fm or {}).get('name')} → {fm.get('name')}")
            if not new.strip():
                errs.append('description ว่าง')
            if len(new) > len(old):
                errs.append(f'description ยาวขึ้น {len(old)} → {len(new)}')
        elif not errs:
            errs.append('ไม่มี frontmatter')
        if new != old:
            changed += 1
            try:
                frontmatter(read(cur), strict=True)
            except Exception as e:
                errs.append(f'แก้แล้วต้องเป็น YAML ถูกต้อง (ใส่ "" ครอบ description): {str(e).splitlines()[0]}')
            m = TRIGGER_MARK.search(old)
            trig = old[m.start():] if m else old
            fn = flat(new)
            miss = [t for t in (flat(x) for x in TERM_SPLIT.split(trig)) if len(t) >= 2 and t not in fn]
            if miss:
                errs.append('คำเรียกหาย: ' + ' | '.join(miss[:6]))
            if flat(old) not in flat(body):
                errs.append('description เดิมไม่อยู่ในเนื้อ SKILL.md คำต่อคำ')
        before += len(old)
        after += len(new)
        for e in errs:
            bad += 1
            print(f'✗ {name}: {e}')
    print(f'skill โปรเจกต์ {len([p for p in ls if p.endswith("/SKILL.md") and p.count("/") == 3])} ตัว · แก้ {changed} ตัว · '
          f'description {before:,} → {after:,} ตัวอักษร')
    print('✓ ผ่านทั้ง 3 ด่าน (โหลดได้ · คำเรียกครบ · ย้ายไม่ลบ)' if not bad else f'✗ ไม่ผ่าน {bad} จุด — แก้ก่อน commit')
    return bad


ENTRY = re.compile(r'^- \[(.*?)\]\(([^)]+\.md)\)\s*(?:—\s*(.*))?$')
HINT_SPLIT = re.compile(r'\s*(?:·|,|;|\s—\s|\s=\s|\s\+\s)\s*')
KEY_TERM = re.compile(r'\d{5,}|[\w.\\-]+\.(?:csv|py|xlsx|xlsm|ps1|mjs|js|json|docx|pdf)\b')


def parse_memory(text):
    """คืน (หัวข้อหมวดเรียงตามลำดับ, บรรทัดอื่นที่ไม่ใช่รายการ, {ไฟล์: (หมวด, ชื่อ, คำใบ้, บรรทัด)})"""
    heads, others, entries, cur = [], [], {}, None
    for line in text.splitlines():
        if line.startswith('## '):
            cur = line.strip()
            heads.append(cur)
        m = ENTRY.match(line)
        if m:
            entries[m.group(2)] = (cur, m.group(1), m.group(3) or '', line)
        elif line.strip() and not line.startswith('## '):
            others.append(line.strip())
    return heads, others, entries


def check_memory(snapshot):
    """ย่อ MEMORY.md (รอบ 7 · 23/12/2569) — MEMORY.md ไม่อยู่ใน git จึงเทียบกับสำเนาก่อนแก้ · 4 ด่าน:
    1 ลิงก์ครบ: ทุก (x.md) ในสำเนายังอยู่ · ไฟล์มีจริง · อยู่หมวดเดิม
    2 ย้าย ไม่ลบ: ชื่อ/ชิ้นคำใบ้เดิม (แยกด้วย · , ; — = +) ที่ไม่อยู่ในบรรทัดใหม่ ต้องมีคำต่อคำในไฟล์ memory ปลายทาง
    3 โครงเดิม: หัวข้อ ## ครบ · บรรทัดที่ไม่ใช่รายการไม่หาย
    4 คำค้นหลักห้ามหายจากบรรทัด: รหัส/เลข ≥ 5 หลัก · ชื่อไฟล์ (.csv .py .xlsx …)"""
    old_heads, old_others, old = parse_memory(read(snapshot))
    new_text = read(os.path.join(MEM_DIR, 'MEMORY.md'))
    new_heads, new_others, new = parse_memory(new_text)
    errs = []
    for h in old_heads:
        if h not in new_heads:
            errs.append(f'หัวข้อหาย: {h}')
    for o in old_others:
        if o not in new_others:
            errs.append(f'บรรทัดที่ไม่ใช่รายการหาย: {o[:80]}')
    for f, (head, title, hint, line) in old.items():
        if f not in new:
            errs.append(f'ลิงก์หาย: {f}')
            continue
        nhead, ntitle, nhint, nline = new[f]
        if not os.path.exists(os.path.join(MEM_DIR, f)):
            errs.append(f'ไฟล์ไม่มีจริง: {f}')
            continue
        if nhead != head:
            errs.append(f'{f}: ย้ายหมวด {head} → {nhead}')
        if line == nline:
            continue
        fl_new, fl_file = flat(ntitle + ' ' + nhint), flat(read(os.path.join(MEM_DIR, f)))
        for piece in [title] + HINT_SPLIT.split(hint):
            p = flat(piece)
            if len(p) >= 2 and p not in fl_new and p not in fl_file:
                errs.append(f'{f}: "{piece[:60]}" ตัดออกแต่ไม่มีในไฟล์ปลายทาง')
        for k in KEY_TERM.findall(line):
            if k not in nline:
                errs.append(f'{f}: คำค้นหลัก "{k}" หายจากบรรทัด')
    for e in errs:
        print('✗ ' + e)
    print(f'MEMORY.md {len(read(snapshot)):,} → {len(new_text):,} ตัวอักษร · รายการ {len(old)} → {len(new)} · '
          f'แก้ {sum(1 for f in old if f in new and old[f][3] != new[f][3])} บรรทัด')
    print('✓ ผ่านทั้ง 4 ด่าน (ลิงก์ครบ · ย้ายไม่ลบ · โครงเดิม · คำค้นหลักครบ)' if not errs else f'✗ ไม่ผ่าน {len(errs)} จุด — แก้ก่อน')
    return len(errs)


ap = argparse.ArgumentParser()
ap.add_argument('--check', metavar='GIT_REF')
ap.add_argument('--check-skills', metavar='GIT_REF')
ap.add_argument('--check-memory', metavar='สำเนา_MEMORY.md')
ap.add_argument('--log', metavar='หมายเหตุ')
a = ap.parse_args()

if a.check:
    sys.exit(1 if check(a.check) else 0)
if a.check_skills:
    sys.exit(1 if check_skills(a.check_skills) else 0)
if a.check_memory:
    sys.exit(1 if check_memory(a.check_memory) else 0)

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
