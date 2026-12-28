# นโยบายเปลี่ยน/คืนยาก่อนพ้นเงื่อนไขบริษัท (Swap/Return Alert)

แจ้งเตือนก่อนยาพ้นช่วงที่บริษัทรับเปลี่ยน/คืน — กันยาหมดอายุคาคลังโดยคืนไม่ทัน

## แนวคิด

- นโยบายคืนของแต่ละบริษัทเก็บใน `receive_logs.drug_swap_policy` เป็น **ข้อความอิสระ** (เครื่องอ่านตัวเลขเดือนไม่ได้)
- เฟส 1 สกัดเป็น **ตารางมีโครงสร้าง** `swap_return_policy` (ต่อบริษัท): `return_months` + `can_return` + `differs_by_item`
- โมดอลใกล้หมดอายุ (ระบบแผนผัง [App.jsx](../../src/App.jsx)) จับ lot → บริษัท (supplier) → นโยบาย → คำนวณ **deadline คืน = exp − return_months**
- ถ้า deadline ใกล้ถึง (ภายใน buffer) → เด้ง popup + ปุ่ม "แจ้งหัวหน้า" → audit `flag_swap_return` → กระดิ่งแจ้งเตือน

## ตรรกะ (pure module — golden-tested)

`src/lib/swapPolicy.js` (`npm run test:swappolicy`, 31 assertions):

- **`parseReturnPolicy(text)`** → `{ canReturn, months, differsByItem }`
  - `months`: ดึง "N เดือน/ปี/วัน" (ปี×12, วัน→ceil(N/30)) เลือก**ค่าน้อยสุด** (deadline ปลอดภัยสุด/เตือนเร็วสุด)
  - `canReturn`: `true` ถ้ามีเดือน (แม้ข้อความมี "ไม่รับ" ในข้อยกเว้น — conservative), `false` ถ้าปฏิเสธชัด, `null` ถ้าไม่รู้
  - `differsByItem`: `true` เมื่อ "เงื่อนไขแตกต่างกัน แล้วแต่รายการ" → ผูกระดับบริษัทไม่ได้ → badge "ต้องเช็กเอกสาร"
- **`computeReturnStatus({ exp, months, today, bufferDays })`** → `{ status, deadline, daysToDeadline }`
  - `status`: `ok` (เหลือ > buffer) / `due` (0 < เหลือ ≤ buffer → เด้ง popup) / `overdue` (พ้น) / `no_policy` (ไม่มีเดือน → ไม่เด้ง)
- **`RETURN_ALERT_BUFFER_DAYS = 60`** — จาก p90 lead time การรับของจริง 49 วัน + เผื่อ (ปรับที่ const เดียว)

## Data layer ([db.js](../../src/lib/db.js))

- **`fetchSwapPolicies()`** → `{ [company]: { returnMonths, canReturn, differsByItem, rawNote } }`
- **`fetchSwapReturnDue()`** — แต่ละ row มี `receiveDate` (ISO) = **วันที่คลังรับ lot นั้นล่าสุด** จาก `receive_logs` (แถวเรียง `receive_date` DESC อยู่แล้ว — แถวแรกต่อ code|lot คือล่าสุด) — แสดงเป็น chip "คลังรับ" ใน `SwapReturnPopup` ([AppRoot.jsx](../../src/AppRoot.jsx)) + คอลัมน์ "วันที่คลังรับ" ในใบพิมพ์และ Excel
- ⚠️ **ห้ามเรียก `seedSwapPolicies` ซ้ำ** (ไม่มีโค้ดเรียกใช้แล้ว) — มันเดานโยบายจากข้อความใน `receive_logs` ซึ่งเป็นต้นทางของเส้นตายผิดในตาราง เช่น แอตแลนติค 12 เดือนจากหมายเหตุ "NOTED…" ของ Povidone ตัวเดียว · เซ็นทรัลโพลีเทรดดิ้ง 1 เดือนจาก "รอบที่1…"
- **`seedSwapPolicies(auth)`** — derive นโยบายต่อบริษัท (most-frequent) จาก `receive_logs` ผ่าน `parseReturnPolicy` → upsert (ไม่แตะแถว `source='manual'`); audit `seed_swap_policy`
- **`flagSwapReturn({...}, auth)`** — audit `flag_swap_return` (ไม่แตะ inventory — แค่ flag ติดตามงาน)

