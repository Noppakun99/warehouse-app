# Playwright E2E Tests

## Test Accounts (DB จริง)

| username | role | รหัสผ่านอยู่ที่ | ใช้ใน |
|----------|------|-------|-------|
| `test`   | requester | ค่าเริ่มต้นใน `tests/helpers/auth.js` | `authenticatedPage` fixture (default) |
| `Kao_9`  | admin | `.env.local` → `TEST_STAFF_PASS` | `staffPage` fixture + `STAFF_CREDS` |

**repo เป็นสาธารณะ — ห้ามเขียนรหัสผ่านบัญชีจริงลงไฟล์เทส/เอกสาร** · เทสที่ต้องล็อกอิน staff/admin ให้ import `STAFF_CREDS` แล้ว `login(page, ...STAFF_CREDS)` · เปลี่ยนรหัสในแอปแล้วแก้ `.env.local` ตาม (ครอบด้วย `"…"`) · ไม่มีค่า = ขึ้นคำเตือนตอนรัน และเทส staff จะข้าม/ตก

## รัน tests

```bash
npx playwright test                          # all tests
npx playwright test tests/05-staff-flow.spec.js  # staff flow เฉพาะ
npx playwright test --reporter=list          # verbose output
npx playwright test --workers=1              # เครื่อง/ฐานข้อมูลช้า: รันพร้อมกันหลายตัวแล้วตกเพราะหมดเวลา (30/12/2569)
```

## Override credentials ผ่าน env

```bash
TEST_STAFF_USER=<ชื่อผู้ใช้> TEST_STAFF_PASS='<รหัสผ่าน>' npx playwright test
```

## Test files

