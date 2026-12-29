"""สถานะทุก loop RSI ในคำสั่งเดียว (ควรทำข้อ 3 · docs/reference-9arm-live-ai-rsi.md) — อ่านอย่างเดียว ~4 วิ

  python -B scripts/rsi-status.py          แถวเดียวต่อ loop: คะแนนล่าสุดเทียบดีสุด · เดิน/หยุด · ที่ลองแล้วไม่ได้ผลล่าสุด
  python -B scripts/rsi-status.py --bad    เฉพาะ loop ที่คะแนนแย่ลง (ไม่มี = ไม่พิมพ์อะไร)

exit 1 = มี loop แย่ลงหรืออ่านคะแนนไม่ได้
loop ที่ไม่มีสคริปต์วัดอัตโนมัติ + ค่าฐานของตัววัดสด จดมือใน Desktop\\ยอดคงคลัง\\RSI\\_คะแนนจดมือ.csv (วัดใหม่ = ต่อแถว)
"""
import csv, datetime, os, re, subprocess, sys
sys.stdout.reconfigure(encoding='utf-8')

HERE = os.path.dirname(os.path.abspath(__file__))
RSI = os.environ.get('RSI_DIR') or os.path.join(os.path.expanduser('~'), r'Desktop\ยอดคงคลัง\RSI')
STALE_DAYS = 7
LIVE = 'วันนี้ (วัดสด)'
TODAY = datetime.date.today()


def rows(name):
    with open(os.path.join(RSI, name), encoding='utf-8-sig', newline='') as f:
        return list(csv.DictReader(f))


def start(script, *args):
    return subprocess.Popen([sys.executable, '-B', os.path.join(HERE, script), *args],
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, encoding='utf-8')


def live(proc, pattern):
    out, err = proc.communicate(timeout=60)
    m = re.search(pattern, out)
    if not m:
        raise ValueError(f'อ่านผลสคริปต์ไม่ได้ (exit {proc.returncode}) {(err or out).strip()[-120:]}')
    return float(m[1].replace(',', ''))


def last_failed(md):
    """ข้อสุดท้ายในหมวด ❌ · ไฟล์ที่ไม่มีหมวด ❌ ใช้บรรทัดสุดท้ายที่ขึ้นต้นว่าไม่ได้ผล/ถอยกลับ/ไม่เวิร์ก"""
    with open(os.path.join(RSI, md), encoding='utf-8') as f:
        lines = f.read().splitlines()
    section, loose, inside = [], [], False
    for l in lines:
        if l.startswith('#'):
            inside = '❌' in l
        elif l.startswith('- ') and '(ยังไม่มี)' not in l:
            if inside:
                section.append(l)
            elif re.match(r'- (ไม่ได้ผล|ไม่เวิร์ก|ถอยกลับ)', l):
                loose.append(l)
    found = section or loose
    return re.sub(r'[*`]', '', found[-1][2:]) if found else '-'


fmt = lambda v: f'{v:,.1f}'.removesuffix('.0')


def backtest(name, ok, total):
    """เกณฑ์เดียวกับ *-backtest.py: จำนวนผ่าน แล้วแถวตรง — ไม่ใช้ % เพราะชุดสอบโตทุกรอบ เคสใหม่ไม่ผ่าน = % ตกทั้งที่สคริปต์ไม่ถอย"""
    return [(r['เวลา'], (int(r[ok]), int(r['แถวตรง'])), f'{r[ok]}/{r[total]} แถวตรง {r["แถวตรง"]}/{r["แถวทั้งหมด"]}') for r in rows(name)]