## แหล่งนโยบาย = ชีท `เงื่อนไข` + `เงื่อนไข_แจกแจง` เท่านั้น (03/11/2569)

นิยามใน [CONTEXT.md §นโยบายเปลี่ยนยารายบริษัท](../../CONTEXT.md) — บริษัทที่ไม่อยู่ใน 2 ชีทนี้ = ไม่มีนโยบายคืน ไม่คิดเส้นตาย

- **การนำเข้าไม่เติมนโยบายจาก DB แล้ว** — `backfillSwapPolicy` เดิมจับคู่ด้วยรหัสยาอย่างเดียว lot ของแอตแลนติคจึงได้หนังสือของภิญโญเพราะยาตัวเดียวกันเคยซื้อจากภิญโญ (402 แถว ส่วนใหญ่เป็นของบริษัทอื่น). **อย่าเติมกลับ แม้จับคู่รหัส+บริษัท** — ข้อความในชีทมีหมายเหตุเฉพาะบิลปนอยู่ และเติมหรือไม่เติมให้สถานะ lot เท่ากันทุกตัว (จำลองกับไฟล์จริง 03/11/2569)
- **ยืมข้อความจากบิลยาอื่นเฉพาะที่ขึ้นต้น "เงื่อนไขเดียวกันทุกรายการ"** (`COMPANY_WIDE_POLICY_PREFIX`) และกรองใน query ของ `fetchDrugProfile` ด้วย ไม่งั้น `limit(1)` ได้แถวหมายเหตุแล้วหาไม่เจอ
- **โมดอลแผนผัง**: ข้อความนโยบายใน `enriched.swapPolicy` จับคู่รหัส+lot เท่านั้น (`lotDetail` ใน [App.jsx](../../src/App.jsx)) — `lookupDetail` ยัง fallback ระดับรหัสเพื่อเติมบริษัท/waitTime
- **เติมนโยบายให้บริษัทใหม่**: เพิ่มในชีท `เงื่อนไข_แจกแจง` (ได้ tier V2 ราย lot) แล้วนำเข้า — ตาราง `swap_return_policy` ไม่ sync เอง จึงไม่ใช่ที่เติม
- **หมายเหตุนโยบาย (คอลัมน์ F — หนังสือบริษัท/ที่มาข้อความ) เข้าแอปแล้ว 25/11/2569**: `รับยา` AD → `receive_logs.swap_policy_note` → `policyNote` ใน `buildLotReturnPolicies` (เฉพาะ `policySource='lot'`) + `drugPolicyView` → บรรทัด "หมายเหตุ: …" ในบัตรยา + หน้านโยบายคืนบริษัท · `groupCompanyLots` แยกแบบด้วย `source|text|note` (ภิญโญ 20 รายการมี D เดียวกัน หมายเหตุต่างกัน) · **ไม่รวมเข้า `drug_swap_policy`** — บอทพิมพ์ข้อความนั้นลงอีเมลและ parse V1 · บอท/โมดอลแผนผังยังไม่แสดงหมายเหตุ · แก้ F แล้วต้อง `import:receive` ถึงจะขึ้นแอป

## หน้านโยบายคืนบริษัท ([CompanyPolicyApp.jsx](../../src/CompanyPolicyApp.jsx) — staff/admin)