| file | ครอบคลุม |
|------|---------|
| `01-login.spec.js` | login/logout flow |
| `02-dashboard.spec.js` | Dashboard cards, navigation |
| `03-requisition.spec.js` | Drug search, cart, submit |
| `04-return.spec.js` | Return record, history, print |
| `05-staff-flow.spec.js` | Staff approve/reject (ต้องมี staff account) |
| `06-validation.spec.js` | Form validation, HTML5 + JS |
| `07-permissions.spec.js` | Role-based visibility (requester vs staff) |
| `08-ap-workflow.spec.js` | AP Workflow UX — flow disabled state, tooltip, badge, sub-tab nav (staff only) |
| `09-ux-smoke.spec.js` | UX Smoke — ทุก sub-app เปิดได้ไม่ crash + no JS error + mobile 375px + consistency (no emoji, Thai text, no ISO date visible) |
| `10-a11y-quality.spec.js` | A11y/quality — login form autoComplete, keyboard nav, icon button aria-label |
| `15-mobile-bottom-nav.spec.js` | ผู้เบิก 375px (อ่านอย่างเดียว): แถบปุ่มล่างจอ 4 ปุ่ม/ซ่อนบนคอม · "ประวัติเบิก" ตั้งตัวกรองหน่วยงานตัวเอง + ไม่มีโหลดแบบไม่กรองแข่ง (ดักทุก request) · หน่วยงานไม่มีประวัติ = ไม่กรอง · หน้าเบิกยาไม่มีแถบ · ปุ่มบันทึกคืนยาไม่จม (จอเตี้ย 560) · การ์ดแนะนำปิดแล้วจำ · ปุ่มย้อนของเบราว์เซอร์ = กลับหน้าก่อน / ปิดบัตรยา / ย้อนจากการ์ดคลัง lot (staff) · PWA ติดตั้งได้ (CDP `Page.getInstallabilityErrors` ว่าง) · ตัวกรองมือถือ (FilterSheet) ประวัติเบิก/รับยา: เลือกหน่วยงานใน sheet → request กรองจริง · จอคอมยังเป็นแถวเดิม. staff popup คืนบริษัทโผล่ช้ากว่าที่ `login()` รอ → `dismissStartupPopup(page, 15_000)`. เคสหน่วยงานอื่นแก้ `department` ใน sessionStorage `wh_auth` แล้ว reload (บัญชี `test` = **ห้องยา G**) — ไม่แตะ DB. ⚠️ ช่องกรองหน่วยงานโชว์ "ทุกหน่วยงาน" ชั่วครู่ก่อนตั้งค่า → ตรวจหลังตารางโหลด (`openDispense`) ไม่งั้นผ่านหลอก |
| `18-dead-stock.spec.js` | หน้ายาไม่เคลื่อนไหว (อ่านอย่างเดียว): staff เปิดจากเมนู · การ์ด = แท็บ = แถว (Rule #6) · กางราย lot/หน่วยงานที่เคยเบิก · ค้นไม่เจอขึ้นข้อความว่าง |
| `21-req-sign-typed-name.spec.js` | ลายเซ็นบนจอ: บัญชีที่ยังไม่มีชื่อผู้เซ็นพิมพ์ชื่อเอง (คอม + 375px) · ช่อง 2 ที่มีผู้เบิกแล้วพิมพ์เองไม่ได้ — จำลองคำตอบ `requisition-sign` ไม่เขียน DB |
| `22-sign-reminder-bell.spec.js` | กระดิ่ง "รอคุณเซ็น": กดเปิดหน้าเซ็น · เลขแดงค้างจนเซ็น (คอม + 375px) — จำลอง `requisition-sign` ไม่เขียน DB |
| `23-user-permission-modal.spec.js` | กล่องสิทธิ์ระบบไม่ล้นจอ ปุ่มบันทึกเห็นตลอด — ใช้บัญชี admin เปิดดูแล้วยกเลิก ไม่บันทึก |
| `24-req-sign-after-submit.spec.js` | ส่งใบเบิกแล้วเด้งให้เซ็นผู้เขียนคำขอ — ดักคำสั่งเขียน REST ทุกตัว ไม่มีใบจริงลง DB |
| `25-bell-messages.spec.js` | ข้อความกระดิ่ง: แก้ยืม-คืนต้องขึ้น · เพิ่ม/แก้/ลบตารางงานไม่ปนกับข้อความ DMSIC — จำลอง `audit_logs` ไม่เขียนลงระบบ |
| `26-req-sign-followups.spec.js` | ลายเซ็น 4 ข้อ: เซ็นหลายใบ · ส่งกลับแก้ไข · ผู้ตรวจ = คนล็อกอิน · จ่ายออกแล้วเด้งให้เซ็น · popup แจ้งผลทุกขั้น (บันทึกไม่ลงต้องไม่ขึ้นว่าสำเร็จ) — จำลองทั้งหมดรวมบัญชีล็อกอิน ไม่แตะฐานจริง |
| `27-dark-mode-contrast.spec.js` | ธีมมืด/สว่าง 375px: ช่องกรอกหน้าเปลี่ยนรหัสผ่าน + ตัวเลขปุ่มตะกร้ายา ต่างจากพื้น ≥ 4.5 — ดักคำสั่งเขียน ไม่แตะข้อมูลจริง |
| `28-cart-popup.spec.js` | popup หลังเพิ่มยาเข้าตะกร้า 375px: อยู่กลางส่วนที่มองเห็นแม้แป้นพิมพ์ดันหน้า (จำลอง `visualViewport`) · แตะทะลุได้ — ดักคำสั่งเขียน ไม่แตะข้อมูลจริง |
| `29-usage-summary.spec.js` | แท็บสรุปการใช้งาน (Audit Log) 375px: เปลี่ยนช่วงแล้วเปลี่ยนทั้งหน้า · ไม่นับบัญชีทดสอบ · ไม่ล้นจอ — จำลอง `audit_logs` + ดักคำสั่งเขียน · `REAL_DATA=1 SHOT_DIR=…` = อ่านข้อมูลจริงแล้วถ่ายภาพ |

## Notes

- `authenticatedPage` และ `staffPage` ใช้ `scope: 'worker'` — login ครั้งเดียวต่อ worker
- Auth persist ผ่าน `sessionStorage` — `page.goto('/')` ไม่ทำให้ session หาย
- `staffPage` คืน `null` ถ้า login ล้มเหลว — tests ที่ใช้ `staffPage` ต้อง `if (!page) test.skip()`
- ⚠️ **03/04/05/06 กด "ส่งใบเบิก"/"บันทึกการคืนยา"/"อนุมัติ" จริง = เขียนลง Supabase ระบบจริง** (ไม่มี DB ทดสอบแยก) — รันเมื่อได้รับอนุญาตเท่านั้น · ชุดอ่านอย่างเดียว = 01/02/07/08/09/10/11/12/13/14/15/16/17/18/19 (16 = ปุ่มย้ายที่เก็บในแผนผัง — ห้ามกด "ย้าย" ในกล่องยืนยัน · 17 = หน้านโยบายคืนบริษัท · 18 = หน้ายาไม่เคลื่อนไหว · 19 = หน้าคู่มือและตารางงาน — ห้ามกดเพิ่มแถว/บันทึก)
- ครอบคลุมเพิ่มจากตาราง: ระบบวิเคราะห์การสั่งซื้อยา · โมดอลใกล้หมดอายุ/คืนบริษัท (ประวัติรับยา+scope+deadline+ตัวกรองพับ) · การ์ดคลัง lot (13) · กรอกนับแยกชั้น (14)
- 13/14 ไม่เสถียรตอนรันขนานหลายไฟล์ (ตัวที่ตกเปลี่ยนทุกรอบ) — ตกให้รันไฟล์นั้นเดี่ยวซ้ำก่อนสรุป
- 08 เขียนใหม่ 11/10/2569 ตามหน้า AP ปัจจุบัน (3 แท็บ + flow 3 ขั้น อ่านอย่างเดียว 5 เทส) · 13 Export Excel ใช้ `exact: true` (ชนปุ่ม "นำเข้าจาก Excel")
- Golden test layout: source ของ ledger อยู่ `src/lib/` แต่ `ledgerRollover.test.js`/`ledgerSeed.test.js` อยู่ `src/` root — ต่างจากตัวอื่นที่วาง test ข้าง source

## ใบพิมพ์แบ่งหน้า (ใบเบิกเวชภัณฑ์ยา — ไม่แตะ DB)

`node scripts/check-sheet-pdf.mjs [--url http://localhost:5173] [--out <โฟลเดอร์>]` — PDF ใบเบิกแบบชีท (`htmlToPdfBlob`) 1–60 แถว บน WebKit (= Safari iPhone) + Chromium: ทุกแถวครบ ไม่โดนผ่ากลาง · ต้องเปิด dev server และ `npx playwright install webkit` ครั้งแรก · รันทุกครั้งที่แก้ `reqSheetFormat.js` / `htmlToPdfBlob` (17/12/2569 PDF จาก iPhone แถวท้ายหายเงียบๆ)

`node scripts/check-paginated-print.mjs [--pdf 55,6 --out <โฟลเดอร์>]` — buildPaginatedHtml × ใบ 1–55 รายการ × โหมดพิมพ์ (Sarabun) / PDF (ฟอนต์ระบบ) · ✗ แถวหาย/ล้น/ชิดขอบล่าง < 3px/ใบ ≤ 6 รายการเกิน 1 หน้า · ⚠ หน้าว่างเกินครึ่ง · `--pdf` ทำ PDF จริงผ่าน `pagesToPdfBlob` + ตรวจเส้นปิดล่างตารางทุกหน้าจากพิกเซล (✗ ถ้าไม่มี) + PNG ไว้ดูด้วยตา · `--simulate <px>` จำลองเครื่องที่วัดแถวเตี้ยกว่าตอนวาด (ตรวจว่าแอปแบ่งหน้าใหม่เอง) · `--check-pdf "<ไฟล์,ไฟล์>"` ตรวจ PDF ที่ user ทำจากเครื่องจริง · ขั้นตอนบังคับอยู่ `/new-print` (25/11/2569)

## Golden tests (node ไม่ใช้ Playwright)

```bash
npm run test:reorderinputs # Golden tests สำหรับ src/lib/reorderInputs.js — คงเหลือ/ยอดเบิกเข้าหน้าวิเคราะห์สั่งซื้อ + การ์ด 7 · รหัสมีตัวอักษร (S003) ต้อง re-key ยอดเบิกด้วย codeKey (23 assertions)
npm run test:reorder   # Golden tests สำหรับ src/lib/reorder.js (35 assertions)
npm run test:billgroup # Golden tests สำหรับ src/lib/billGroup.js — AP bill grouping (24 assertions)
npm run test:unit      # Golden tests สำหรับ src/lib/unitParser.js — แปลงหน่วยซื้อ/เบิก (test อยู่ที่ src/unitParser.test.js)
npm run test:alloc     # Golden tests สำหรับ src/lib/lotAllocation.js — FEFO auto-split (เบิกระดับยา B-base)
npm run test:ledger     # Golden tests สำหรับ src/lib/ledgerRollover.js — สมการคงคลัง + ขึ้นเดือนใหม่ (ADR-0007)
npm run test:ledgerseed # Golden tests สำหรับ src/lib/ledgerSeed.js — seed master CSV → ledger row (ADR-0007)
npm run test:swappolicy # Golden tests สำหรับ src/lib/swapPolicy.js — parse นโยบายคืนยา + deadline (112 assertions — V1 free-text + V2 structured tier % 6 หมวดฐานเวลา, ADR-0014)
npm run test:consistency # Golden tests สำหรับ src/lib/consistencyCheck.js — ตรวจความสอดคล้อง CSV→DB (40 assertions)
npm run test:countmatch  # Golden tests สำหรับ src/lib/countMatch.js — ตรวจนับ: 3 สถานะต่อมิติ ครบ 4 มิติ (จำนวน/ที่เก็บ/exp/lot) + set equality ที่เก็บ/exp (49 assertions)
npm run test:countpriority # Golden tests สำหรับ src/lib/countPriority.js — จัดอันดับ "ควรตรวจนับตัวไหนก่อน" 4 สัญญาณถ่วงน้ำหนัก (29 assertions)
npm run test:stockcard   # Golden tests สำหรับ src/lib/stockCard.js — การ์ดคลัง lot: running balance ต่อ lot + drift detection (165 assertions)
npm run test:vendorexchange # Golden tests สำหรับ src/lib/vendorExchange.js — รอบเปลี่ยน/คืนบริษัท: จับคู่ขาส่ง↔ขารับ หา "ของลอย" — จับคู่ 2 ชั้น: เลขที่รอบ VX ก่อน แล้ว fallback ไปเดา (50 assertions, ADR-0024)
npm run test:announce # Golden tests สำหรับ supabase/functions/_shared/announceSchedule.js — ปฏิทินรอบเบิก-รับ + วันหยุด (116 assertions) ⚠️ test อยู่ที่ src/lib/announceSchedule.test.js แต่ source อยู่ใน supabase/functions/_shared/ (import ข้ามโฟลเดอร์)
npm run test:dailysummary # Golden tests สำหรับ supabase/functions/_shared/dailySummary.js — บอท LINE "คลังยา" สรุปรายวัน (ขั้นอายุ · diff snapshot · ข้อความ) + ใบเบิกใหม่ (65 assertions) ⚠️ source อยู่ใน supabase/functions/_shared/ แบบเดียวกับ test:announce
npm run test:ledgerreport # Golden tests สำหรับ src/lib/ledgerReport.js + ledgerReportXlsx.js + ledgerReportHtml.js — แบบรายงานผลการตรวจสอบพัสดุ (ส่งบัญชี) จาก stock_ledger: ข้อมูลสมมติในไฟล์ test (48 ข้อ) + งวดจริงเทียบไฟล์ส่งจริงอีก 6 ข้อเฉพาะเครื่องที่มี `backup/ledgerReport.real.json` (gitignored — ห้ามเอาข้อมูลจริงเข้า repo) + เซลล์หัวรายงาน/ยอดรวม/ช่องเซ็น/print area + สีของไฟล์ที่สร้าง (61 assertions)
npm run test:loanimport # Golden tests สำหรับ src/lib/loanImport.js — นำเข้า CSV ยืม-คืนยา: derive ทิศทาง + diff กับของในระบบ (47 assertions)
npm run test:receivesheet  # Golden tests สำหรับ src/lib/receiveSheet.js — อ่านชีท 'รับยา' จาก .xlsm (102 assertions)
npm run test:mastersheet   # Golden tests สำหรับ src/lib/masterSheet.js — อ่านชีท Master + ชีทขนาดลัง รวม เรียกว่า/หน่วยในลัง (60 assertions)
npm run test:dispensesheet # Golden tests สำหรับ src/lib/dispenseSheet.js — อ่านชีท 'เบิก ' รวม AD เลขรับใบเบิก (66 assertions)
npm run test:reordersheet  # Golden tests สำหรับ src/lib/reorderSheet.js — อ่านชีทวิเคราะห์สั่งซื้อ (37 assertions)
npm run test:purchase      # Golden tests สำหรับ src/lib/purchaseReportSheet.js — อ่านรายงานแจ้งการสั่งซื้อยา 2 ชีท + สถานะสด รอ/มาส่งแล้ว/ยกเลิก + `summarizePurchaseStatus` ให้ Dashboard + จำนวนที่แจ้ง/เรท ณ วันแจ้ง + `qtyValueMismatch` (62 assertions — รวมแจ้งซ้ำเพราะบิลวันแจ้ง ไม่นับบิลวันนั้น ตรง pr.py, ADR-0030)
npm run test:importguard   # Golden tests สำหรับ src/lib/importGuard.js — ด่านตรวจก่อนเขียน DB (66 assertions)
npm run test:excelsync     # Golden tests สำหรับ src/lib/excelSync.js — ปุ่ม "นำเข้าจาก Excel": ส่วนต่างรายช่อง + ด่านไฟล์เก่า/สถานะตรวจรับขัด + ไฟล์รับยา/ยืมยา + ขนาดลัง (84 assertions)
npm run test:usagerow      # Golden tests สำหรับ supabase/functions/_shared/usageRow.js — กฎแถวเบิกที่นับเป็นการใช้ (4 แบบตามสูตรชีทวิเคราะห์สั่งซื้อ) + localYmd (21 assertions) ⚠️ test อยู่ src/lib/ แต่ source อยู่ _shared (แอป + edge function expiry-alert ใช้ไฟล์เดียวกัน)
npm run test:workqueue     # Golden tests สำหรับ src/lib/workQueue.js — คิวงานวันนี้บนหน้าหลัก (เกณฑ์/สี/ลำดับความเร่ง/คืนบริษัทแยกเลยเส้นตาย) + แถว "ยาเข้าใหม่ / ตัดออก" ท้ายคิว (ไม่หายเมื่อ 0) + แถวรายงานแจ้งซื้อยา 2 แถว + ป้ายแจ้งซื้อบนยาหมดสต็อก + บรรทัดรอบเบิก-รับถัดไป + คิวแบบย่อ 3 เรื่อง/ปักหมุด (58 assertions)
npm run test:formulary     # Golden tests สำหรับ src/lib/formularyChange.js — ยาเข้าใหม่ (รหัสใหม่ · ตัดของยกยอดที่เบิกก่อนรับ · มติรอของ) · ยาตัดออก (มติที่ Master ยังไม่ตั้งธง) · ทะเบียนมติ PTC + ข้อความไลน์ (34 assertions)
npm run test:subviews     # Golden tests สำหรับ src/lib/subViews.js — ค้นระบบรองในช่องค้นหารวม: คำเรียก "5แฟ้ม" · สิทธิ์ผู้เบิก/grant · ทุกแถวมีหน้าใน AppRoot (68 assertions)
npm run test:intents      # Golden tests สำหรับ src/lib/searchIntents.js — คำค้นภาษาพูด: exp N วัน/เดือน · เบิก ปีงบ/ปี/ย้อนหลัง N เดือน · lot + ชื่อยา · ตัดคำเติม
npm run test:po            # Golden tests สำหรับ src/lib/purchaseOrder.js — หน้า "จัดตาม PO": normalizePo · สถานะจากยอดเงิน · ยังไม่มาเป็นชื่อในคลัง · ค้นเลข PO เต็มเทียบตรงตัว · แปลงแถวระบบจัดซื้อ (67 assertions)
npm run test:popupseen     # Golden tests สำหรับ src/lib/popupSeen.js — popup เฉพาะ lot ที่คนนั้นยังไม่เคยเห็น วันละครั้ง (16 assertions)
npm run test:reservecheck  # Golden tests สำหรับ src/lib/reservationCheck.js — ตรวจยอดจองซ้ำหลังส่งใบเบิก + จำลองทุกลำดับ 2 ใบพร้อมกันต้องไม่จองเกิน (17 assertions, ADR-0028)
npm run test:reqtype      # Golden tests สำหรับ src/lib/reqType.js — ประเภทใบจาก MainLog + หน่วยคีย์ + ปุ่มลัง `caseOfLots` + บัตรยาแปลงยอดเป็นลัง `caseBreakdown` (54 assertions)
npm run test:reqstatus    # Golden tests สำหรับ src/lib/requesterReqStatus.js — ขั้นใบเบิกมุมผู้เบิก (การ์ดหน้าหลัก) + เรียงใบที่ต้องกดรับก่อน (18 assertions)
npm run test:alreadygot   # Golden tests สำหรับ src/lib/alreadyGot.js — ตะกร้าใส่ 0 = "ได้ยาไปแล้ว": หมายเหตุ/ประวัติเบิกให้เลือก (25 assertions)
npm run test:survey       # Golden tests สำหรับ src/lib/satisfactionSurvey.js — แบบประเมินความพึงพอใจ (1 ใบเบิก = 1 ใบประเมิน): ใบเบิกที่ยังไม่ประเมิน · ตัดบัญชีทดสอบ/ผู้พัฒนา · ตรวจคำตอบครบ · สรุปรายข้อ/หน่วยงาน (27 assertions)
npm run test:reqedit      # Golden tests สำหรับ src/lib/reqEditRound.js — ผู้เบิกแก้ใบ/เพิ่มยาเข้าใบที่ส่งแล้ว: ยาซ้ำ · แผนบันทึก · ขอเกินไม่บล็อก (increasedOver) · ด่านยอดจองซ้ำ · ถอยรอบ · ข้อความกระดิ่ง · หน่วยคีย์ (38 assertions)
npm run test:onlinereq     # Golden tests สำหรับ src/lib/onlineReqPlan.js — ใบเบิกออนไลน์ → แผนแถวชีทเบิก: เลือก lot · ของไม่พอ/รอตรวจรับ · แถว Master ไม่ใช้ซ้ำ (20 assertions) · ทดลองครบวงจรบนสำเนา ดู docs/features/online-requisition.md §ทดสอบ
npm run test:reservation   # Golden tests สำหรับ src/lib/reservation.js — กฎเลิกหักยอดจอง (ลงชีท + นำเข้าหลังลงชีท) + หักราย lot หน้าค้นหา/หน้าจัดยา (28 assertions, CONTEXT §ตัดยอดชั่วคราว)
npm run test:installenv    # Golden tests สำหรับ src/lib/installEnv.js — ปุ่มติดตั้งแอป (PWA) แสดงแบบไหนต่อเครื่อง: Android prompt / iPhone / LINE in-app / ติดตั้งแล้ว-คอม = ไม่แสดง (14 assertions)
npm run test:reqsheet      # Golden tests สำหรับ src/lib/reqSheetFormat.js — ใบเบิกรูปแบบชีทเบิก (พิมพ์/PDF/Excel): 16 คอลัมน์ = ชีทเบิก B–Q · ความกว้าง = dispense-pdf.ps1 · เรียงตามที่เก็บแบบ Excel (E-10 < E-11 < E-1-3, ภาษาไทยท้าย) · หัวกระดาษ · หน่วยงาน/หมายเหตุแบบชีท · ป้ายเบิกแทน `reqOnBehalf.js` (32 assertions)
npm run test:drugsearch    # Golden tests สำหรับ src/lib/drugSearchText.js — ค้นยาหน้าเบิก (ผู้เบิก): ไม่สนช่องว่าง/จุด/ขีด + แยกคำไม่เรียง + คำเรียกอื่น (พารา/ORS/SK/ครีมไพล/N.S.S) · คำค้น = คำจากรูปใบเบิกจริง 13/11/2569 · ถุงซิป=ถุงซิบ + เรียงขนาด/ทศนิยม (47 assertions)
npm run test:usagereport   # Golden tests สำหรับ src/lib/usageReport.js + usageBaseQty/summarizeUsage/receiptsInRange (drugProfile.js) — หน้า "ค้นยา · สรุปรับ-เบิก": หน่วยปน, ตัดแถวไม่ใช่การใช้, รายหน่วยงาน/น้อยสุดเท่ากัน, รับเข้ารายบิล, ข้อความไลน์/Excel 4 ชีท/ใบพิมพ์ ตรงจอ (53 assertions)
npm run test:tempreport    # Golden tests สำหรับ src/lib/temperatureReport.js — รายงานอุณหภูมิที่เก็บยา: เกณฑ์หลุดช่วงจาก snapshot, ความครบถ้วนนับรอบไม่ใช่แถว + ตัดวันอนาคต, ช่วงเดือนข้ามปี, ปีงบ ต.ค.–ก.ย., รายงานรายเดือน (วันไม่ได้วัด / ค่าใกล้ 09:00 15:00), สรุปจากกราฟ `describeReadings` (ใกล้ขอบตู้เย็น/ห้อง · หลุดช่วงเป็นช่วงวัน · ช่วงขาด ≥3 วัน · กรองผู้บันทึก · แนวโน้ม/เดือนอุ่นเย็นสุด), กราฟ `chartBuckets` วัน/สัปดาห์/เดือน, วันวัดล่าสุดเมื่อช่วงไม่มีค่า (82 assertions)
npm run test:reqpickup     # Golden tests สำหรับ src/lib/reqPickup.js — ผู้มารับยา: normalizePickup (ชื่อว่าง = ไม่บันทึก · หน่วยงานว่าง = หน่วยงานเจ้าของใบ) · formatPickup วงเล็บเฉพาะข้ามหน่วยงาน · pickupStage/pickupHeadline ขั้นส่งต่อการรับยา · fmtPickupAt (27 ข้อ)
npm run test:reqhistory    # Golden tests สำหรับ src/lib/reqHistoryView.js — ประวัติการเบิกผู้เบิก: ค้นชื่อยา/lot · ตารางรายยา (จับด้วยรหัส · ยอดรวมแยกหน่วย · ได้ยาไปแล้วไม่นับ) · สิทธิ์แก้/ลบเฉพาะใบตัวเอง (24 assertion)
npm run test:reqstaff      # Golden tests สำหรับ src/lib/reqStaffView.js — หน้าเบิกยาเจ้าหน้าที่: ขั้นของใบ→แท็บคิว, lot ต่อรายการตามขั้น (ประมาณการ FEFO / ตามชีท / ที่จัดจริง), ตัด allocation เมื่อจัดไม่ครบ, payload จัดยา, หมายเหตุแจ้งแก้, เรียงตามที่เก็บ, ป้ายในคิว, สถานะของรายการจ่ายไม่ครบ `buildSupplyStatus`/`supplyStatusLines` (46 assertions)
npm run test:deadstock     # Golden tests สำหรับ src/lib/deadStock.js — ยาไม่เคลื่อนไหว: นับเดือนไม่มีเบิกใช้จริง · การเบิกที่ไม่นับ · จุดเริ่มนับ · ข้อเสนอคืนบริษัท/PTC · usedBy · มูลค่าแยกชนิดยา `summarizeByType` (37 assertions)
npm run test:dmsic         # Golden tests สำหรับ src/lib/dmsicReport.js + dmsicReportHtml.js — รายงาน 5 แฟ้ม DMSIC: แฟ้ม 5 INVENTORY (ตัดยอด 0/บันทึกเท่านั้น/มิใช่ยา · รวม lot คนละราคา · PACK_COST) · แฟ้ม 4 DISTRIBUTION (ตัดแถวไม่ใช่การจ่ายจริง · กลุ่มหน่วยเบิก · จับคู่แถวบัญชี) · problems ไม่เดา · ชนิดเซลล์ตาม PharSend · ชื่อไฟล์ · กลุ่มปัญหา/หัวข้อภาษาคน · ข้อความไลน์ · ใบพิมพ์ escape HTML · totals · แฟ้ม 3 RECEIPT (PK รหัส+lot+exp+บิล · GPO ตรงตัว · ชนิดการรับ · lot นอกทะเบียน · ราคา 0 · TOTAL_VALUE = QTY × PACK_COST ที่ปัดแล้ว) · BASE_UNIT รายรหัสของยาไม่มี TPU · อ่านผล API (`extractRecords` · `periodRecords` · `pageTotal` · `parseApiErrors`) (100 assertions)
npm run test:drugprofile   # Golden tests สำหรับ src/lib/drugProfile.js — บัตรยา + ค้นหายา: ยอดรวม = โมดอลรายการยาในคลัง, ต่ำกว่า SS = Dashboard, บรรทัด lot+exp, บิลของ lot, เรท/คงอยู่ได้อีก = สูตรหน้าวิเคราะห์สั่งซื้อ, ประวัติเบิกหน่วยงานตัวเอง, โน้ตอธิบายหน่วย, นโยบายคืนราย lot + ค้นหา/จัดกลุ่มตามบริษัท (274 assertions)
npm run test:locationmove  # Golden tests สำหรับ src/lib/locationMove.js — ใบแจ้งย้ายที่เก็บ: กอง code+lot+ที่เก็บ · MainLog · overlay · ย้ายต่อ/ย้ายกลับ · reconcile (30 assertions)
npm run test:headreports  # Golden tests สำหรับ src/lib/headReports.js — หน้ารายงานส่งหัวหน้า: ยอดคงคลัง · หมดอายุ · สรุปเบิก · แจ้งซื้อรอของ · สรุปรับยาแยกซื้อ/สนับสนุน/บริจาค/อื่นๆ + รายเดือน · เดือนสำรองคลัง SR-MMS-0201 + แผนลดมูลค่า (79 assertions — รวมการ์ด 7 เสนอแจ้งซื้อ)
npm run test:usagesummary # Golden tests สำหรับ src/lib/usageSummary.js — สรุปการใช้งาน: แยกคน/ทดสอบ/ระบบ · ตัดวันเวลาไทย · ปีงบ · ใบไม่ซ้ำ (27)
npm run test:returnplan   # Golden tests สำหรับ src/lib/returnPlan.js — ยาต้องเปลี่ยนคืนบริษัท: คัด lot ใช้ไม่ทัน · เรทแปลงหน่วยย่อย · 4 กลุ่ม · ด่วน · lot ไม่มีบิล (41)
npm run test:reqsign      # Golden tests ลายเซ็นบนจอในใบเบิก (45) — สิทธิ์รายช่อง · hash รายการ · ใครดูภาพ/ยกเลิกได้ · วันที่เวลาไทย · กรอบภาพลายเซ็น
npm run test:regulardrugs # Golden tests สำหรับ src/lib/regularDrugs.js — ยาที่หน่วยงานเบิกประจำ + จำนวนแนะนำ + ถึงรอบเบิก · ไม่ได้เบิกนาน · หมวดยา · ใช้ทันกำหนดไหม (34 assertions)
npm run test:swapview      # Golden tests สำหรับ src/lib/swapReturnView.js — popup ยาต้องเปลี่ยน/คืนบริษัท: กล่องนับวัน · ควรคืนไหม · กลุ่ม/ตัวกรอง · ข้อความคัดลอกส่งไลน์ · กระดาษพิมพ์ 9 คอลัมน์ (37 assertions)
npm run test:eslintrules   # กฎ eslint กันบั๊กเดิมซ้ำ (eslint-rules/warehouse.js) — คำค้นไม่ครอบ pgOrValue · supplier_changed ไม่เช็ค "-" · วันที่ปี ค.ศ. · ทำหลายใบโดนใบที่ไม่เห็น
npm run test:linechat      # Golden tests สำหรับ src/lib/lineChatImport.js — ⚠️ ยังไม่มี consumer ในแอป (ดู Dead code ด้านล่าง)
```
