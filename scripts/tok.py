"""วัด token จาก log ของ Claude Code ต่อ session — ใช้เทียบผลก่อน/หลังปรับลด token

  python -B scripts/tok.py                        30 session ล่าสุด
  python -B scripts/tok.py --since 2026-11-05     session ที่เริ่มตั้งแต่วันนั้น
  python -B scripts/tok.py --until 2026-11-04     session ที่เริ่มถึงวันนั้น
  python -B scripts/tok.py --detail [--top 20]    เพิ่มรายการ session + คำสั่ง/สกิลไหนกิน token (เฉพาะช่วงที่เลือก)

ตัวชี้วัดหลัก: token ต่อครั้ง = (input + cache read + cache write) ÷ จำนวนครั้งที่เรียกโมเดล

วิธีแจก token ให้แต่ละคำสั่ง (29/12/2569): context ที่โตขึ้นระหว่างการเรียก 2 ครั้ง = ของที่เพิ่มเข้ามาช่วงนั้น
  ใส่ครั้งแรก = token ที่คำสั่งนั้นเพิ่ม · รวมส่งซ้ำ = ใส่ครั้งแรก × จำนวนครั้งที่ถูกส่งซ้ำจนจบ session/ย่อบริบท
  ผลรวม "รวมส่งซ้ำ" ทุกแถวต้องเท่ายอด token จริง (สคริปต์ตรวจเอง ไม่เท่า = exit 1)
session ที่เปิดต่อจากเดิมคัดลอกประวัติเก่ามาด้วย → การเรียกที่ซ้ำข้ามไฟล์นับครั้งเดียว (ก่อน 29/12/2569 นับซ้ำ)
"""
import argparse, collections, datetime, glob, json, os, re, sys
from concurrent.futures import ProcessPoolExecutor

LOG_DIR = os.path.expanduser(r'~\.claude\projects\c--Users-PRH0000484-warehouse-app')
HANDOFF_AT = 250_000
# token ต่อตัวอักษร วัดจาก log 23–29/12/2569 (1,702 ผลเครื่องมือ · คลาด p10–p90 = 0.89–1.14 เท่า)
TOK_ASCII, TOK_THAI, TOK_IMAGE = 0.513, 1.112, 1279
START, COMPACT, THINK, TYPED, USER, OTHER = (
    'เริ่ม session (CLAUDE.md + memory + เครื่องมือ)', 'บริบทหลังย่อ (compact)', 'Claude: คิด + ตอบ',
    'Claude: พิมพ์คำสั่ง/ไฟล์', 'ข้อความ user + แจ้งเตือนระบบ', 'ระบบแทรกอื่นๆ')
SCRIPT = re.compile(r'([\w\-.\u0E00-\u0E7F]+\.(?:py|mjs|cjs|ps1|js|sh))\b')


def est(s):
    a = sum(ch < '\x80' for ch in s)
    return a * TOK_ASCII + (len(s) - a) * TOK_THAI


def est_content(x):
    if isinstance(x, str): return est(x)
    return sum(TOK_IMAGE if p.get('type') == 'image' else est(p.get('text') or '') for p in (x or []) if isinstance(p, dict))


def tool_key(name, inp):
    if name in ('Bash', 'PowerShell'):
        cmd = inp.get('command') or ''
        if re.search(r'\bpython3?\b[^\n|;&]*(<<|\s-c\s)', cmd): return f'{name}: python เขียนสด'
        m = re.search(r'\bnpm run ([\w:\-]+)', cmd)
        if m: return f'{name}: npm run {m[1]}'
        m = re.search(r'(?:\b(?:python3?|node|npx|bash)\b|-File|&)\s[^\n|;]*?' + SCRIPT.pattern, cmd)
        if m: return f'{name}: {m[1]}'
        words = [w for part in re.split(r'[;\n|]|&&', cmd) for w in [part.strip().split(' ')[0]] if w]
        words = [w for w in words if '=' not in w and w not in ('cd', 'export', 'echo', 'Set-Location')]
        return f'{name}: {words[0][:24] if words else "อื่นๆ"}'
    if name == 'Read':
        p = (inp.get('file_path') or '').replace('\\', '/')
        if re.search(r'\.(jpe?g|png|webp|gif|bmp)$', p, re.I): return 'Read: รูป'
        m = re.search(r'skills/([^/]+)/SKILL\.md$', p)
        return f'Read: สกิล {m[1]}' if m else 'Read: ' + (p.rsplit('/', 1)[-1] or '?')
    if name.startswith('mcp__'): return 'MCP: ' + '/'.join(name.split('__')[1:])
    return name