- เข้าจากเมนู รายงาน ▸ นโยบายคืนบริษัท (page `return-policy`) หรือค้นชื่อบริษัทใน Ctrl+K (`CommandPalette` กลุ่ม "บริษัท" — แสดงเฉพาะคนที่เห็นเมนูนี้)
- เป็น**หน้า ไม่ใช่โมดอล** โดยเจตนา: กดแถวยาเปิดบัตรยาซ้อน + จากบัตรไปการ์ดคลัง lot แล้วกดย้อนกลับมาได้ ด้วย navStack เดิม · โมดอลซ้อนบัตรยาต้องเพิ่มชั้น history อีกชั้น บริษัทที่เลือกเก็บใน AppRoot เพราะหน้า remount ตอนกดย้อน
- ตรรกะ pure ใน `drugProfile.js`: `searchCompanies` (ไม่สน ก/ค · เเ/แ · ํา/ำ · วรรณยุกต์ · คำนำหน้าบริษัท) · `buildCompanyPolicyIndex` (รวมแถวซ้ำด้วยการบวก + เรียก `buildLotReturnPolicies` ตัวเดียวกับบัตรยา เส้นตายจึงตรงกัน) · `groupCompanyLots` (กลุ่มตามข้อความ + ที่มา เส้นตายใกล้สุดก่อน กลุ่มไม่มีนโยบายท้ายสุด)
- ค้นได้ทุกบริษัทที่เคยรับยา · ไม่มีของขึ้น "ไม่มี lot คงเหลือ" พร้อมข้อความจากบิลล่าสุด (ดูก่อนสั่งซื้อได้) · lot ที่ระบุบริษัทไม่ได้ไม่อยู่ในบริษัทใด แต่บอกจำนวนท้ายหน้า
- ชื่อที่สะกดต่างกันแยกเป็นคนละบริษัท (เช่น แมคโครฟาร์แลบ / แม็คโครฟาร์แลป · พีเอ็มแอล พลัส จำกัด / กัด) — ต้องแก้ที่ชีท `รับยา`
- E2E: [tests/17-company-policy.spec.js](../../tests/17-company-policy.spec.js)

## หน้าเบิกยา — ผู้เบิกเห็นเงื่อนไขก่อนเบิก (28/12/2569)

เหตุ: ห้องยาเบิกไปแล้วคืนไม่ทันกำหนดบริษัท (เช่น Salbutamol 2mg ต้องเปลี่ยนคืนก่อนหมดอายุ 6 เดือน)
- การ์ดยา: บรรทัดของ lot ที่จะจ่ายก่อน + ราย lot ใน "ดูรายละเอียด lot" · ตะกร้า: ใต้ lot ที่คาดว่าจะจ่าย (ซ่อนเมื่อไม่มีข้อมูลนโยบาย)
- ข้อความ = `requesterPolicyText(rp)` (drugProfile.js) แปลจาก `buildLotReturnPolicies` ตัวเดียวกับบัตรยา · ข้อมูล `fetchLotPolicyInputs(codes)` · hook `useLotPolicies` ใน RequisitionApp
- โหลดไม่สำเร็จ = ไม่แสดงบรรทัด ไม่บล็อกการเบิก
- **ยืนยันก่อนส่งใบ** (user สั่ง 28/12/2569): ยาที่มีวันกำหนดคืน/ไม่รับคืน/พ้นกำหนด (`useByIso`) → ป๊อปอัป "ใช้ทันก่อนกำหนดเปลี่ยนคืนบริษัทไหม" ครั้งเดียวต่อการส่ง · ใช้หมดในกี่เดือน = จำนวนที่ขอ ÷ เรทเบิกเดิมของหน่วยงาน (`usageUntil` ไม่นับของที่หน่วยงานเหลืออยู่) · คืนได้หลังหมดอายุ/ไม่มีข้อมูล = ไม่ถาม

## ประวัติรับยาในโมดอล = strict display (บิลอ้างอิงของ lot)

`ReceiveHistoryDetail` ([AppRoot.jsx](../../src/AppRoot.jsx)) แสดง**การ์ดบิลเต็มเฉพาะ scope `code_lot_exp`** (รหัส+lot+EXP ตรงทั้งสาม — ดู CONTEXT.md §บิลอ้างอิงของ lot) เพราะใช้เป็นหลักฐานแจ้งหัวหน้าเปลี่ยน/คืนยา — ข้อมูลผิดบิลอันตรายกว่าไม่มีข้อมูล (2026-07-19):

