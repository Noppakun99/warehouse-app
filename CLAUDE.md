# CLAUDE.md

คู่มือสำหรับ Claude Code ทำงานกับ repo นี้ — เก็บแต่ภาพรวม convention และ pointer ไป `docs/`

## บทบาทผู้พัฒนา (Senior Software Engineer Mindset)

**ทำงานแบบ senior software engineer ทุกครั้ง** — ไม่ใช่แค่เขียนโค้ดให้เสร็จ แต่ตรวจสอบเชิงระบบ:

1. **คิดเป็นระบบ ไม่ใช่เป็นไฟล์** — แก้ฟีเจอร์ใหม่ต้องตรวจให้ครบ: DB layer (`db.js`) + UI + audit log + notification + permission + mobile + E2E test
2. **Cross-cutting concerns ต้องครอบคลุมทุก sub-app**:
   - **Audit log**: ทุก mutation (INSERT/UPDATE/DELETE) ต้องเรียก `insertAuditLog` พร้อม `auth` ครบ
   - **Notification bell**: action สำคัญที่ staff ต้องรู้ → เพิ่มใน `NOTIF_LABELS` + handler `notifMessage()` ใน [NotificationBell.jsx](src/NotificationBell.jsx) (ดู Critical Rule #12 — ต้อง sync 3 ที่)
   - **Permission**: action ใหม่ต้องเช็คว่า role ไหนทำได้ (`GRANTABLE_SYSTEMS` ใน [UserManagementApp.jsx](src/UserManagementApp.jsx) — `SYSTEM_ACCESS` ลบทิ้งแล้ว 2026-08-01 ดู Critical Rule #23)
3. **Verify ก่อนสรุปเสมอ** — `npm run lint` + reproduce ปัญหา + ตรวจ side-effect ในไฟล์อื่น (ดู section "Verify ก่อนสรุป" ด้านล่าง)
4. **คุณภาพมากกว่าความเร็ว** — เจอ gap ระหว่างทาง (เช่น label หายไปใน UI) ให้ flag กับ user ก่อนเสมอ ไม่เงียบ
5. **ไม่ duplicate test/skill** — ก่อนเพิ่มไฟล์ test/skill ใหม่ ต้อง grep หาของเดิมก่อน (กฎ "อ่านก่อนแก้")

## เช็คโฟลเดอร์พักเอกสารเรื่อยๆ (user สั่ง 08/10/2569)

`C:\Users\PRH0000484\OneDrive\เอกสารคลังยา_รอลง\` มี 7 โฟลเดอร์ — **มีไฟล์ = งานที่ยังไม่ได้ลง** (ลงเสร็จต้องย้ายออกเสมอ):

| โฟลเดอร์ | งาน |
|---|---|
| `ใบเบิกยา\` | ลงชีท `เบิก ` → PDF → คิวพิมพ์ → นำเข้าแอป · **หน่วยงานภายนอก (ศบส.1–4 · รพ.สต.คูคต · เทศบาลนครรังสิต · วัดประยูร) ต้องเพิ่มชีท `<ว.ด.ปป>` ในไฟล์สรุปเบิกยาของศูนย์นั้นด้วยทุกใบ** (`Desktop\รพ.สต_เบิกยา\<ศูนย์>\…ปีงบ70.xlsx` — memory `rpst-dispense-summary`; `check-complete.py` ข้อ 8 ตรวจ) |
| `บิลยา\` | ลงชีท `รับยา` + Master → ดัชนีบิล → นำเข้าแอป → ใบส่งบิลจัดซื้อ → **คิวพิมพ์** → **ลงยามาส่งในระบบติดตามการสั่งซื้อของจัดซื้อ** (ดู `/bill-entry` ข้อ 8) |
| `ใบคืนยา\` | ใบคืน/ใบยืมที่เซ็นแล้ว → ทะเบียน `รพ.ยืมยา` + หลักฐาน |
| `รูปตรวจรับยา\` | ลงตรวจรับ (รับยา P/Q + `รับเข้า` P/Q + Master C/AX) → นำเข้าแอป → **เอกสารสรุปตรวจรับ** `python scripts/inspection_ack.py --date <วันตรวจรับ>` (preview → `--commit` = PDF + ทะเบียน + คิวพิมพ์ให้เอง) → `print-queue.py` (user สั่ง 21/10/2569 — CONTEXT §เอกสารสรุปตรวจรับ) |
| `จัดซื้อเซ็นรับ\` | รูปใบส่งบิลจัดซื้อ (สบ.70/xxx) ที่จัดซื้อเซ็นแล้ว → ติ๊ก `_ทะเบียนส่งบิลจัดซื้อ.csv` → ย้ายรูปไป `ส่งบิลให้พี่โก้\เซ็นรับ\` (เพิ่ม 08/10/2569) |
| `ผู้ตรวจรับเซ็น\` | รูปเอกสารสรุปตรวจรับ (ตร.70/xxx) ที่ผู้ตรวจรับเซ็นแล้ว → ติ๊ก `เอกสารตรวจรับ\_ทะเบียนเอกสารตรวจรับ.csv` (ผู้ตรวจรับเซ็น · วันที่เซ็น ทุกแถวของเลขนั้น · รายการที่ไม่ได้ ✓ จดหมายเหตุ + ถาม user) → ย้ายรูปไป `เอกสารตรวจรับ\เซ็นแล้ว\` (เพิ่ม 21/10/2569) |
| `ยาหมดอายุหรือใกล้หมดอายุ\` | รูปกล่องยา · ใบขอคืน/ใบรับคืน RT ของ GPO · จดหมายรับเปลี่ยนจากบริษัท → ยังไม่ตัดยอด = ลงชีท `เบิก ` หน่วยงาน `เบิกยาหมดอายุจากคลัง` ก่อน → ทะเบียน `รายการยาหมดอายุ\ทะเบียนยาหมดอายุ_…xlsx` (ย้ายชีท `รอเปลี่ยนคืน`→`ส่งคืนแล้ว` · วันที่ส่งคืน · เลขเอกสาร · ชื่อรูป) + `_ทะเบียนเลขรอบVX.csv` (ทำใบ GPO ใช้ `/gpo-exchange-form`) → ย้ายรูปไป `Desktop\ยอดคงคลัง\เปลี่ยนคืนบริษัท\` ชื่อขึ้นต้นเลข VX (ใบเก่าก่อนมีเลข VX → `GPO ใบขอคืนเขียนมือ ก่อนใช้เลข VX\`) · ไม่ลง `_ดัชนีบิล.csv` · ของเปลี่ยนกลับมา = ลงรับ `แลกเปลี่ยนยา` (memory `expired-drug-register` · `vx-return-evidence-rule` · เพิ่ม 27/11/2569) |

**เช็คทุกครั้งที่**: (1) เริ่ม session (2) **จบงานย่อยแต่ละชิ้น** — user มักวางไฟล์ใหม่ระหว่างที่ทำงานอื่นอยู่ (3) ก่อนสรุปงานให้ user · คำสั่ง: `find "/c/Users/PRH0000484/OneDrive/เอกสารคลังยา_รอลง" -type f` (หรือ `python scripts/check-complete.py` ซึ่งตรวจข้อนี้ด้วย) · เจอไฟล์ → บอก user ในสรุปว่าค้างกี่ไฟล์ โฟลเดอร์ไหน แล้วถามว่าจะลงต่อเลยไหม · ขั้นตอนละเอียดอยู่ใน memory `document-inbox`

**บันทึกการทำงานรายวัน (user สั่ง 28/10/2569 — เก็บไว้ไล่ดูงาน+ไฟล์ที่ทำแต่ละวัน · ไม่พิมพ์/ไม่ส่งทุกวัน รอ user เรียกส่งหัวหน้าทีเดียว)**: ก่อนสรุปงานทุกครั้ง → เรื่องที่ไม่มีทะเบียน (ตัดสินใจ · เปลี่ยนวิธีทำงาน · รอหัวหน้า · หลักฐานที่ได้รับ) append `Desktop\ยอดคงคลัง\บันทึกการทำงาน\_บันทึกเพิ่ม.csv` แล้ว `python scripts/daily-log.py` (สร้าง Excel รายเดือนใหม่จากทะเบียนทั้งหมด) · **งานที่ผิดพลาด + การแก้ไข (user สั่ง 04/11/2569 ให้รายงานเห็นตัวเลข): พบเมื่อไร append `_บันทึกผิดพลาด.csv` ทันที แก้แล้วกรอกวันที่แก้ · รวมบิล/ใบเบิก/COA ที่ต้นทางผิดด้วย (user สั่ง 05/11/2569)** → ชีท ความผิดพลาด · **แก้ไขแอปทุกครั้ง (user สั่ง 19/11/2569): append `_บันทึกเพิ่ม.csv` หัวข้อ `แก้ไขแอป: …` + เหตุผลการแก้ (ใครสั่ง/ปัญหาที่เจอ) + สถานะ commit/ขึ้นเว็บ ทุกเรื่อง** — [docs/features/daily-work-log.md](docs/features/daily-work-log.md)

**ใบแจ้งย้ายที่เก็บ (เจ้าหน้าที่กด "ย้ายที่เก็บ" ในแผนผัง) — check-complete ข้อ 11 เจอใบ `pending` → รัน `/apply-location-moves` ได้เลยไม่ต้องถาม** แล้วรายงานในสรุป (user อนุญาตถาวร 27/10/2569 · คอมคลังไม่เปิดทิ้ง จึงลงตอนเปิด session ไม่ใช้ Task Scheduler) · Excel เปิดอยู่ / ด่าน diff ไม่ผ่าน / ใบ `conflict` = หยุดถาม user

**⛔ ลงใบเบิก: โหลด `/dispense-entry` ก่อนอ่านรูป · ลงบิล: โหลด `/bill-entry` ก่อนอ่านรูป** — กฎละเอียดทั้งหมดอยู่ในนั้น · hook กันการ Read รูปในโฟลเดอร์พัก `ใบเบิกยา\` และ `บิลยา\` จนกว่าจะโหลด แต่รูปที่แนบมาในแชทไม่มี hook กัน ต้องโหลดเอง · ห้ามพลาดแม้ไม่ได้เปิด skill:
- ใบเบิกฟอร์มพิมพ์รายการ: ฝั่งขวาอาจพิมพ์เลื่อนจากฝั่งซ้าย 1 บรรทัด ผูกตัวเลขผ่านหน่วยนับข้างตัวเลข ไม่ลากจากชื่อยา
- ชีทเบิก: ลงคอลัมน์ AD ก่อนทำ PDF · สูตร T ตัดเฉพาะช่วงงวดปัจจุบัน ห้ามลงย้อนงวดที่ปิดแล้ว
- บิลใหม่ออกเลข สบ. ใหม่เสมอ ห้ามรวมเข้าเลขเดิมโดยไม่ถาม user · แถว Master ซื้อใหม่ คอลัมน์ B = `ยังไม่ได้ส่ง`

## Commands

```bash
npm run dev          # Start development server
npm run build        # Production build
npm run lint         # Run ESLint (⚠️ ไม่ใช่ 0 — มี error ค้างเดิม ดู docs/workflow.md §ก่อน commit)
npm run preview      # Preview production build
npx eslint <ไฟล์>    # lint เฉพาะไฟล์ที่แก้ — ใช้ตัวนี้ก่อน commit ไม่ใช่ npm run lint
node src/lib/<x>.test.js   # รัน golden test ไฟล์เดียวตรงๆ (ไม่มี framework จึงไม่มี -t/--filter)
npm run test:<ชื่อ>        # golden test รายโมดูล — รายชื่อ + จำนวน assertion + ที่อยู่ไฟล์ test อยู่ docs/testing.md §Golden tests
```

### นำเข้า Excel เข้า DB ผ่าน CLI — skill `/import-excel`

`npm run import:<receive|master|dispense|reorder|loan|purchase|ledger>` · **dry-run เป็นค่าเริ่มต้น `--commit` = เขียนจริง (ไม่ใช่ `git commit`)** · receive/master/dispense/purchase = 🔴 DELETE ALL แล้วใส่ใหม่ (สำรองอัตโนมัติ) · `node scripts/stock.mjs <คำค้น>` เช็คคงเหลือ · ตารางเต็ม + กับดัก → [docs/workflow.md §นำเข้า Excel CLI](docs/workflow.md)

### เขียนกลับลงไฟล์ `.xlsm` (แก้ชีทแทนคลัง) — Excel COM ผ่าน PowerShell เท่านั้น

**⛔ ก่อนเขียน `.xlsm`/`.xlsx` ของคลังทุกครั้ง (ลงบิล · ลงใบเบิก · ยืม-คืน · แก้สูตร · ย้ายชีท) ต้องโหลด skill `/excel-com`** — ขั้นตอนบังคับ 10 ขั้น + กับดักทั้งหมด (REGEXREPLACE/packsize · VBA codepage 1252 · spill · เปลี่ยนรหัส/ชื่อยา · copy ชีทข้ามไฟล์ · ย้าย snapshot) ย้ายไปอยู่ในนั้น 19/10/2569 · 5 ข้อที่ห้ามพลาดแม้ไม่ได้เปิด skill:
1. **ห้ามเขียนด้วย SheetJS** (อ่านได้อย่างเดียว) — macro / table / สูตร structured reference หายหมด
2. **ไฟล์ใน OneDrive ห้ามเปิดผ่าน COM ตรงๆ แม้งานเล็ก** — AutoSave เซฟลงไฟล์จริงภายในวินาที → copy ไป scratchpad → แก้ → ตรวจ → วางกลับ
3. **`.xlsm` ใช้ `AutomationSecurity = 3` + แก้เฉพาะค่าเซลล์** — เพิ่ม/ลบ/copy ชีท หรือ security 1 แล้ว Save = VBA เป็น codepage 1252 แมโครอ่านชื่อชีทไทยไม่ได้
4. **`Calculate()` ห้าม `CalculateFull()` + diff ทีละเซลล์กับสำเนาเดิมก่อนวางกลับ** — Excel เครื่องนี้ไม่มี `REGEXREPLACE` packsize/หน่วยย่อย (Master AQ/AR) เพี้ยนแบบเงียบ ต้องไม่เปลี่ยน
5. **Excel ค้าง/ไฟล์ล็อก → ให้ user End task `EXCEL.EXE` เอง** — Claude ไม่ได้รับอนุญาตให้ kill process

### ขึ้นเดือนใหม่ในไฟล์ Master

**⛔ ก่อน `/upgrade-month-v3` ต้องโหลด `/month-rollover-traps`** (สูตร S/T/Z · มูลค่า · macro · ชีทวิเคราะห์ · ยืม-คืนมีมูลค่า) · ข้อที่ใช้นอกรอบขึ้นเดือนด้วย:
- ห้ามแทรกคอลัมน์ Master ก่อน AC (macro อ้าง index ตายตัว) · ห้ามรัน Module2 และห้ามแก้ชื่อชีทใน macro นั้น · ย้ายคอลัมน์ชีทวิเคราะห์ต้องแก้สกิลที่อ้างตัวอักษรคอลัมน์ด้วย
- ยืม-คืนตั้งแต่ ต.ค.69: แถว `คืนยา` ใส่ราคาทุนเดิม · แถว `ยืมยา` ใส่ราคาซื้อล่าสุด · ห้ามแก้ชนิดรายการ L ของแถวเบิกเป็น `ยืมยา`
- **⛔ แก้ยอดคงคลัง/มูลค่าของงวดที่ส่งบัญชีแล้วเมื่อไร ต้องแก้ไฟล์รายงานยอดส่งบัญชีของงวดนั้นตามทุกครั้ง** (user สั่ง 08/10/2569 — เคยแก้แค่ Master แล้วไฟล์รายงานค้างยอดเดิม) แล้ว verify ให้ตรงกันทุกไฟล์: Master snapshot · ไฟล์รายงาน · ไฟล์ที่หัวหน้าแก้ · ทะเบียนจัดซื้อ (รายละเอียด memory `sync-accounting-report-after-stock-fix`)

**Test + นำเข้าผ่านปุ่มในแอป (`ExcelSync.jsx`)**: Golden tests · E2E Playwright · ExcelSync → [docs/workflow.md §Test](docs/workflow.md) · ⚠️ **E2E 03/04/05/06 เขียนลง Supabase ระบบจริง — รันเมื่อได้รับอนุญาตเท่านั้น** · logic ที่ test ด้วย node ต้องเป็น pure module ไม่ import `supabase`

## Architecture

**⛔ ก่อนแก้ไฟล์ใน `src/` · `supabase/functions/` · `tests/` · `scripts/loan-slip.mjs` ต้อง Read [src/CLAUDE.md](src/CLAUDE.md) ก่อน (ครั้งเดียวต่อ session)** — **ไม่โหลดเอง** (ทดสอบ 19/10/2569: Read ไฟล์ใน `src/lib/` ผ่านส่วนขยาย VS Code ไม่มีเนื้อหา src/CLAUDE.md แนบมา) · **บังคับด้วย PreToolUse hook** [.claude/hooks/require-src-claude-md.mjs](.claude/hooks/require-src-claude-md.mjs) (19/10/2569): Edit/Write ไฟล์ใน path เหล่านี้ถูกปฏิเสธจนกว่าจะ Read src/CLAUDE.md หลัง /clear·compact ล่าสุด — ไม่ครอบการแก้ผ่าน Bash (sed/heredoc) · ในนั้น: app flow + navStack/history + PWA · data layer · pure modules · dead code · Key shared functions · **Critical Rules ตัวเต็ม** · **Do Not งานโค้ด** · ตัวชี้ไป [docs/architecture/](docs/architecture/) (Navigation shell · Sub-apps ทุกตัวรวมฟอร์มพิมพ์) (กฎ #10/#11 edge function · `clickMenu`/แถบล่างจอใน tests · anchor ใบยืม-คืนยา)
Single-page React (ไม่มี React Router) — ทุก Supabase query ผ่าน `src/lib/db.js` · schema [docs/schema.md](docs/schema.md)

## Documentation Index

| เรื่อง | ไฟล์ | อ่านเมื่อ |
|---|---|---|
| Domain glossary | [CONTEXT.md](CONTEXT.md) | **ก่อนคุย/แก้ domain logic** — ไฟล์ใหญ่ Grep หัวข้อก่อน |
| ADR | [docs/adr/](docs/adr/) | ก่อนเปลี่ยน architecture / หาเหตุผล decision เดิม |
| Auth & Roles | [docs/auth.md](docs/auth.md) | แก้ login/role/permission |
| anon key เต็มสิทธิ์ | [ADR-0016](docs/adr/0016-anon-key-full-db-access.md) | **ก่อนสร้างตารางใหม่** / เก็บข้อมูลประเภทใหม่ |
| Common patterns | [docs/patterns.md](docs/patterns.md) | **ทุกครั้ง** ก่อนแก้ component |
| DB schema, Excel cols | [docs/schema.md](docs/schema.md) | แก้ DB schema / Excel export |
| Monthly Stock Ledger | [ADR-0007](docs/adr/0007-monthly-stock-ledger.md) | แก้ `StockLedgerApp` / seed master CSV |
| กางชีทเบิกรายเดือน | [ADR-0020](docs/adr/0020-dispense-sheet-unpivot-true-date.md) · [CONTEXT.md §ชีทเบิกรายเดือน](CONTEXT.md) | นำเข้าเดือนย้อนหลัง |
| นโยบายคืนยา tier % + cond_am | [ADR-0014](docs/adr/0014-structured-return-policy-tier-percent.md) · [ADR-0015](docs/adr/0015-cond-am-does-not-override-explicit-tier.md) | แก้เตือนคืนบริษัท (sync 4 ที่ + redeploy edge fn) |
| รอบเปลี่ยน/คืนบริษัท VX | [ADR-0024](docs/adr/0024-vendor-exchange-cycle-number.md) · [CONTEXT.md §เลขที่รอบ](CONTEXT.md) | แก้ `vendorExchange.js` / ฟอร์มคืนบริษัท |
| ยืม-คืนมีมูลค่า | [handoff](docs/handoff-2026-10-04-loan-valuation.md) · [design](docs/design-loan-valuation.md) | แก้มูลค่ายืม-คืนใน Master / ขึ้นเดือน |
| ของส่งต่อผู้ดูแลไม่นับค้างคืน | [ADR-0025](docs/adr/0025-pass-through-loan-closed-on-handover.md) · [CONTEXT.md §ของค้างคืน](CONTEXT.md) | แก้ `DrugLoanApp` |
| แจ้งซื้อแล้ว (รายงานซื้อยาเข้าแอป) | [docs/features/purchase-request.md](docs/features/purchase-request.md) · [ADR-0030](docs/adr/0030-purchase-request-from-excel-report.md) | แก้ `purchaseReportSheet.js` / แท็บแจ้งซื้อแล้ว / ป้ายบัตรยา |
| ส่งต่อ 30/11 บ่าย: **เช็ค font บทคัดย่อ HA27 ร่าง 5 ตามข้อกำหนด HA (ทำทันที)** + แบบประเมินความพึงพอใจต่อใบเบิกเสร็จ ตารางสร้างแล้ว รอ commit + LINE OA + ปิดยอด พ.ย. ≤ 3/12 | [handoff](docs/handoff-2026-11-30-ha27-draft5-satisfaction-survey.md) | **เริ่มงานต่อจากเครื่องอื่น** |
| ส่งต่อ 20/11 ใบพิมพ์ใบเบิก + โมดอลรอตรวจรับ push แล้ว — **ยังไม่ verify + ค้าง 5 กลุ่ม/ยาไม่เคลื่อนไหวแบบ ข/deploy** | [handoff](docs/handoff-2026-11-20-print-pending-modal.md) | **เริ่มงานต่อจากเครื่องอื่น** |
| ผู้ทำงานคนที่ 2 (Claude Pro อีกบัญชี เครื่องคลัง) | [docs/second-operator.md](docs/second-operator.md) | **user พิมพ์ "รับช่วงงานต่อ"** / สลับบัญชี Claude / โควตาใกล้หมด |
| Navigation + Sub-apps | [navigation-shell.md](docs/architecture/navigation-shell.md) · [sub-apps.md](docs/architecture/sub-apps.md) | แก้เมนู/แถบล่างจอ · แก้ sub-app หรือฟอร์มพิมพ์ |
| Roadmap | [docs/roadmap.md](docs/roadmap.md) | วางแผน feature ใหม่ |
| Testing | [docs/testing.md](docs/testing.md) | รัน/แก้ test |
| Deployment | [docs/deployment.md](docs/deployment.md) | ขึ้นเว็บจริง / deploy ไม่ผ่าน |
| ใบเบิกออนไลน์ → ชีทเบิก | [docs/features/online-requisition.md](docs/features/online-requisition.md) | ลงใบเบิกออนไลน์ห้องยาG / แก้ `online-req.mjs` · `onlineReqPlan.js` |
| บอทประกาศรอบเบิก-รับ | [docs/features/requisition-announce.md](docs/features/requisition-announce.md) | แก้บอท / ปฏิทินวันหยุด |
| Expiry Alert Edge Function | [docs/expiry-alert-edge-function.md](docs/expiry-alert-edge-function.md) | แก้/deploy expiry alert |
| INVS มาตรฐาน สธ. | [docs/invs-warehouse-reference.md](docs/invs-warehouse-reference.md) | **ก่อนออกแบบฟีเจอร์คลังใหม่** |
| วิธีทำงานกับ AI (Nate Herk) | [docs/reference-nateherk-ai-automation.md](docs/reference-nateherk-ai-automation.md) | ปรับ CLAUDE.md/skill/hook · **token ไม่พอ** |
| handoff เก่า (13/11 · 15/11) · แผน INVS · Dashboard · Apps Script backup · คลิปแอปมือถือ · ดีไซน์เมนู | [docs/README.md §ดัชนีเพิ่มเติม](docs/README.md) | ค้นเรื่องเก่า / reference |

## Skills (`.claude/skills/`)

คำอธิบายทุกตัวมีในรายการ skill ของระบบอยู่แล้ว ที่นี่เก็บเฉพาะข้อบังคับ:
- `/excel-com` — **โหลดก่อนเขียน `.xlsm`/`.xlsx` ของคลังทุกครั้ง**
- `/dispense-entry` · `/bill-entry` — โหลดก่อนอ่านรูปใบเบิก/บิล
- `/month-rollover-traps` — โหลดคู่กับ `/upgrade-month-v3`
- `/close-month-notice` — **ทำทุกเดือนหลังปิดยอด**
- `/apply-location-moves` — check-complete เจอใบ pending รันเลยไม่ต้องถาม (อนุญาตถาวร 27/10/2569) · conflict ถาม user
- `/handoff` — ก่อน `/clear` ที่ ~250K token ([hook](.claude/hooks/context-guide.mjs) เตือนเอง) · วัดผล `python -B scripts/tok.py --since <วันที่>`
- `/purchase-request-report` — หลัง publish ทุกรอบทำสำเนา `archive_copy.ps1` (user สั่ง 14/10/2569)
- `/work-closeout` — **ด่านปิดงานกันตกหล่น ก่อนสรุปงานทุกครั้ง** (user สั่ง 24/11/2569) · เรื่องรอบหน้าต้องอยู่ในทะเบียนที่สคริปต์อ่าน (`_เพิ่มรายงานแจ้งซื้อ.csv` · `_ทะเบียนตามยา.csv`) ไม่ใช่แค่นัดเตือน
- `/return-policy-check` — นโยบายคืนบริษัทราย lot (ตรรกะเดียวกับบัตรยา) + เทียบป้าย "บริษัทไม่รับคืน" ในบอทด้วย `{"dryRun":true}`

**เมื่อสร้าง UI ใหม่ → อ่าน `.claude/skills/ui-style-guide/SKILL.md` ก่อนเสมอ**

## Workflow

### Karpathy Principles (รายละเอียด `/karpathy-checklist`)

1. **Think Before Coding** — บอก assumption · ตีความได้ 2 แบบให้ถาม user
2. **Simplicity First** — โค้ดน้อยที่สุดที่ตอบโจทย์ · มี skill แล้วใช้ skill
3. **Surgical Changes** — แตะเฉพาะที่ขอ ทุกบรรทัดต้องโยงกลับคำขอได้
4. **Goal-Driven** — ทุกขั้นมีเกณฑ์ verify

---

1. **อ่าน CLAUDE.md ก่อนเสมอ** — และ point ไปยัง doc ที่เกี่ยวข้อง
2. **อ่านไฟล์ที่จะแก้ก่อน** — ห้าม assume โครงสร้าง
3. **เช็ค skill** — ถ้างานตรงกับ skill ให้ใช้แทนเขียนใหม่
4. **แก้เฉพาะที่ถาม** — ไม่ refactor รอบข้าง ไม่เพิ่ม feature ที่ไม่ได้ขอ
5. **ตรวจ db.js** — เพิ่ม/แก้ field ใดๆ ต้องอัพเดต `src/lib/db.js`
6. **Thai text** — UI ทั้งหมดเป็นภาษาไทย (ยกเว้น field/code/technical term)
7. **อัพเดตเอกสารอัตโนมัติ** — หลังเสร็จงาน ถ้าเอกสารยังไม่ครอบคลุม ให้สรุปเพิ่มในไฟล์ที่เหมาะสม (CLAUDE.md หรือ docs/)

### Verify ก่อนสรุป (CRITICAL)

**กฎเหล็ก: อย่าเชื่อสมมติฐานแรก — ตรวจสอบทุกครั้งก่อนสรุป/แก้โค้ด**

- **ก่อนแก้บั๊ก**: ต้อง reproduce ปัญหาได้ก่อน — อ่านโค้ดจริง (Read tool) ไม่ใช่เดาจากชื่อไฟล์/ฟังก์ชัน
- **ก่อนรายงานว่าเสร็จ**: ต้อง verify ว่าการแก้ทำงานจริง — รัน `npm run lint` หรือ `npm run build` เป็นอย่างน้อย
- **ก่อนอ้างว่าฟีเจอร์ใช้ได้**: ถ้าเป็น UI → ต้องทดสอบใน browser; ถ้าทดสอบไม่ได้ → บอกชัดเจนว่ายังไม่ได้ทดสอบ
- **ก่อนเชื่อ memory/CLAUDE.md**: ถ้า memory ระบุว่ามี function/file ใด → grep หรือ Read ยืนยันว่ายังมีอยู่จริง
- **เจอข้อมูลขัดแย้ง** (memory vs โค้ดจริง) → เชื่อโค้ดจริง แล้วอัพเดต memory/CLAUDE.md
- **อย่าสรุปจากข้อมูลแค่ส่วนเดียว** — ถ้า query Supabase ได้ ≤ 1000 rows ต้องใช้ `fetchAllRows` ก่อนสรุป

### Commit · deploy · เพิ่มฟีเจอร์ · แก้บั๊ก · อัพเดตเอกสาร → [docs/workflow.md](docs/workflow.md)

- **ไม่ทำเอง — ต้องรอ user สั่ง**: `git commit` · `git push` · `gh pr create` · `git reset --hard` · `git push --force` · ห้าม `--no-verify`
- ก่อน commit: `npx eslint <ไฟล์ที่แก้>` (ทั้ง repo มี error ค้างเดิม — เทียบ baseline ก่อนโทษตัวเอง) · ตรวจ `git diff` ไม่มี `.env` / `test-results/` / `supabase/.temp/` · message `แก้บั๊ก:` `เพิ่ม:` `ปรับ:` `refactor:` `docs:` เน้น "ทำไม"
- **⛔ Netlify Free ~20 deploy/เดือน**: push วันละครั้ง (deploy แล้ววันนี้ → บอกโควตาก่อนแล้วถาม) · commit เอกสารล้วนใส่ `[skip ci]` · มีโค้ดรวมอยู่ห้ามให้ commit บนสุดเป็น `[skip ci]` → [docs/deployment.md §โควตา build](docs/deployment.md)
- เพิ่มฟีเจอร์ 2+ ไฟล์ → `/plan` · column DB → `/add-db-column` · CSV → `/add-csv-column` · print → `/new-print` · search bar → `/drug-search-bar` · ก่อน deploy → `/pipeline`
- เพิ่ม/แก้ field → อัพเดต `db.js` + `docs/schema.md` · domain term → `CONTEXT.md` · decision กลับยาก → `docs/adr/`

## Technical References

- **DB layer**: `src/lib/db.js` — query/insert/delete ทุกตัวอยู่ที่นี่เท่านั้น
- **Supabase client**: `src/lib/supabase.js` — อย่า import ตรงใน component
- **Icon**: `lucide-react` — ห้ามใช้ emoji ใน UI, ห้าม icon library อื่น
- **Date format**: DB = ISO `YYYY-MM-DD`, UI = `DD/MM/YYYY` (พ.ศ. +543)
- **Thai font in print**: Sarabun ผ่าน Google Fonts (ใน print popup เท่านั้น)
- **Env vars**: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` ต้องมาจาก `.env`
- **Tailwind**: 3.x — เลี่ยง arbitrary values (`w-[123px]`) ถ้าทำได้
- **React**: 19.x — functional components + hooks เท่านั้น
- **เว็บที่ต้องล็อกอิน (Supabase/Google/GitHub) · MCP supabase** → [docs/workflow.md §เบราว์เซอร์ + MCP](docs/workflow.md) — ห้าม Chromium ของ Playwright (ใช้ `scripts/open-chrome.ps1`) · token/รหัสผ่านห้ามพิมพ์ลงแชท · MCP token หมดอายุ 30/06/2570

- **Key shared functions ย้ายไป [docs/architecture/modules-and-functions.md](docs/architecture/modules-and-functions.md)** (26/11/2569 — เดิมอยู่ src/CLAUDE.md) — `fetchDashboardAlerts` · บัตรยา/ค้นหา · `fetchDashboardCharts` · `printApBatch` · `printTrackingList` · `resolveAuditUserName` · `resolveDispenseDepartment` · `fetchInventoryLocations` · `importDrugLoans` · `billMatchesQuery` · `matchReceiveDetails` + AP Workflow stages + Picking workflow actions

## Critical Rules (ต้องอ่าน)

**ตัวเต็มย้ายไป [src/CLAUDE.md](src/CLAUDE.md) §Critical Rules — ไม่โหลดเอง ต้อง Read ก่อนแก้โค้ด (ดู §Architecture)** — เลขกฎเดิม (โค้ด/เอกสารอ้าง "CLAUDE.md rule #N") · ดัชนี:

#1 Audit Log Auth · #2 Supabase 1000-row limit · #3 Date Input · #4 Print view · #5 Mobile layout · #6 Stat consistency · #7 Department list 2 ระบบ · #8 ReceiveLog scan · #9 Debugging data issues · #10 Edge Function email UTF-8 · #11 drug_swap_policy เป็น merged column · #12 Notification & AuditLog sync · #13 Reorder single source of truth · #22 Import master CSV "วิเคราะห์สั่งซื้อ" = header detect + strip emoji · #14 Date input อ่าน [docs/patterns.md](docs/patterns.md) ก่อนเสมอ · #15 Summary chart lookup ต้องใช้ map เต็ม ไม่ใช่ sliced top-N · #16 NON_DEPARTMENTS ใน DispenseLogApp · #17 AP Workflow search ค้นชื่อยาได้ · #18 dataRange state ใน summary modal · #19 AP bill identity = composite key ไม่ใช่ bill_number · #20 ยืนยันตรวจรับ = บังคับ checklist + รูป · #21 บิลสแกน AI ต้อง map drug_code ผ่าน `drug_name_alias` · #22 Stock Ledger identity = cost-layer key, ปิดงวด freeze · #23 Permission = role baseline + per-user grant (key ต้องตรง 3 ที่)

## Do Not (Hard Rules)

กฎเฉพาะงานโค้ดอีก 11 ข้ออยู่ [src/CLAUDE.md](src/CLAUDE.md) §Do Not งานโค้ด

- **🛑 อย่าพิมพ์ tool call เป็นข้อความ (กันหยุดกลางคัน)** — ทุกครั้งที่จะเรียก tool **ต้องเป็น proper tool invocation ผ่านระบบจริง** ห้าม emit `<invoke …>` / `<parameter …>` เป็น text ใน response เด็ดขาด เพราะมันจะกลายเป็นข้อความธรรมดา → turn จบโดย tool ไม่ทำงาน → "หยุดเอง". **เตือนตัวเองทุก turn:** (1) ก่อนปิด turn ถ้ายังมีงานค้าง ต้องมี tool call จริง ไม่ใช่ text ที่หน้าตาเหมือน tool call; (2) หลังเรียก tool ต้อง **เห็น tool result กลับมาก่อน** จึงเขียนข้อความสรุป — ถ้าไม่เห็น result แปลว่า call ไม่ได้ส่ง ให้เรียกใหม่ทันที **ห้ามจบ turn**. กับดักนี้มักเกิดหลัง `ToolSearch` โหลด schema ใหม่ (เช่น MCP) — ระวังเป็นพิเศษ
- **อย่าเรียก `supabase` โดยตรงในไฟล์ component** — ต้องผ่าน `src/lib/db.js` เสมอ
- **อย่าสร้างไฟล์ `.css` แยก** — Tailwind utility เท่านั้น
- **อย่า hardcode ค่าใดๆ ที่ควรมาจาก `.env`** — โดยเฉพาะ API key และ URL
- **อย่าเพิ่มฟีเจอร์ที่ไม่ได้ถูกขอ** — แก้เฉพาะที่ถาม ไม่ refactor รอบข้าง
- **อย่าใช้ mock/hardcode data ใน component** — ถ้าไม่มี supabase ให้ return null หรือ empty state
- **อย่าใช้ emoji ใน UI** — ใช้ `lucide-react` เท่านั้น
- **อย่าเปลี่ยน UI text เป็นภาษาอังกฤษ** — ทุก label, placeholder, alert ต้องเป็นภาษาไทย
- **อย่าเพิ่ม comment อธิบายโค้ดที่ self-evident** — เพิ่ม comment เฉพาะ logic ซับซ้อน
- **อย่า push หรือ commit โดยไม่ได้รับคำสั่ง** — ถามก่อนเสมอ
- **ยาออกจากบัญชี (มติ PTC) ต้องตั้งธง 2 ที่ — ที่เดียวไม่พอ**: (1) **Master คอลัมน์ A "ผลการพิจารณา"** `คงไว้`→`ตัดออก` ทุกแถวของรหัส = ที่**แอป**อ่าน (`masterSheet.js` → `inventory.receive_status` = `<C สถานะตรวจรับ>|<A>` → `RequisitionApp`/`App.jsx` เช็ค `includes('ตัดออก')`: หน้าเบิกติดหมายเหตุ "ยาตัดออกจากบัญชี" ไม่บล็อก · ภาพรวมสต็อก/การ์ด "รายการยาในคลัง" ไม่นับ · **แต่ยังเตือนหมดอายุ** ทั้งโมดอลแจ้งเตือน/แผนผัง/บอท expiry-alert พร้อมป้าย "ตัดออกจากบัญชี" — ยาออกบัญชีไม่มีคนเบิก เสี่ยงหมดอายุบนชั้นที่สุด (21/10/2569 เคส Cefdinir 60 ขวดหายจากการเตือน · รายการคืนบริษัท `fetchSwapReturnDue`/returnDue ของบอทยังกรองตัดออกอยู่)) (2) **ชีทวิเคราะห์ AI** `✂️ ตัดออก` = คุมการคำนวณสั่งซื้อ/รายงานแจ้งซื้อ/`drug_reorder_config` · ตั้งแค่ AI แอปไม่รู้ว่าออกบัญชี (scrutinize 14/10/2569 — มติ PTC 9/10/69 10 รหัส ดู memory `ptc-formulary-2570`) · แล้ว `import:master` + `import:reorder`
