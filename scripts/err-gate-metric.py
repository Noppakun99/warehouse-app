# ตัวเลขเป้า loop 3 "ความผิดพลาดซ้ำ → ด่านกันซ้ำ" (ไลฟ์ 9arm · docs/reference-9arm-live-ai-rsi.md)
# นับแถว _บันทึกผิดพลาด.csv ที่ต้นเหตุอยู่ฝั่งเรา (ไม่ใช่จัดซื้อ/บริษัท/หน่วยงาน) แต่ "กันซ้ำอย่างไร" ยังไม่อ้างด่านในโค้ด
# = ยังพึ่งข้อความกฎอย่างเดียว · ค่ายิ่งน้อยยิ่งดี · กฎแยกเป็นคำค้น (หยาบ) — เปลี่ยน EXT/GATE ต้องจดใน ด่านกันซ้ำ_ลองแล้ว.md
# ใช้: python -B scripts/err-gate-metric.py [--list]
import csv, re, sys

sys.stdout.reconfigure(encoding='utf-8')
LOG = r'C:\Users\PRH0000484\Desktop\ยอดคงคลัง\บันทึกการทำงาน\_บันทึกผิดพลาด.csv'
EXT = re.compile(r'^(จัดซื้อ|บริษัท|หน่วยงาน|ใบ PO|PO แก้|ไฟล์ส่ง|ไฟล์เดิม)')
GATE = re.compile(r'\.py|\.mjs|\.ps1|\.cjs|test|ด่าน|hook|check-complete|สคริปต์|ตัวตรวจ|xlsm_verify|po_match|verify-bill|recv_carry_check')

with open(LOG, encoding='utf-8-sig', newline='') as f:
    rows = list(csv.reader(f))[1:]
internal = [(i, r) for i, r in enumerate(rows, 2) if not EXT.match(r[7])]
rule = [(i, r) for i, r in internal if not GATE.search(r[12])]
print(f'ทั้งหมด {len(rows)} · ต้นเหตุภายนอก {len(rows) - len(internal)} · ภายใน {len(internal)} '
      f'→ มีด่านโค้ด {len(internal) - len(rule)} · ข้อความกฎ/ว่าง {len(rule)} (เป้า: ลดลง)')
if '--list' in sys.argv:
    for i, r in rule:
        print(f'{i:>4} {r[2][:12]:<12} | {r[7][:30]} | {r[12][:70]}')
