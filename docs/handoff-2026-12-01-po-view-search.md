# Handoff — มุมมอง "จัดตาม PO" ในประวัติรับยา (02/12/2569 รอบ 5)

ต่อจากรอบ 4 (01/12 ค่ำ) · รอบ 2 (ขั้นตอนงาน Stockcard §6 ข้อ 2) อยู่ `C:\Users\PRH000~1\AppData\Local\Temp\claude-handoff\c__Users_PRH0000484_warehouse-app\handoff-2026-12-01_1523.used.md` · คิวงานถาวร = memory `work-queue.md`

## 1. โจทย์ (user สั่ง 01/12/2569 — ทำตามลำดับ)
1. ✅ ช่องค้นหาตาม mockup → commit แล้ว `a6a7c1a` (ยังไม่ push)
2. ⏳ **PO ในประวัติรับยา** — หัวหน้าถาม "PO นี้มียาอะไรมาแล้ว อะไรยังไม่มา" และ "ยานี้อยู่ใน PO ไหน" · user สั่ง: อัปเดต mockup ให้ดูก่อน แล้วค่อยเขียนโค้ด → **mockup ผ่านแล้ว (รอบ 4) กำลังเขียนโค้ด**
3. ✅ คิวงานวันนี้ย่อ/ปักหมุด 5 เรื่องแทน 3 (เสร็จ ยังไม่ commit · ยังไม่ได้ดูในเบราว์เซอร์)
4. ⏳ หลังทำทั้งหมด → Stockcard "ไม่ตรงระหว่างทาง" (คิวข้อ 11 · ขั้นตอนใน handoff รอบ 2 §6 ข้อ 2)

## 2. สถานะ
- **mockup รอบ 4 ผ่านแล้ว** (user 02/12 "mockup ผ่านแล้ว"): https://claude.ai/artifact/LXEMHZSFwRpxnUjcvwq5Dv · ไฟล์ [mockups/po-view.html](mockups/po-view.html)
- **เสร็จ (ยังไม่ commit)**:
  - [src/lib/purchaseOrder.js](../src/lib/purchaseOrder.js) — ย้ายตัวจับคู่รอบ 2 เข้ามาแล้ว: `medicineItems` (แยก `_` และ `,` + ทิ้งเศษคำ) · `itemTokens` (แทน `itemToken`) · `itemArrived` ตรรกะใหม่ · `STOP`/`ALIAS` (+ น้ำเกลือ nss/lri/ari/swi · kcl · cef · enaril · nac) · **ใหม่ `matchCatalogDrug(item, catalog)`** = ชื่อที่จัดซื้อพิมพ์ → ยาในคลัง (คำหลัก ×10 + ตัวเลขความแรงตรง +1 · ต้องชนะขาดตัวเดียว ไม่งั้น null) · `buildPoCards({ orders, receiveRows, catalog, today })` เพิ่ม `items: { arrived, notYet: [{ text, code, name }], unknown }` + `agg` (รวมต่อ code|unit) · `ordered` เป็น array ของ string แล้ว · `filterPoCards` ค้นชื่อยาในคลังของยาที่ยังไม่มาได้ (via `drug-text`)
  - [src/lib/purchaseOrder.test.js](../src/lib/purchaseOrder.test.js) — `npm run test:po` **ผ่าน 64 assertions** (เดิม 45)
  - [src/lib/db.js](../src/lib/db.js) `fetchPoOverview` — คืน `catalog` เพิ่ม (inventory 1 แถวต่อรหัส `{ code, name }`)
  - [src/PoOverview.jsx](../src/PoOverview.jsx) — **เขียนแล้ว ยังไม่ได้ต่อเข้า ReceiveLogApp และยังไม่เคยเปิดในเบราว์เซอร์** · props `{ search, isMobile }` โหลด `fetchPoOverview` เอง · ชิป 4 ตัว (นับตามผลค้น · ไม่ได้กดเอง = เลือกอัตโนมัติ ยังไม่ครบ หรือชิปแรกที่มีผล) · การ์ดย่อเป็นค่าเริ่ม กดแถวบน/ChevronRight เพื่อกาง · ค้นเจอจากชื่อยา = กางเอง · แสดงทีละ 20 ใบ + ปุ่มเพิ่ม
  - eslint ผ่าน: PoOverview.jsx · purchaseOrder.js · .test.js · db.js
