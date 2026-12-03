"""อ่านไฟล์ส่งออกแชทไลน์กลุ่ม "จัดซื้อยา" เฉพาะข้อความที่ยังไม่เคยอ่าน (อ่านอย่างเดียว ไม่แตะไลน์)

  python -B .claude/skills/procurement-line-read/scripts/read_line.py            # ข้อความใหม่ตั้งแต่อ่านครั้งก่อน
  python -B ... read_line.py --since 2026-11-24                                  # อ่านย้อนตั้งแต่วันที่
  python -B ... read_line.py --mark                                              # อ่าน+ลงทะเบียนครบแล้ว → จำจุดที่อ่าน
  python -B ... read_line.py --status                                            # บรรทัดเดียว (check-complete เรียก)
"""
import datetime, glob, json, os, re, sys

HOME = os.path.expanduser('~')
STATE = os.path.join(HOME, r'Desktop\ยอดคงคลัง\บันทึกการทำงาน\_อ่านไลน์จัดซื้อยา.json')
EXPORT_GLOB = os.path.join(glob.escape(os.path.join(HOME, 'Downloads')), '[[]LINE[]]*จัดซื้อยา*.txt')
DAY = re.compile(r'^(\d{4})\.(\d{2})\.(\d{2}) วัน')
MSG = re.compile(r'^(\d{2}):(\d{2}) (.*)$')


def latest_export():
    files = glob.glob(EXPORT_GLOB)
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


def load_state():
    if not os.path.exists(STATE):
        return {'last': '', 'seen': []}
    return json.load(open(STATE, encoding='utf-8'))


def new_messages(msgs, st):
    """หลังเวลาที่จำไว้ + นาทีเดียวกันที่ยังไม่เคยเห็น · ข้อความที่ถูกยกเลิกทีหลังไม่ทำให้นับเลื่อน (ไม่ใช้ลำดับที่)"""
    return [(t, x) for t, x in msgs if t > st['last'] or (t == st['last'] and x not in st['seen'])]


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    path, st = latest_export(), load_state()
    if not path:
        print('✗ ไม่พบไฟล์ [LINE]จัดซื้อยา*.txt ใน Downloads — ให้ user ส่งออกแชทใหม่')
        return 1
    msgs = parse(path)
    if not msgs:
        print(f'✗ อ่านข้อความไม่ได้เลยจาก {path} — รูปแบบไฟล์ส่งออกเปลี่ยน')
        return 1
    mtime = datetime.datetime.fromtimestamp(os.path.getmtime(path))
    fresh = new_messages(msgs, st)
    if '--status' in sys.argv:
        print(json.dumps({'file': os.path.basename(path), 'exported': mtime.strftime('%Y-%m-%d %H:%M'),
                          'unread': len(fresh), 'last': st['last']}, ensure_ascii=False))
        return 0
    if '--mark' in sys.argv:
        last = msgs[-1][0]
        if last < st['last']:
            print(f'✗ ไฟล์นี้ข้อความสุดท้าย {last} เก่ากว่าที่อ่านไว้ {st["last"]} — ไม่จำทับ')
            return 1
        data = {'last': last, 'seen': [x for t, x in msgs if t == last], 'file': path,
                'marked': datetime.datetime.now().strftime('%Y-%m-%d %H:%M')}
        with open(STATE + '.tmp', 'w', encoding='utf-8') as f:
            json.dump(data, f, ensure_ascii=False, indent=1)
        os.replace(STATE + '.tmp', STATE)
        print(f'✓ จำแล้ว: อ่านถึง {last}')
        return 0
    if '--since' in sys.argv:
        since = sys.argv[sys.argv.index('--since') + 1]
        show = [(t, x) for t, x in msgs if t >= since]
    else:
        show = fresh
    print(f'ไฟล์ {path}\nส่งออกเมื่อ {mtime:%d/%m/%Y %H:%M} · อ่านไว้ถึง {st["last"] or "(ยังไม่เคยอ่าน)"} · ข้อความใหม่ {len(fresh)}')
    if mtime.date() < datetime.date.today():
        print('⚠ ไฟล์ส่งออกไม่ใช่ของวันนี้ — ขอ user ส่งออกแชทใหม่ก่อนสรุปว่าไม่มีเรื่องใหม่')
    day = ''
    for t, x in show:
        if t[:10] != day:
            day = t[:10]
            print(f'\n=== {day}')
        print(f'{t[11:]} {x}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
