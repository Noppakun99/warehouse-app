# Handoff — ใบเบิกฉบับ 01/12 ขึ้น Drive · mockup ช่องค้นหา · ถัดไป Stockcard (01/12/2569 ค่ำ รอบ 2)

ต่อจาก [handoff-2026-12-01-inspection-7-bills.md](handoff-2026-12-01-inspection-7-bills.md) · ไฟล์นี้อัปเดตทับฉบับค่ำรอบแรก · คิวงานถาวร = memory `work-queue.md`

## 1. โจทย์ (user สั่ง 01/12/2569)
1. ~~หน้ายาไม่เคลื่อนไหวตาม mockup~~ ✅ · ~~เมนูแบบฟอร์มถอด 6 ใบ~~ ✅ (session ก่อน · ยังไม่ commit)
2. ✅ เช็คลิงก์ใบเบิกที่แจ้งกลุ่มไลน์ → ทำ PDF ใหม่ 3 ใบ อัปโหลดทับบน Drive + ร่างข้อความไลน์ · ใบเปล่าเลิกแจก · ใบห้องยาใบสองเอาออกจากข้อความ (ห้องยาพิมพ์ผ่านแอป)
3. ✅ ผู้ตรวจรับเซ็น ตร.70/020
4. ⏳ **mockup ช่องค้นหารวม (CommandPalette) ตอนยังไม่พิมพ์** — ทำแล้ว รอ user เคาะ (คิวข้อ 40)
5. ⏳ **"ทำฐานข้อมูลคลังยาต่อ" = Stockcard "ไม่ตรงระหว่างทาง"** (user เลือก 01/12 · คิวข้อ 11) — ยังไม่เริ่ม
6. user ถาม "งานแอปเหลืออะไรบ้าง" — ยังไม่ได้ตอบเป็นรายการ (ดู §6 ข้อ 3)

