"""อ่านไฟล์ส่งออกแชทไลน์ (จัดซื้อยา · แชทหัวหน้า · NeoHos · ห้องยา · INVS Community) เฉพาะข้อความที่ยังไม่เคยอ่าน (อ่านอย่างเดียว ไม่แตะไลน์)

จัดซื้อยา · หัวหน้า · neohos ดึงเองจากส่วนขยาย LINE ใน Chrome 9223 (line_ext_read.cjs) · ห้องยา · invs ไม่มีในส่วนขยาย user ส่งออกแชทเอง
แล้วสคริปต์นี้หาไฟล์ล่าสุดใน Downloads + จำจุดที่อ่านแยกรายกลุ่ม

  python -B .claude/skills/procurement-line-read/scripts/read_line.py --all            # คำสั่งเดียวจบ: ดึงจาก Chrome แล้วแสดงข้อความใหม่ทั้ง 5 แชท
  python -B .claude/skills/procurement-line-read/scripts/read_line.py                  # จัดซื้อยา: ข้อความใหม่
  python -B ... read_line.py --group หัวหน้า                                           # กลุ่มอื่น (จัดซื้อยา · หัวหน้า · neohos · ห้องยา · invs)
  python -B ... read_line.py --since 2026-11-24                                        # อ่านย้อนตั้งแต่วันที่
  python -B ... read_line.py --mark                                                    # อ่าน+ลงทะเบียนครบแล้ว → จำจุดที่อ่าน
  python -B ... read_line.py --status                                                  # บรรทัดเดียว (check-complete เรียก)
  python -B ... read_line.py --status-all                                              # ทุกกลุ่ม บรรทัดละกลุ่ม
"""
import datetime, glob, json, os, re, subprocess, sys

HOME = os.path.expanduser('~')
STATE_DIR = os.path.join(HOME, r'Desktop\ยอดคงคลัง\บันทึกการทำงาน')
DOWNLOADS = glob.escape(os.path.join(HOME, 'Downloads'))
# key → (คำในชื่อไฟล์ส่งออก, ไฟล์จำจุดอ่าน, ชื่อที่แสดง) · user เลือก 3 แชทนี้ 04/12/2569
GROUPS = {
    'จัดซื้อยา': ('จัดซื้อยา', '_อ่านไลน์จัดซื้อยา.json', 'กลุ่มจัดซื้อยา'),
    'หัวหน้า': ('Papassara', '_อ่านไลน์หัวหน้า.json', 'แชทหัวหน้า (Bow Papassara)'),
    'neohos': ('NeoHos', '_อ่านไลน์NeoHos.json', 'กลุ่ม NeoHos รพ.ประชาธิปัตย์'),
    'ห้องยา': ('ห้องยาธรรมดา', '_อ่านไลน์ห้องยา.json', 'กลุ่มห้องยาธรรมดาที่ไหนนน'),  # user เพิ่ม 04/12/2569
    'เบิก': ('กลุ่มเบิกยา', '_อ่านไลน์เบิก.json', 'กลุ่มเบิกยา/น้ำเกลือ/ถุงซองซิบ รพ.'),  # user เพิ่ม 22/12/2569 — หน่วยงานใน รพ. ส่งเบิก/ถามของ · โน้ตกลุ่มมีลิงก์ใบเบิกเปล่า
    'invs': ('INVS Community', '_อ่านไลน์INVS.json', 'กลุ่ม INVS Community (DMSIC)'),  # user เพิ่ม 14/12/2569 — ประกาศ/ถามตอบโปรแกรม INVS + ส่ง 5 แฟ้ม
}
CHROME = ('จัดซื้อยา', 'หัวหน้า', 'neohos', 'เบิก')  # ตรงกับ GROUPS ใน line_ext_read.cjs
DAY = re.compile(r'^(\d{4})\.(\d{2})\.(\d{2}) วัน')
MSG = re.compile(r'^(\d{2}):(\d{2}) (.*)$')


def latest_export(key):
    files = glob.glob(os.path.join(DOWNLOADS, f'[[]LINE[]]*{GROUPS[key][0]}*.txt'))
    return max(files, key=os.path.getmtime) if files else None


def parse(path):
    """[(เวลา 'YYYY-MM-DD HH:MM', ข้อความ)] — บรรทัดต่อของข้อความยาวรวมกับข้อความก่อนหน้า"""
    out, day = [], None
    for line in open(path, encoding='utf-8-sig').read().splitlines():
        d = DAY.match(line)
        if d:
            day = '-'.join(d.groups())
            continue
        m = MSG.match(line)
        if m and day:
            out.append([f'{day} {m.group(1)}:{m.group(2)}', m.group(3)])
        elif out:
            out[-1][1] += '\n' + line
    return [(t, x.rstrip()) for t, x in out]


def state_path(key):
    return os.path.join(STATE_DIR, GROUPS[key][1])


def load_state(key):
    if not os.path.exists(state_path(key)):
        return {'last': '', 'seen': []}
    return json.load(open(state_path(key), encoding='utf-8'))