- **ตรงเป๊ะ** → การ์ดบิล + note เขียว "ตรงกับ lot + EXP รายการนี้" (`ShieldCheck`) + ช่อง **Lot (ตาม log)** / **EXP (ตาม log)** (พ.ศ. ผ่าน `swapFmtExp`) ให้ผู้ใช้พิสูจน์เองได้
- **scope `code_lot`** (lot ตรง EXP ไม่ตรง/ไม่ระบุ = บิลใกล้เคียง) → ไม่โชว์การ์ด แต่ขึ้น "ไม่พบบิลของ lot/EXP รายการนี้" + กล่องใบ้ **เลขที่บิล + EXP ตาม log + วันที่รับ** (cap 5 ใบ — lot `-` เวชภัณฑ์บิลเยอะ) ให้ไป verify เองในระบบประวัติรับยา
- **scope `code_only`/`none`** → "ไม่พบบิล/ไม่พบข้อมูล" เฉยๆ — **ห้ามโชว์บิลระดับรหัสยาเสมือนเป็นบิลของ lot นี้**
- ⚠️ `matchReceiveDetails` **ยังคง fallback แคบ→กว้างเหมือนเดิม** — strict เฉพาะชั้นแสดงผล เพราะ `supplierForLot`/การเติมบริษัท-นโยบายใน `ExpiryAlertSection` ต้องพึ่ง fallback ระดับรหัส (ถ้า strict ทั้ง helper → banner เตือนคืนบริษัทหายทั้งแผง). helper + `normExpDate` ย้ายไป pure module [src/lib/receiveMatch.js](../../src/lib/receiveMatch.js) (App.jsx import จาก AppRoot ไม่ได้ — circular)
- **โมดอลแผนผัง ([App.jsx](../../src/App.jsx) `renderItemCard`) strict แล้ว (2026-07-19)** — `allMatchedDetails` (fallback 4 ชั้นเดิม) คงไว้เลี้ยง `hasReceiveMatch`/waitTime รอตรวจรับ; ชั้นแสดงผลใช้ `strictDetails`: เลขบิลตรง (`exactMatch` code|lot|invoice — inventory ฝั่งแผนผังมีเลขบิล) หรือถ้า inventory ไม่มีเลขบิล (`-`) → รหัส+lot+EXP ตรงทั้งสาม; ไม่ตรง → "ไม่พบบิลเลขที่ X" + กล่องใบ้บิลใกล้เคียง (cap 5)
- E2E: [tests/12-expiry-swap-return.spec.js](../../tests/12-expiry-swap-return.spec.js) (แผนผังไม่มี E2E ถาวร — verify ด้วย spec ชั่วคราวแล้ว 19/07)

## Schema

`swap_return_policy` (PK = `company`): `return_months numeric`, `can_return bool`, `differs_by_item bool`, `raw_note text`, `source text ('auto'|'manual')` — migration: `swap_return_policy_migration.sql`

## เฟส 1 ไม่รวม (ทำทีหลัง)

- tier % (คืน 100/50/25 ตามช่วงอายุ) — เก็บ `raw_note` ไว้ให้คนอ่านก่อน
- UI ให้ admin แก้ `return_months`/`can_return` (เฟส 1 seed ด้วย SQL/`seedSwapPolicies`)
- บริษัท `differs_by_item` = ไม่คำนวณ deadline (แสดง badge "ต้องเช็กเอกสาร")
- บริษัทที่นโยบายเป็น "วัน" ที่ regex พลาด (rare) → `source='auto'` แก้มือทีหลังได้

## Import CSV (Auto-Match)

`RECEIVE_COL_MAP.swap_automatch` (คอลัมน์ `รายละเอียดเงื่อนไขการแลกเปลี่ยน (Auto-Match)`, Z–AD ในไฟล์รับยา) ถูก merge เข้า `drug_swap_policy` ด้วย เพื่อให้ข้อความ "N เดือน" ครบขึ้น (ทั้ง `importReceiveLogs` ใน db.js และ path ใน ReceiveLogApp.jsx)