## 2. สถานะ
- **ใบเบิก**: PDF ฉบับ 01/12/2569 (`buildPrintedReqFormHtml` → esbuild bundle + Playwright) อยู่ `Desktop\ยอดคงคลัง\ใบเบิก_ฉบับปัจจุบัน\` · ฉบับ 16/10 → `ใบเบิกฉบับเก่า\ฉบับ_16.10.2569\` · ใบเปล่า docx/pdf → `ใบเบิกฉบับเก่า\` · Drive: "จัดการเวอร์ชัน → อัปโหลดเวอร์ชันใหม่" ทับ 3 ไฟล์ (ลิงก์เดิม) — ดาวน์โหลดไม่ล็อกอินได้ไฟล์ใหม่ตรงทุกไบต์ ✓ · ข้อความไลน์ให้ user แล้ว (user ส่งเอง)
- **ตร.70/020**: ทะเบียนเอกสารตรวจรับ 7 แถว ✓ 01/12/2569 "✓ ครบ 8 รายการ" · รูป → `เอกสารตรวจรับ\เซ็นแล้ว\ตร.70-020_เซ็นแล้ว_1.12.69.jpg` · ค้างเซ็นเหลือ ตร.70/017
- **mockup ค้นหา**: [mockups/search.html](mockups/search.html) · artifact https://claude.ai/artifact/EHQfTmR4FpMPi7gfUd6fRa · user เลือก "การ์ดค้นอะไรได้ + เปิดล่าสุด" · ยังไม่แตะ `src/CommandPalette.jsx`
- **บันทึกงาน**: `_บันทึกเพิ่ม.csv` เพิ่ม 3 แถว (หน้ายาไม่เคลื่อนไหว · เมนูแบบฟอร์ม · PDF ใบเบิก+Drive) + daily-log.py รันแล้ว · CONTEXT.md §ใบเบิกฟอร์มรายการ เพิ่มเลิกแจกใบเปล่า + วิธีอัปโหลดเวอร์ชันทับ
- **ยังไม่ commit**: งาน session ก่อนทั้งหมด (DeadStockApp · test 18 · navConfig · AppRoot · printedReqForm · docs) + CONTEXT.md รอบนี้ + docs/mockups/search.html + handoff นี้

## 3. ไฟล์
| ไฟล์ | ใช้ทำอะไร |
|---|---|
| [../src/CommandPalette.jsx](../src/CommandPalette.jsx) | ช่องค้นหารวม — L53 `if (!nq) return items` = ต้นเหตุโชว์เมนูทั้งหมด |
| [../src/lib/stockCard.js](../src/lib/stockCard.js) · [../src/StockCardApp.jsx](../src/StockCardApp.jsx) · `src/lib/stockCard.test.js` | ตรรกะ "ไม่ตรงระหว่างทาง" (จุดเริ่มงาน Stockcard) |
| [mockups/search.html](mockups/search.html) | mockup ช่องค้นหา (สลับผู้ใช้/จำลองโหลดยา/ผู้ใช้ใหม่ได้) |
| `Desktop\ยอดคงคลัง\เอกสารตรวจรับ\_ทะเบียนเอกสารตรวจรับ.csv` | ทะเบียนตรวจรับ (CRLF) |
| [../scripts/open-chrome.ps1](../scripts/open-chrome.ps1) · [../scripts/chrome-cdp.cjs](../scripts/chrome-cdp.cjs) | Chrome จริง (โปรไฟล์ claude-chrome ล็อกอิน Drive แล้ว) |

## 4. ข้อเท็จจริง/การตัดสินใจ (ห้ามถามซ้ำ)
- user เลือก 01/12: ใบเปล่า "ใบเบิกเวชภัณฑ์ยาและมิใช่ยา-ใบเปล่า" เลิกแจก · ใบห้องยาใบสองไม่ต้องอยู่ในข้อความไลน์ (ห้องยาพิมพ์ผ่านแอป) · ใบห้องยาใบแรก ไฟล์ Drive ถูกลบแล้ว (ไม่ต้องตาม)
- ใบนอกเวลา 15/10 ตรงแอป ไม่ต้องแก้
- mockup ช่องค้นหา (ผ่าน /scrutinize แผนแล้ว): ตอนว่าง = การ์ดหมวด (ยา · PO · บิล · บริษัท · เมนู — ผู้เบิกเห็นแค่ยา+เมนู) + เปิดล่าสุด 5 รายการ (localStorage แยก username — ต้องส่ง username เป็น prop จาก AppShell) · ไม่ทำ "เมนูที่ใช้บ่อย" · การ์ดกดแล้วเปลี่ยน placeholder เท่านั้น **ห้ามใส่คำค้นตัวอย่างจริง** (กฎ hardcode data) · คง `aria-label="ค้นหายาหรือเมนู"` (E2E 02/15/17 ใช้)
- scrutinize พบ: เคส "พิมพ์ 1501113 Enter แล้วเปิดบิล 3001113222" — โค้ดจัดยาก่อนเสมอ (รหัสตรง score 0) จึงน่าจะเกิดตอน `drugIndex === null` (เปิดครั้งแรก รายการยายังโหลด) แล้ว Enter ได้ผลแรกเป็นบิล · **ยังไม่ได้ reproduce** · ทางแก้ที่เสนอใน mockup: Enter รอจนรายการยาโหลดเสร็จ

## 5. ยังไม่ได้ยืนยัน / ความเสี่ยง
- ไฟล์ใบเปล่าบน Drive (id `1T1aXBXvWnApMhVtSd37DlMtZma2v60m-`) ยังแชร์อยู่ — ถาม user ว่าปิดแชร์ไหม
- ฉบับ 16/10 บน Drive ในประวัติเวอร์ชันอาจถูกลบเองหลัง 30 วัน (มีสำเนาในเครื่องแล้ว)

## 6. ขั้นต่อไป (เรียงลำดับ)
1. เริ่ม session: `find "/c/Users/PRH0000484/OneDrive/เอกสารคลังยา_รอลง" -type f`
2. **Stockcard "ไม่ตรงระหว่างทาง"** (คิวข้อ 11 ใน memory work-queue มีตัวอย่าง Para lot 38596608): Read `src/CLAUDE.md` → หาโค้ด stockcard ตรรกะ "ไม่ตรงระหว่างทาง" (`grep -rn "ไม่ตรงระหว่างทาง" src`) → ไล่ทุก lot ที่ติดธงด้วย SQL (MCP supabase `execute_sql`) → แยกสาเหตุ (ข้อมูลผิด / lot แยกหลายแถว / ลำดับวันเดียวกัน / ลงย้อนหลัง) → /plan + /scrutinize ก่อนแก้ DB หรือโค้ด · **แก้ข้อมูลใน DB = ถาม user ก่อน** (ข้อมูลจริงมาจาก Excel — แก้ที่ Excel แล้วนำเข้าหรือแก้ตรรกะ)
3. ตอบ user "งานแอปเหลืออะไรบ้าง" จาก memory `work-queue.md` (ข้อ ⏳ ที่เป็นงานแอป: 5 · 8d · 11 · 12 · 13 · 14 · 16 · 18 · 21 · 22 · 23 · 25 · 39 · 40 + หน้าเลือกยาไม่บอก ลัง/กล่อง · ปุ่มพิมพ์ผู้เบิก vs คลัง) + commit/push ค้างหลายก้อน
4. user เคาะ mockup ค้นหา → /plan → แก้ `CommandPalette.jsx` (+ prop username จาก AppShell) → /scrutinize diff → E2E 02/15/17
5. ถามค้างเดิม: commit งาน §2 + push (โควตา Netlify) · ปิดยอด พ.ย. ≤ 3/12 · จ่ายค้าง Losartan 100/50 ห้องยา1 · บย.70/0109–0110 จ่ายแล้ว (→ แบบประเมิน HA27)
6. ปิดงาน: `/work-closeout` · `python -B scripts/check-complete.py`

## 7. ข้อควรระวังเชิงเทคนิค
- แก้ `src/`·`tests/` ต้อง Read `src/CLAUDE.md` ก่อน (hook บังคับ)
- Chrome CDP: เปิดจาก PowerShell tool แล้ว Chrome ตายตอนคำสั่งจบ → เปิดผ่าน Bash `nohup "<chrome.exe>" --remote-debugging-port=9223 --user-data-dir="$LOCALAPPDATA\\claude-chrome" ... & disown` · `fc.setFiles()` ใช้ path แบบ `/` (backslash ใน string ของ chrome-cdp.cjs หาย)
- pypdf ต้องรัน `python -P` (ไม่ใช่ `-I` — `-I` ตัด user site-packages)
- render ใบเบิกนอกแอป: `npx esbuild src/lib/printedReqForm.js --bundle --format=esm --platform=node --outfile=<scratch>/x.mjs` แล้ว Playwright `page.setContent` + `page.pdf({format:'A4',preferCSSPageSize:true})`
- CSV ทะเบียน: .tmp → อ่านเทียบ → `os.replace` · ทะเบียนตรวจรับเป็น CRLF