def parse(path):
    """อ่าน log 1 ไฟล์ → การเรียกโมเดลแต่ละครั้ง + ของที่เพิ่มเข้า context หลังการเรียกนั้น"""
    calls = []; cur = None; id2key = {}
    for line in open(path, encoding='utf-8', errors='replace'):
        if '"type":"api-request' in line[:300]: continue
        try: o = json.loads(line)
        except Exception: continue
        if o.get('isSidechain') and 'subagents' not in path: continue
        t = o.get('type'); m = o.get('message') or {}; c = m.get('content')
        if t == 'assistant' and m.get('usage') and m.get('id'):
            if not cur or cur['id'] != m['id']:
                cur = dict(id=m['id'], items=[], typed=0, att=collections.Counter()); calls.append(cur)
            u = m['usage']; cur['ts'] = o.get('timestamp') or ''
            cur['cw'] = u.get('cache_creation_input_tokens') or 0; cur['cr'] = u.get('cache_read_input_tokens') or 0
            cur['ctx'] = (u.get('input_tokens') or 0) + cur['cw'] + cur['cr']; cur['out'] = u.get('output_tokens') or 0
            for b in c if isinstance(c, list) else []:
                if b.get('type') == 'tool_use':
                    id2key[b.get('id')] = tool_key(b.get('name') or '?', b.get('input') or {})
                    cur['typed'] += est(json.dumps(b.get('input') or {}, ensure_ascii=False))
        elif not cur: continue
        elif t == 'attachment':
            a = o.get('attachment') or {}; cur['att'][a.get('type')] += est(json.dumps(a, ensure_ascii=False))
        elif t == 'user':
            for b in [{'type': 'text', 'text': c}] if isinstance(c, str) else c or []:
                if b.get('type') == 'tool_result':
                    cur['items'].append((id2key.get(b.get('tool_use_id'), '?'), est_content(b.get('content'))))
                elif b.get('type') == 'image': cur['items'].append((USER, TOK_IMAGE))
                else:
                    s = b.get('text') or ''; k = re.match(r'\s*Base directory for this skill: .*?([^\\/\n]+)\s*\n', s)
                    cur['items'].append((f'สกิล /{k[1]}' if k else USER, est(s)))
    return path, calls


