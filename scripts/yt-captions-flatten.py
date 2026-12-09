"""แปลงซับ YouTube json3 (จาก yt-captions-cdp.cjs) เป็นข้อความแบ่งช่วง 30 วินาที [ชม:นาที:วินาที]
ใช้: python -B scripts/yt-captions-flatten.py <in.json> <out.txt>
"""
import json
import sys

d = json.load(open(sys.argv[1], encoding='utf-8'))
chunks = {}
for e in d.get('events', []):
    t = ''.join(s.get('utf8', '') for s in e.get('segs', []) if s).replace('\n', ' ').strip()
    if t:
        chunks.setdefault(e['tStartMs'] // 1000 // 30 * 30, []).append(t)
with open(sys.argv[2], 'w', encoding='utf-8') as f:
    for k in sorted(chunks):
        f.write(f"[{k // 3600}:{k % 3600 // 60:02d}:{k % 60:02d}] {' '.join(chunks[k])}\n")
print(len(chunks), 'ช่วง')