def main():
    procs = {'err': start('err-gate-metric.py'), 'static': start('tok-static.py'),
             'tok': start('tok.py', '--since', str(TODAY - datetime.timedelta(days=6)))}
    manual = {}
    for r in rows('_คะแนนจดมือ.csv'):
        manual.setdefault(r['loop'], []).append((r['เวลา'], float(r['คะแนน'])))

    def nums(sign, pairs, live_value=None):
        """[(เวลา, ค่า)] + ค่าวัดสด → [(เวลา, คะแนนยิ่งมากยิ่งดี, ข้อความ)]"""
        if not pairs:
            raise ValueError('ไม่มีคะแนนฐาน')
        pairs = pairs + ([(LIVE, live_value)] if live_value is not None else [])
        return [(t, (sign * v,), fmt(v)) for t, v in pairs]

    # ชื่อ · หน่วย · ทิศที่ดี (+1 มาก / -1 น้อย) · เป้า · ค่าแกว่งที่ยอมได้ (%) · ไฟล์ลองแล้ว · ประวัติ
    loops = [
        ('ลงบิล', 'บิลผ่าน', 1, None, 0, 'ลงบิล_ลองแล้ว.md',
         lambda: backtest('ลงบิล_backtest.csv', 'บิลผ่าน', 'บิลทั้งหมด')),
        ('ลงตรวจรับ', 'รอบผ่าน', 1, None, 0, 'ตรวจรับ_ลองแล้ว.md',
         lambda: backtest('ตรวจรับ_backtest.csv', 'รอบผ่าน', 'รอบทั้งหมด')),
        ('ด่านกันซ้ำ', 'แถวไม่มีด่าน', -1, None, 0, 'ด่านกันซ้ำ_ลองแล้ว.md',
         lambda: nums(-1, manual.get('ด่านกันซ้ำ'), live(procs['err'], r'ข้อความกฎ/ว่าง ([\d,]+)'))),
        ('อ่านใบเบิก', 'ข้อผิดเงียบ', -1, 0, 0, 'อ่านใบเบิก_ลองแล้ว.md', lambda: nums(-1, manual.get('อ่านใบเบิก'))),
        ('token ต่อครั้ง', 'เฉลี่ย 7 วัน (K)', -1, None, 3, 'token_ลองแล้ว.md',
         lambda: nums(-1, manual.get('token ต่อครั้ง'), live(procs['tok'], r'token ต่อครั้งเฉลี่ย ([\d,.]+)K'))),
        ('token ไฟล์ตอนเริ่ม', 'ตัวอักษร', -1, 35000, 0, 'token_ลองแล้ว.md',
         lambda: nums(-1, [(r['เวลา'], float(r['รวม'])) for r in rows('token_static.csv')], live(procs['static'], r'รวม\s+([\d,]+)'))),
        ('ความเร็วแอป', 'ก้อนแรก (KB)', -1, None, 0, 'ความเร็วแอป_ลองแล้ว.md', lambda: nums(-1, manual.get('ความเร็วแอป'))),
        ('หารูปยา', 'อยู่ใน 3 อันดับแรก (%)', 1, 90, 0, 'หารูปยา_ลองแล้ว.md', lambda: nums(1, manual.get('หารูปยา'))),
    ]

    only_bad, worse = '--bad' in sys.argv, 0
    for name, unit, sign, target, noise, md, get in loops:
        try:
            h = get()
            _, last, text = h[-1]
            best_t, best, best_text = max(h, key=lambda x: x[1])
            fail = last_failed(md)
            touched = datetime.date.fromtimestamp(os.path.getmtime(os.path.join(RSI, md)))
        except (OSError, ValueError, KeyError, IndexError, ZeroDivisionError, subprocess.TimeoutExpired) as e:
            worse += 1
            print(f'✗ {name}: อ่านคะแนนไม่ได้ — {type(e).__name__}: {e}')
            continue
        # วันที่ขยับล่าสุด = ไฟล์ลองแล้ว หรือคะแนนที่จดไว้ (ไม่นับค่าวัดสด เพราะได้วันนี้เสมอ)
        logged = [datetime.date.fromisoformat(t[:10]) for t, _, _ in h if t != LIVE]
        idle = (TODAY - max([touched, *logged])).days
        reached = target is not None and last[0] >= sign * target
        bad = last[0] < best[0] - abs(best[0]) * noise / 100 if noise else last < best
        worse += bad
        if only_bad and not bad:
            continue
        state = 'ถึงเป้า' if reached else f'หยุด {idle} วัน' if idle > STALE_DAYS else 'เดิน'
        mark = '✗ แย่ลง' if bad else '✓ ดีสุด' if last == best else '✓ ทรงตัว'
        line = f'{mark} {name}: {unit} {text}'
        line += f' · ดีสุด {best_text} ({best_t if best_t == LIVE else best_t[:10]})' + (f' · เป้า {fmt(target)}' if target is not None else '') + f' · {state}'
        print(line if only_bad else f'{line}\n    ไม่ได้ผลล่าสุด: {fail[:110]}')
    return 1 if worse else 0


if __name__ == '__main__':
    sys.exit(main())