def attribute(calls, own):
    """แจก ctx ของการเรียกที่นับ (own) ให้แต่ละแหล่ง → {แหล่ง: [ใส่ครั้งแรก, รวมส่งซ้ำ, จำนวนครั้ง]}"""
    after = [0] * (len(calls) + 1)
    for i in range(len(calls) - 1, -1, -1): after[i] = after[i + 1] + own[i]
    cuts = [i for i in range(1, len(calls)) if calls[i]['ctx'] < calls[i - 1]['ctx'] * 0.8] + [len(calls)]
    src = collections.defaultdict(lambda: [0.0, 0.0, 0]); start = 0

    def add(key, tok, i, end, count=1):
        s = src[key]; sent = after[i] - after[end]
        if own[i - 1] or i == 0: s[0] += tok; s[2] += count
        s[1] += tok * sent
    for end in cuts:
        add(START if start == 0 else COMPACT, calls[start]['ctx'], start, end)
        for i in range(start + 1, end):
            p = calls[i - 1]; inc = calls[i]['ctx'] - p['ctx']
            out = min(p['out'], max(inc, 0)); typed = min(p['typed'], out)
            add(TYPED, typed, i, end); add(THINK, out - typed, i, end)
            rest = inc - out; total = sum(v for _, v in p['items'])
            # ส่วนต่างเล็กน้อย = ค่าประมาณคลาด เกลี่ยให้ผลเครื่องมือ · เกิน 20% = มีของที่ระบบแทรกเอง
            scale = rest / total if total and 0 < rest <= total * 1.2 else (1 if rest > 0 else 0)
            for k, v in p['items']: add(k, v * scale, i, end)
            left = rest - total * scale
            if abs(left) > 0.5:
                big = p['att'].most_common(1)
                add(f'ระบบแทรก: {big[0][0]}' if left > 1500 and big and big[0][1] > 1000 else OTHER, left, i, end)
        start = end
    return src


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    ap = argparse.ArgumentParser()
    ap.add_argument('--since', help='YYYY-MM-DD')
    ap.add_argument('--until', help='YYYY-MM-DD')
    ap.add_argument('--last', type=int, default=30, help='จำนวน session ล่าสุด เมื่อไม่ใส่ช่วงวันที่')
    ap.add_argument('--detail', action='store_true')
    ap.add_argument('--top', type=int, default=20, help='จำนวนแถวในตาราง --detail')
    args = ap.parse_args()

    files = sorted(glob.glob(os.path.join(LOG_DIR, '*.jsonl')), key=os.path.getmtime)
    # อ่านเผื่อก่อนช่วงเล็กน้อย เพื่อรู้ว่าการเรียกไหนเป็นประวัติที่คัดลอกมาจาก session ก่อนหน้า
    if args.since:
        lim = (datetime.datetime.fromisoformat(args.since) - datetime.timedelta(days=3)).timestamp()
        files = [f for f in files if os.path.getmtime(f) >= lim]
    elif not args.until: files = files[-(args.last + 20):]

    with ProcessPoolExecutor(min(4, os.cpu_count() or 1)) as ex:
        parsed = list(ex.map(parse, files, chunksize=4))
        seen = set(); rows = []
        for path, calls in parsed:
            own = [int(c['id'] not in seen) for c in calls]; seen.update(c['id'] for c in calls)
            mine = [c for c, o in zip(calls, own) if o]
            if not mine: continue
            ts = [datetime.datetime.fromisoformat(c['ts'].replace('Z', '+00:00')) for c in mine if c['ts']]
            rows.append(dict(path=path, id=os.path.basename(path)[:8], date=mine[0]['ts'][:10], calls=len(mine), copied=len(calls) - len(mine),
                             first=calls[0]['ctx'], peak=max(c['ctx'] for c in mine), total=sum(c['ctx'] for c in mine),
                             cw=sum(c['cw'] for c in mine), cr=sum(c['cr'] for c in mine), out=sum(c['out'] for c in mine),
                             cold=sum((b - a).total_seconds() > 3600 for a, b in zip(ts, ts[1:])), src=attribute(calls, own)))
        if args.since or args.until:
            rows = [r for r in rows if (not args.since or r['date'] >= args.since) and (not args.until or r['date'] <= args.until)]
        else: rows = rows[-args.last:]
        if not rows: sys.exit('ยังไม่มี session ในช่วงนี้')
        subs = [f for r in rows for f in glob.glob(os.path.join(r['path'][:-6], 'subagents', '*.jsonl'))] if args.detail else []
        workers = [w for _, w in ex.map(parse, subs)] if subs else []

    n = len(rows); calls = sum(r['calls'] for r in rows); total = sum(r['total'] for r in rows)
    if args.detail:
        print('session   วันที่       ครั้ง  เริ่ม(K)  สูงสุด(K)  ต่อครั้ง(K)  เว้น>1ชม.')
        for r in rows:
            print(f"{r['id']} {r['date']} {r['calls']:6d} {r['first']//1000:7d} {r['peak']//1000:9d} {r['total']//r['calls']//1000:10d} {r['cold']:8d}")
        print()
    print(f"ช่วง {min(r['date'] for r in rows)} ถึง {max(r['date'] for r in rows)} · {n} session · เรียกโมเดล {calls:,} ครั้ง"
          f" (ตัดประวัติที่คัดลอกมา {sum(r['copied'] for r in rows):,} ครั้ง)")
    print(f"เริ่ม session เฉลี่ย {sum(r['first'] for r in rows)//n//1000}K · สูงสุดเฉลี่ย {sum(r['peak'] for r in rows)//n//1000}K")
    print(f"token ต่อครั้งเฉลี่ย {total//calls//1000}K · ครั้งต่อ session {calls//n}")
    print(f"เกิน {HANDOFF_AT//1000}K: {sum(r['peak'] > HANDOFF_AT for r in rows)}/{n} · เกิน 300K: {sum(r['peak'] > 300_000 for r in rows)}/{n}")
    print(f"cache read {sum(r['cr'] for r in rows)/1e6:,.1f}M · cache write {sum(r['cw'] for r in rows)/1e6:,.1f}M · output {sum(r['out'] for r in rows)/1e6:,.1f}M · เว้น>1ชม. {sum(r['cold'] for r in rows)} ครั้ง")
    if not args.detail: return

    agg = collections.defaultdict(lambda: [0.0, 0.0, 0, 0])
    for r in rows:
        for k, (a, b, c) in r['src'].items():
            s = agg[k]; s[0] += a; s[1] += b; s[2] += c; s[3] += 1
    print(f'\nอะไรกิน token (รวมส่งซ้ำ {total/1e6:,.1f}M = 100%):')
    print('  สัดส่วน  รวมส่งซ้ำ(M)  ใส่ครั้งแรก(K)  จำนวน  session  เฉลี่ย/ครั้ง  แหล่ง')
    ranked = sorted(agg.items(), key=lambda x: -x[1][1])
    for k, (a, b, c, s) in ranked[:args.top]:
        print(f"  {b/total*100:6.1f}%  {b/1e6:11,.1f}  {a/1000:13,.0f}  {c:6,d}  {s:7d}  {a/max(c,1):11,.0f}  {k}")
    rest = ranked[args.top:]
    if rest: print(f"  {sum(v[1] for _, v in rest)/total*100:6.1f}%  {sum(v[1] for _, v in rest)/1e6:11,.1f}  อีก {len(rest)} แหล่ง (--top {len(ranked)})")
    if workers:
        wt = sum(c['ctx'] for w in workers for c in w)
        print(f"\nAI ตัวย่อย (ไม่รวมในตาราง): {len(workers)} ตัว · เรียกโมเดล {sum(map(len, workers)):,} ครั้ง · {wt/1e6:,.1f}M token = {wt/total*100:.1f}% ของงานหลัก")
    diff = sum(v[1] for v in agg.values()) - total
    if abs(diff) > max(1000, total * 1e-6):
        sys.exit(f'✗ ผลรวมรายแหล่งไม่เท่ายอดจริง ต่าง {diff:,.0f} token — ห้ามใช้ตาราง')
    print('✓ ผลรวมรายแหล่ง = ยอด token จริง')


if __name__ == '__main__':
    main()
