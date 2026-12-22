# ด่านกันซ้ำ: ทะเบียน CSV ต้องไม่มีอักขระควบคุม (0x00–0x1F ยกเว้น tab/ขึ้นบรรทัด · 0x7F–0x9F) + อักขระละติน A0–FF นอกรายการอนุญาต
# ที่มา: _บันทึกผิดพลาด.csv 3 ครั้ง (16/11 · 23/11 · 14/12/2569) — เลขบิล/path ที่มี "\" เขียนผ่าน
# string ธรรมดาของ Python/heredoc แล้ว "\202" กลายเป็น 0x82 "\256" เป็น ® ทะเบียนเพี้ยนแบบเงียบ
# ใช้: python scripts/csv_ctrl_check.py            → ตรวจทะเบียน _*.csv ทั้งหมด (exit 1 = เจอ)
#      python scripts/csv_ctrl_check.py <ไฟล์> ...  → ตรวจเฉพาะไฟล์ที่ระบุ
# check-complete.py เรียก scan() ทุกครั้ง
import glob, os, re, sys

HOME = r'C:\Users\PRH0000484'
ROOTS = [os.path.join(HOME, p) for p in (r'Desktop\ยอดคงคลัง', r'Desktop\บิลยา_ตรวจรับ', r'Desktop\รวมเบิกยา')]
CTRL = re.compile(r'[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]')
# escape ฐานแปด \0–\377 ให้อักขระ U+0000–U+00FF ทั้งช่วง — ช่วง A0–FF พิมพ์ได้ (เช่น \256 → ®) จึงต้องจับแยก
# อนุญาตเฉพาะตัวที่ทะเบียนใช้จริง (นับ 22/12/2569): · × § nbsp ± ° ÷ é
LATIN = re.compile(r'[\xa1-\xa6\xa8-\xaf\xb2-\xb6\xb8-\xd6\xd8-\xe8\xea-\xf6\xf8-\xff]')
LATIN_SKIP = {'_บันทึกผิดพลาด.csv'}   # ยกตัวอย่างอักขระเพี้ยนไว้ในคำอธิบายโดยเจตนา


def registers():
    out = []
    for root in ROOTS:
        out += [p for p in glob.glob(os.path.join(glob.escape(root), '**', '_*.csv'), recursive=True)
                if '.bak' not in os.path.basename(p)]
    return sorted(out)


def hits(path):
    """[(บรรทัด, ข้อความรอบจุดเพี้ยน)] · ถอด UTF-8 ไม่ได้ = 1 รายการ บรรทัด 0"""
    with open(path, 'rb') as f:
        raw = f.read()
    try:
        text = raw.decode('utf-8-sig')
    except UnicodeDecodeError as e:
        return [(0, f'ไม่ใช่ UTF-8 (byte {e.start}) — เปิดด้วย Excel แล้วเซฟทับ?')]
    found = []
    pats = [CTRL] + ([] if os.path.basename(path) in LATIN_SKIP else [LATIN])
    for n, line in enumerate(text.splitlines(), 1):
        for m in (m for p in pats for m in p.finditer(line)):
            a = max(0, m.start() - 25)
            found.append((n, line[a:m.start()] + f'<0x{ord(m.group()):02X}>' + line[m.end():m.end() + 15]))
    return found


def scan(paths=None):
    """{path: hits} เฉพาะไฟล์ที่เจอ"""
    return {p: h for p in (paths or registers()) if (h := hits(p))}


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    paths = sys.argv[1:] or registers()
    res = scan(paths)
    for p, h in res.items():
        for n, ctx in h[:5]:
            print(f'✗ {p} บรรทัด {n}: {ctx}')
        if len(h) > 5:
            print(f'  … อีก {len(h) - 5} จุดในไฟล์นี้')
    print(f'ตรวจ {len(paths)} ไฟล์ · เจออักขระควบคุม {len(res)} ไฟล์')
    sys.exit(1 if res else 0)