def new_messages(msgs, st):
    """หลังเวลาที่จำไว้ + นาทีเดียวกันที่ยังไม่เคยเห็น · ข้อความที่ถูกยกเลิกทีหลังไม่ทำให้นับเลื่อน (ไม่ใช้ลำดับที่)"""
    return [(t, x) for t, x in msgs if t > st['last'] or (t == st['last'] and x not in st['seen'])]


def status(key):
    """สถานะกลุ่มเดียว · None = ยังไม่มีไฟล์ส่งออกใน Downloads"""
    path = latest_export(key)
    if not path:
        return None
    msgs, st = parse(path), load_state(key)
    mtime = datetime.datetime.fromtimestamp(os.path.getmtime(path))
    return {'group': key, 'name': GROUPS[key][2], 'file': os.path.basename(path),
            'exported': mtime.strftime('%Y-%m-%d %H:%M'), 'unread': len(new_messages(msgs, st)),
            'last': st['last'], 'newest': msgs[-1][0] if msgs else ''}


def fetch_chrome():
    try:
        p = subprocess.run(['node', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'line_ext_read.cjs')],
                           capture_output=True, text=True, encoding='utf-8', timeout=600)
        print((p.stdout + p.stderr).strip())
        good = p.returncode == 0
    except (OSError, subprocess.TimeoutExpired) as e:
        print(f'✗ {e}')
        good = False
    if not good:
        print('⚠ ดึงจาก Chrome ไม่ครบ — กลุ่มที่ขึ้น ✗ ใช้ไฟล์เดิม ห้ามสรุปว่าไม่มีเรื่องใหม่')
    return good


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    if '--all' in sys.argv:
        if '--mark' in sys.argv or '--group' in sys.argv:
            print('✗ --all ใช้คู่กับ --mark/--group ไม่ได้ — mark ทีละกลุ่มหลังลงทะเบียนแล้ว')
            return 1
        rc = 0 if fetch_chrome() else 1
        for key in GROUPS:
            print('\n' + '-' * 60)
            rc = show_group(key) or rc
        return rc
    if '--status-all' in sys.argv:
        for key in GROUPS:
            print(json.dumps(status(key) or {'group': key, 'name': GROUPS[key][2], 'file': None}, ensure_ascii=False))
        return 0
    key = sys.argv[sys.argv.index('--group') + 1] if '--group' in sys.argv else 'จัดซื้อยา'
    if key not in GROUPS:
        print(f'✗ ไม่รู้จักกลุ่ม {key} — มี: {" · ".join(GROUPS)}')
        return 1
    return show_group(key)


def show_group(key):
    name = GROUPS[key][2]
    path, st = latest_export(key), load_state(key)
    if not path:
        print(f'✗ ไม่พบไฟล์ส่งออก{name} ([LINE]*{GROUPS[key][0]}*.txt) ใน Downloads — ให้ user ส่งออกแชทใหม่')
        return 1
    msgs = parse(path)
    if not msgs:
        print(f'✗ อ่านข้อความไม่ได้เลยจาก {path} — รูปแบบไฟล์ส่งออกเปลี่ยน')
        return 1
    mtime = datetime.datetime.fromtimestamp(os.path.getmtime(path))
    fresh = new_messages(msgs, st)
    if '--status' in sys.argv:
        print(json.dumps(status(key), ensure_ascii=False))
        return 0
    if '--mark' in sys.argv:
        last = msgs[-1][0]
        if last < st['last']:
            print(f'✗ ไฟล์นี้ข้อความสุดท้าย {last} เก่ากว่าที่อ่านไว้ {st["last"]} — ไม่จำทับ')
            return 1
        data = {'last': last, 'seen': [x for t, x in msgs if t == last], 'file': path,
                'marked': datetime.datetime.now().strftime('%Y-%m-%d %H:%M')}
        with open(state_path(key) + '.tmp', 'w', encoding='utf-8') as f:
            json.dump(data, f, ensure_ascii=False, indent=1)
        os.replace(state_path(key) + '.tmp', state_path(key))
        print(f'✓ {name} จำแล้ว: อ่านถึง {last}')
        return 0
    if '--since' in sys.argv:
        since = sys.argv[sys.argv.index('--since') + 1]
        show = [(t, x) for t, x in msgs if t >= since]
    else:
        show = fresh
    print(f'{name}\nไฟล์ {path}\nส่งออกเมื่อ {mtime:%d/%m/%Y %H:%M} · อ่านไว้ถึง {st["last"] or "(ยังไม่เคยอ่าน)"} · ข้อความใหม่ {len(fresh)}')
    if mtime.date() < datetime.date.today():
        how = 'รัน --all ดึงจาก Chrome' if key in CHROME else 'ขอ user ส่งออกแชทใหม่'
        print(f'⚠ ไฟล์แชทไม่ใช่ของวันนี้ — {how} ก่อนสรุปว่าไม่มีเรื่องใหม่')
    if not st['last'] and '--since' not in sys.argv:
        print('⚠ ยังไม่เคยอ่านกลุ่มนี้ — ไม่แสดงประวัติทั้งหมด ใช้ --since YYYY-MM-DD อ่านช่วงที่ต้องการ แล้ว --mark ตั้งจุดเริ่ม')
        return 0
    day = ''
    for t, x in show:
        if t[:10] != day:
            day = t[:10]
            print(f'\n=== {day}')
        print(f'{t[11:]} {x}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