- **ยังไม่ได้วัดผล `matchCatalogDrug` กับข้อมูลจริง** — user กดหยุดสคริปต์ทดลองแยก (`eval-inv.mjs`) แล้วบอก "ทำโค้ดต่อได้เลย" → **ห้ามรันสคริปต์ทดลองแยกอีก** ให้ดูผลจริงตอนเปิดหน้าในเบราว์เซอร์แทน (การ์ด 030.05 ต้องขึ้น "ยังไม่มา: Furosemide …" ชื่อในคลัง)

## 3. ไฟล์
| ไฟล์ | ใช้ทำอะไร |
|---|---|
| [mockups/po-view.html](mockups/po-view.html) | mockup ที่ผ่านแล้ว (ข้อมูลจริงฝัง JSON ณ 01/12 15:40) · อ้างอิงหน้าตา |
| [../src/PoOverview.jsx](../src/PoOverview.jsx) | หน้า "จัดตาม PO" (ใหม่) |
| [../src/lib/purchaseOrder.js](../src/lib/purchaseOrder.js) · [.test.js](../src/lib/purchaseOrder.test.js) | pure module PO · `npm run test:po` |
| [../src/lib/db.js](../src/lib/db.js) | `fetchPoOverview` (~L3335) · `replacePurchaseOrders` |
| [../scripts/import-po.mjs](../scripts/import-po.mjs) | `npm run import:po [-- --commit]` (ใช้ `fetchPoOverview().receiveRows`) |
| [../src/ReceiveLogApp.jsx](../src/ReceiveLogApp.jsx) | ที่จะต่อ: `viewMode` L1382 · `viewToggle` L1849 · ช่องค้นหา `searchBox` L1740 (dropdown ชื่อยา L1757) · `periodChips` L1839 · การ์ดตัวกรองคอม L2038 · FilterSheet มือถือ L2052 · แผงยาที่เลือก L2063/2078 · `HistorySummary` L2227 · โหมด group L2246 / list L2278 |
| [mockups/po-match2.prototype.mjs](mockups/po-match2.prototype.mjs) | ต้นแบบที่ย้ายเข้า purchaseOrder.js แล้ว → **ลบได้** (untracked) |

## 4. ข้อเท็จจริง/การตัดสินใจ (ห้ามถามซ้ำ)
- **mockup รอบ 4 = แบบที่ใช้**: การ์ดย่อเหลือช่อง PO ด้านบน (PO/บริษัท/วันออก/ค้าง · ยาใน PO N รายการ + แถบ 2 สี + ยังไม่มา · บิลที่มาแล้ว) · ปุ่ม > กาง → ยาที่มาแล้ว (รวมต่อรหัส `qtyWithUnit` + มูลค่า + แถบสัดส่วน) · ชื่อที่จัดซื้อพิมพ์ (อ้างอิง) · ดูราย lot
- **"ยังไม่มา" ใช้ชื่อยาในคลัง** (user 02/12) — จับคู่ไม่ได้ (เสมอหลายตัว/ไม่มีในคลัง) → ใช้ชื่อที่จัดซื้อพิมพ์
- **PO ไม่อยู่ในระบบจัดซื้อ 949 ใบ แยกชิปของตัวเอง** ไม่ปนใน "ทั้งหมด" (user 01/12)
- ยอดเงินคือตัวตัดสินสถานะ: ครบตามยอด → ไม่มี "ยังไม่มา" · ขาดเงินแต่จับชื่อไม่เหลือ → `unknown` "ระบุชื่อไม่ได้" (033.05)
- ระบบจัดซื้อไม่มีตารางรายการยาใน PO · ห้ามอ่านรูปใบ PO ทุกใบ · `purchase_request` ผูก PO ไม่ได้
- ผลวัดตัวจับคู่ (ก่อนเพิ่ม alias น้ำเกลือ): นับจำนวนตรง 167/183 PO ที่มาครบ · ชื่อจับไม่ติด 41/319 (ส่วนใหญ่น้ำเกลือ)

## 5. ยังไม่ได้ยืนยัน / ความเสี่ยง
- `matchCatalogDrug` กับคลังจริง (~400 รหัส) ยังไม่เห็นผล — ถ้าเลือกผิดตัวบ่อย ให้ปรับคะแนน ไม่ต้องเขียนสคริปต์แยก
- `fetchPoOverview` ดึง inventory เพิ่มทุกครั้ง (import-po.mjs ก็ดึงด้วย ไม่เสียหาย แค่ช้าขึ้นเล็กน้อย)
- `ALIAS` hardcode โดเมน ต้องเพิ่มเมื่อจัดซื้อใช้ตัวย่อใหม่
- snapshot PO สดเท่าที่รัน import:po · ยังไม่ hook `po_match.py`

