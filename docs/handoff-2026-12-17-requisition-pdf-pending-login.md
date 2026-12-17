# Handoff — บั๊กเบิกยา 4 จุด (รอ commit) + งานใหม่: หลัง login ข้อมูลขึ้นช้า (17/12/2569 · ฉบับ 2)

## 1. โจทย์
- **งาน A (ฉบับ 1):** แก้บั๊กเบิกยา 4 จุดจากใบ ER `REQ-20261217-7958` — คงเหลือ Speeda หน้าจัดรวมของรอตรวจรับ · PDF จาก iPhone แถวท้ายหาย · login ซูมค้างบน iPhone · ช่องจำนวนตะกร้าขึ้น "030" (รูป 4 ไฟล์ใน `OneDrive\เอกสารคลังยา_รอลง\รูปแก้ไขแอพ\`)
- **งาน B (ใหม่ 17/12):** user: "ฝากเช็คการโหลดระบบ หน่วงและช้าไปไหม ในการค้นหายา login แล้วข้อมูลแสดงช้า เช็ค skill บัค" → ใช้ `/fix-bug`

## 2. สถานะ
### งาน A — โค้ดเสร็จ ทดสอบแล้ว **ยังไม่ commit ยังไม่ push**
- session นี้ `/scrutinize` diff แล้ว เจอความไม่สอดคล้อง 2 จุด **แก้เพิ่มแล้ว** (ต้องบอก user):
  1. `fetchInvBaseByCode` (ตรวจซ้ำตอนส่ง/แก้ใบเบิก) ยังนับของรอตรวจรับเป็นคงเหลือ → ตัดแถว `isPendingRow` ออก ให้ตรงกับหน้าค้นยา [src/RequisitionApp.jsx:597](../src/RequisitionApp.jsx#L597)
  2. `checkByCode` หน้าจัดยา กรองรอตรวจรับซ้ำด้วย **lot ทั้ง lot** (`d.pendingLots`) → lot ผสม (OM608) ส่วนที่ตรวจรับแล้วถูกตัดซ้ำ เตือน "แบ่งจ่าย" ผิด → ใช้ `lots.lotsByCode[c]` ตรงๆ (ตัดรายแถวแล้วใน loadStaffLots) + ลบ `pendingLots` ที่ไม่มีใครใช้แล้วออกจาก `fetchDispenseCheckData` ([src/lib/db.js](../src/lib/db.js) ~4245)
- verify session นี้: `test:reqstaff` 35/35 · `test:reqsheet` 25/25 · `test:reqtype` 54 · `test:reqedit` 38/38 · `npm run build` ผ่าน · eslint 10 ปัญหาเท่า baseline · `node scripts/check-sheet-pdf.mjs` ผ่าน 20/20 (WebKit+Chromium)
- เปิดหน้าผู้เบิกจริงบน WebKit ขนาด iPhone (บล็อกการเขียน DB): Speeda "คงเหลือในคลัง 50 vial (หักใบรอลงชีท 50) · รอตรวจรับอีก 150" ✓ · Cetirizine 1660028 "คงเหลือ 100 ขวด · รอตรวจรับอีก 200" ✓ (lot ผสม OM608 เห็นส่วนที่ตรวจรับแล้ว) · ช่องตะกร้า ลดเป็น 0 แล้วพิมพ์ 30 ได้ "30" ✓
- **ค้าง:** หน้าจัดยาเจ้าหน้าที่ (ป้าย "รอตรวจรับ N" + การเตือนแบ่งจ่ายหลังแก้ข้อ 2) ยังเปิดดูไม่สำเร็จ — user กดหยุดระหว่างรัน สคริปต์ `staff.mjs` ฉีดรายการทดสอบ TESTCET (1660028) ในเบราว์เซอร์เท่านั้น + บล็อกการเขียน
- ใบ 7958 ตอนนี้ `picking` (จัดเมื่อ 17/12 10:23 โดย Noppakun) · Speeda จัด 50 จาก 202510321CY

### งาน B — วัดแล้ว ระบุต้นเหตุได้ ยังไม่แก้โค้ด (ขั้น 2–3 ของ /fix-bug)
วัดบน build จริง (`npx vite preview --port 4173`) Chromium บล็อกการเขียน:
- **ค้นยาไม่ช้า:** ~1 วินาทีหลังพิมพ์ (รวมหน่วงพิมพ์ 350 ms) 4 คำขอเรียงกัน 6–27 KB (inventory → audit_logs[lastImportAt] → requisition_items[ยอดจอง] → receive_logs)
- **หลัง login ช้าจริง:** โครงหน้าขึ้น ~0.9 วิ แต่หน้าหลักดาวน์โหลด **ผู้เบิก 44 คำขอ ~6 MB · admin 67 คำขอ ~10 MB** ใช้ 5–9 วิ (เน็ต hotspot คลัง) · บน dev เป็น 2 เท่าเพราะ StrictMode (ไม่ใช่ของจริง)
- ภาพมือถือผู้เบิก: การ์ดที่ผู้เบิกใช้จริง **"ใบเบิกของหน่วยงานที่ยังไม่ปิด"** (ข้อมูล ~1 KB) ยังไม่ขึ้นที่ 3 วิ ขึ้นที่ ~5 วิ — คำขอของการ์ดนี้เริ่มช้า (~1.7 วิ) เพราะต่อคิวหลังคำขอก้อนใหญ่ · ส่วน "ภาพรวมคลัง" ของผู้เบิก **พับอยู่** แต่ยังโหลดข้อมูลกราฟเต็ม
- ก้อนใหญ่ (ผู้เบิก):
  | ขนาด | คำขอ | ฟังก์ชัน |
  |---|---|---|
  | 1.8 MB 4 หน้า | receive_logs ทุกแถว+ข้อความนโยบายคืน | `fetchSwapReturnDue` db.js:1223 (ผู้เบิกใช้แค่แบนเนอร์ "ยาต้องคืนบริษัท N lot") |
  | 0.9 MB | dispense_logs 6 เดือน (drug_name…) | ฟังก์ชันรอบ db.js:4160–4172 (ยังไม่ได้ยืนยันชื่อ/ผู้เรียก) |
  | 0.6 MB | receive_logs drug_code,lot,receive_date,po_number,supplier_current | db.js:647 (ใน fetch inventory overview ~631) |
  | 0.6 MB | dispense_logs 6 เดือน | `fetchUsageRates` db.js:2594 |
  | 0.4+0.35 MB | inventory 2 ชุด | db.js:631 + `fetchSwapReturnDue` 1236 |
  | 0.4 MB | purchase_request ทุกคอลัมน์ | `fetchPurchaseRequests` db.js:3426 (AppRoot ~863 ทุก role) |
  | 0.4 MB + 50 KB | dispense/receive มูลค่ารายเดือน | `fetchDashboardCharts` db.js:839 (กราฟ — ผู้เบิกพับอยู่) |
  | admin เพิ่ม 3.4 MB | receive_logs คอลัมน์ยาว drug_name,bill,po,exp,supplier… | ยังไม่ได้หาผู้เรียก |
- ผู้เรียกในหน้าหลัก: [src/AppRoot.jsx:762-870](../src/AppRoot.jsx#L762) (`fetchDashboardAlerts` · `fetchChartMonthRange` · `fetchDashboardCharts` · `fetchSwapReturnDue` · `fetchPurchaseRequests` …) · การ์ดใบเบิกหน่วยงาน [src/DashboardPanels.jsx:1372](../src/DashboardPanels.jsx#L1372) (ยังไม่ได้อ่านว่ารออะไร)

## 3. ไฟล์
| ไฟล์ | ใช้ทำอะไร |
|---|---|
| [src/RequisitionApp.jsx](../src/RequisitionApp.jsx) | งาน A: `computeReqAllocations` (`okLotsByCode`) · `loadStaffLots` (`pendingByCode`) · `refreshCartStock` · `fetchInvBaseByCode` · `DrugSearch` · `checkByCode` · ป้ายรอตรวจรับ · ช่อง `String(keyed)` |
| [src/lib/reqSheetExport.js](../src/lib/reqSheetExport.js) | `htmlToPdfBlob` + `tableLineBottoms` |
| [src/lib/reqStaffView.js](../src/lib/reqStaffView.js) · [test](../src/lib/reqStaffView.test.js) | `splitPendingLots` + 3 test เคสจริง |
| [src/AppRoot.jsx](../src/AppRoot.jsx) · [src/lib/db.js](../src/lib/db.js) | ช่อง login `text-base md:text-sm` · `fetchInventoryByCodes` + `receive_status` · ลบ `pendingLots` |
| [scripts/check-sheet-pdf.mjs](../scripts/check-sheet-pdf.mjs) (ใหม่) | ตรวจ PDF WebKit+Chromium: `npm run dev` แล้ว `node scripts/check-sheet-pdf.mjs` |
| [scripts/perf-home-load.mjs](../scripts/perf-home-load.mjs) (ใหม่ · untracked · **ไม่ commit ถ้า user ไม่ต้องการ**) | วัดงาน B: `npm run build` → `npx vite preview --port 4173` → `NOSEARCH=1 node scripts/perf-home-load.mjs http://localhost:4173 test 111111` (admin = `Kao_9 96409999`) · ไม่ใส่ NOSEARCH = วัดค้นยาด้วย (เฉพาะ user test) · `SLOW=10` จำลองเน็ต 10 Mbps · บล็อกการเขียนทั้งหมด (POST/PATCH/DELETE ตอบ [] ปลอม ยกเว้น `/rpc/` login) |
| [CONTEXT.md](../CONTEXT.md) §การจัดสรร lot · [docs/testing.md](testing.md) | จดกฎรอตรวจรับรายแถว + วิธีรันตัวตรวจ PDF |
| `src/AuditLogApp.jsx` | **ไม่ใช่งานนี้** — ถูกแก้ระหว่าง session โดย session อื่น (น่าจะเรื่องกราฟผู้เข้าใช้รายวันแบน) ห้าม revert ห้ามรวมใน commit งานนี้โดยไม่ถาม |

## 4. ข้อเท็จจริง/การตัดสินใจ (ไม่ต้องถามซ้ำ)
- user เลือก 17/12: ตัด lot รอตรวจรับทั้งตัวเลขและการเสนอ lot · ขยายเฉพาะช่อง login (ไม่แก้ทุกช่อง ไม่ล็อกซูม)
- รอตรวจรับตัดสิน**รายแถว** จาก `inventory.receive_status` — DB มี lot ผสม 4 lot: 1660028 OM608 (100/รอ 200) · 1000016 T693018 (5/รอ 10) · 1480702 260903 (28/รอ 10) · S021 "-" (17/รอ 100) · แถวมีของ 783 รอตรวจรับ 44 แถว 38 รหัส · แก้ฝั่งผู้เบิกพร้อมกัน (เกินจากที่ user ถามเล็กน้อย — ต้องบอก user)
- ERIG PDF "คงเหลือก่อนเบิก 30" ถูกแล้ว (ราย lot RF10226)
- งาน B: ค้นยาไม่ใช่คอขวด · คอขวด = ข้อมูลหน้าหลักหลัง login โหลดเกินที่จอใช้ (โดยเฉพาะผู้เบิก)

## 5. ยังไม่ได้ยืนยัน / ความเสี่ยง
- งาน A: ยังไม่ลอง iPhone จริง · หน้าจัดยาเจ้าหน้าที่หลังแก้ checkByCode ยังไม่ได้เปิดดู · PDF ที่แชร์จากมือถือก่อนแก้อาจขาดแถวท้าย (audit log แชร์ 6 ครั้ง 5 ใบ 24/11–17/12) ยังไม่ตรวจรายใบ
- งาน B: ยังไม่ได้อ่าน `DashboardPanels.jsx` ว่าการ์ดใบเบิกหน่วยงานรอ state ไหน (อาจรอ alerts/charts ทั้งชุด หรือแค่คิวเครือข่าย) · ยังไม่ได้หาผู้เรียกคำขอ 0.9 MB (db.js ~4172) และ 3.4 MB ของ admin · ตัวเลขเวลาแกว่งมาก (เน็ต hotspot) ให้ดูจำนวน/ขนาดเป็นหลัก
- `git stash@{0}` ของเก่า ไม่เกี่ยว ห้าม pop

## 6. ขั้นต่อไป (เรียงลำดับ)
1. **งาน B ต่อ (/fix-bug ขั้น 3):** อ่าน DashboardPanels รอบบรรทัด 1372 + AppRoot 762–870 หาว่าการ์ดใบเบิกหน่วยงานผูกกับอะไร · หาผู้เรียกคำขอที่เหลือ · ยืนยันว่าข้อมูลแต่ละก้อนจอผู้เบิกใช้จริงไหม
2. เสนอทางแก้ให้ user เลือก (AskUserQuestion ภาษาไทย) — ตัวเลือกที่เห็น: (ก) ผู้เบิกไม่โหลดข้อมูลภาพรวมที่พับอยู่จนกว่าจะกดเปิด (กราฟ · usage rates) (ข) โหลดการ์ดใบเบิกหน่วยงานก่อน แล้วค่อยยิงก้อนใหญ่ (ค) `fetchSwapReturnDue` สำหรับผู้เบิกเลือกเฉพาะคอลัมน์/นับจำนวนอย่างเดียว (ง) `fetchPurchaseRequests` เลือกเฉพาะคอลัมน์ที่ใช้ — ห้ามแก้ก่อน root cause ชัด · แก้แล้ววัดซ้ำด้วย perf-home-load.mjs เทียบตัวเลขก่อน/หลัง + `/scrutinize`
3. งาน A: เปิดหน้าจัดยาใบ 7958 (สคริปต์ staff ใน scratchpad อาจหาย — เขียนใหม่: login Kao_9 · ปิดป๊อปอัป "รับทราบ" · เมนู → เบิกยาออนไลน์ → แท็บ "รอจัด" → ค้น 7958 · route ฉีดรายการ 1660028 + บังคับ `status approved` ในเบราว์เซอร์ · บล็อกการเขียน) ดูป้าย "รอตรวจรับ" + ไม่มีเตือนแบ่งจ่ายผิดสำหรับ OM608
4. ขอ user อนุมัติ commit งาน A — ร่าง: `แก้บั๊ก: เบิกยา — คงเหลือหน้าจัดรวมของรอตรวจรับ · PDF จาก iPhone แถวท้ายหาย · login ซูมค้าง` (ไม่ใส่ `__pycache__` · ไม่ใส่ AuditLogApp.jsx · ไม่ใส่ perf-home-load.mjs ถ้า user ไม่เอา)
5. ขอ user อนุมัติ push (พา `64a9d28` ขึ้นด้วย · deploy ครั้งเดียว — ถ้างาน B เสร็จทันวันเดียวกันรวม push ทีเดียวประหยัดโควตา Netlify)
6. ขึ้นเว็บแล้วให้ user ลอง iPhone จริง: login ไม่ซูม · PDF ใบ 7958 ต้องมี 3 แถว
7. ผ่านแล้วย้าย 4 ไฟล์ใน `รูปแก้ไขแอพ\` ออก (ห้ามลบ) · อัปเดต `_บันทึกผิดพลาด.csv` เรื่อง PDF ว่าแก้แล้ว · `_บันทึกเพิ่ม.csv` หัวข้อ `แก้ไขแอป: …`
8. `/procurement-line-read` + `/work-closeout` + `python scripts/check-complete.py`

## 7. ข้อควรระวังเชิงเทคนิค
- `.env` ไม่มี — ค่า Supabase อยู่ `.env.local` (สคริปต์ node อ่านอ่านอย่างเดียวผ่าน REST anon key)
- Playwright: import ด้วย `file:///C:/Users/PRH0000484/warehouse-app/node_modules/@playwright/test/index.mjs` เมื่อสคริปต์อยู่นอก repo · หน้า admin มีป๊อปอัป "ยาต้องเปลี่ยน/คืนบริษัท" บังเมนู ต้องกด "รับทราบ" (รอได้ถึง ~25 วิ) · ใบที่อยู่ขั้นจัด อยู่แท็บ "รอจัด" ไม่ใช่แท็บแรก
- วัดความเร็วต้องใช้ build (`vite preview`) ไม่ใช่ dev (StrictMode ยิงซ้ำ 2 เท่า) · ตัวรอ `networkidle` ใช้ไม่ได้ (จบก่อนยิงคำขอ) ใช้ตัวรอ "เงียบ 3 วิ" ในสคริปต์
- python พิมพ์ไทยต้อง `PYTHONIOENCODING=utf-8` · `htmlToPdfBlob` ห้ามกลับไปตัดหน้าด้วยตำแหน่งที่วัดใน iframe
- วันนี้มีอีก session ทำงานเครื่องเดียวกัน → `git status` ก่อน commit

## 8. คำถาม / เรื่องที่ต้องคุยต่อ · ทำต่อ
### ถาม user (รอคำตอบ)
- [ ] อนุมัติ commit + push งาน A ไหม (push พา `64a9d28` ขึ้นด้วย) — 17/12 · ต้องแจ้ง user ว่าแก้เพิ่ม 2 จุดจาก scrutinize (fetchInvBaseByCode · checkByCode) ก่อนขอ
- [ ] งาน B จะแก้แบบไหน (ตัวเลือก ก–ง ข้อ 6.2) — ยังไม่ได้ถาม รอ root cause ครบ
### งานที่ user สั่งแต่ยังไม่ได้ทำ / ทำค้าง
- [ ] งาน B "เช็คการโหลดระบบ หน่วง ช้า ค้นหายา · login แล้วข้อมูลแสดงช้า" — สั่ง 17/12 · วัดเสร็จ อยู่ /fix-bug ขั้น 3
- [ ] push `64a9d28` แล้วลองเว็บจริง: โมดอลรอตรวจรับพิมพ์ `33.05/2570` ต้องเหลือ Sertraline 2 lot ไม่ติด Metformin PO 233.05 — สั่ง 15/12 ให้ push 16/12 · ณ 17/12 ยังนำหน้า origin 1 commit
- [ ] งาน A: ข้อ 6.3–6.8
- [ ] เรื่องค้างจาก handoff อัตโนมัติ 10:08 (งานชำนาญงาน + คลัง + ไลน์พี่หนุ่ม) อยู่หัวข้อ 8 ของ `C:\Users\PRH0000484\Desktop\ยอดคงคลัง\ชำนาญงาน\handoff-2569-12-15-ชำนาญงาน-ภาคผนวก.md` — session นี้ไม่ได้แตะ
### ปิดแล้ว
- [x] `/scrutinize` diff สุดท้ายงาน A — ปิด 17/12: เจอ 2 จุดไม่สอดคล้อง แก้แล้ว test/build/PDF ผ่าน
- [x] ลองหน้าผู้เบิกบน localhost (Speeda · OM608 · ช่อง 030) — ปิด 17/12: ถูกทั้ง 3 ข้อ
- [x] ใบ ตร.70/023 ไม่ได้ติ๊ก ✓ 8 รายการ — ปิด 15/12 (ทะเบียนลงว่าเซ็นกลับแล้ว)