## 6. ขั้นต่อไป (เรียงลำดับ)
1. เริ่ม session: `find "/c/Users/PRH0000484/OneDrive/เอกสารคลังยา_รอลง" -type f` · Read `src/CLAUDE.md` (hook บังคับ) · `.claude/skills/ui-style-guide/SKILL.md` (เฉพาะ §ก่อนส่งงาน)
2. ต่อ PoOverview เข้า ReceiveLogApp:
   - `import PoOverview from './PoOverview'` · `viewToggle` เพิ่ม `['po', 'จัดตาม PO']`
   - ค่าเริ่ม `viewMode`: `initialSearch` เป็นเลข PO (`/^\d+(\.\d+)?\/\d{4}$/` — รวมรูปแบบปีงบ 69 "100/2569") → `'po'` ไม่งั้น `'group'`
   - โหมด po: render `<PoOverview search={search} isMobile={isMobile} />` · ซ่อน `periodChips`/`dateRow`/บริษัท/ชนิดยา/`HistorySummary`/dropdown ชื่อยา/แผงยาที่เลือก (`selectedDrug && viewMode !== 'po'`) · `load` (list) และโหลด group ต้องไม่ทำงานในโหมด po (เช็ค effect L1431/L1696 ใช้ `viewMode` อยู่แล้ว)
3. เปิด dev server + Playwright ดูจอคอม 1280 + มือถือ 375 (ต้องล็อกอินแอป — ดู tests เดิมว่าล็อกอินยังไง) · เช็ค 030.05 "ยังไม่มา" เป็นชื่อในคลัง · ค้นเลข PO เปิดตรงชิปที่ถูก · รีวิวตาม ui-style-guide §ก่อนส่งงาน
4. ลบ `docs/mockups/po-match2.prototype.mjs`
5. hook `scripts/po_match.py` → `node scripts/import-po.mjs --commit` ท้ายรอบ
6. E2E อ่านอย่างเดียว (grep test ประวัติรับยาเดิมก่อน) · `npx eslint` · `npm run build` · /scrutinize diff
7. เอกสาร: `docs/features/po-view.md` · `docs/schema.md` (purchase_order_migration.sql) · CONTEXT.md §ระบบติดตามการสั่งซื้อ · docs/testing.md (test:po 64) · CLAUDE.md commands `import:po` · modules-and-functions.md (`matchCatalogDrug`)
8. Stockcard "ไม่ตรงระหว่างทาง" (handoff รอบ 2 §6 ข้อ 2)
9. ปิดงาน `/work-closeout` (`_บันทึกเพิ่ม.csv` หัวข้อ `แก้ไขแอป: …` — ช่องค้นหา · คิวงาน 5 เรื่อง · PO view) · `python -B scripts/check-complete.py` · ถาม commit/push (Netlify โควตา · ยังไม่ commit: คิวงาน 5 เรื่อง + ชั้นข้อมูล PO + PoOverview + งาน session ก่อน DeadStock/navConfig/AppRoot/printedReqForm/test 18)

## 7. ข้อควรระวังเชิงเทคนิค
- user ไม่ชอบให้รันสคริปต์ทดลองนอกงานหลักระหว่างเขียนโค้ด (กดหยุด 02/12) — verify ผ่าน test/เบราว์เซอร์ของงานจริง
- สคริปต์อ่าน DB จาก CLI: `loadEnv()` จาก `scripts/_shared.mjs` แล้ว `import('../src/lib/db.js')` (env ใน `.env.local`) · node ESM ใน scratchpad ต้อง import ด้วย `pathToFileURL(...)`
- Playwright: สคริปต์ต้องวางใน repo ชั่วคราว (`./_x.tmp.mjs`) เพื่อหา `playwright` แล้วลบ · เว็บที่ต้องล็อกอิน Supabase/Google ห้ามใช้ Chromium ของ Playwright (แอปตัวเองบน localhost ใช้ได้)
- path scratchpad ใน Bash ใช้ `C:/Users/PRH000~1/...`
- heredoc ภาษาไทยยาวใน Bash เคยพัง → เขียนไฟล์ด้วย Write
- E2E 03/04/05/06 เขียน prod ห้ามรัน · 02/07/15/17 อ่านอย่างเดียว
- artifact watch 2 ตัว (EHQfTmR4… · LXEMHZSF… mockup) เปิดรับความเห็นอัตโนมัติอยู่
