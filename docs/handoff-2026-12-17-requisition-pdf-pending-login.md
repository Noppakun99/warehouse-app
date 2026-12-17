# Handoff — เบิกยา/หน้าหลัก commit แล้วรอ push · ใบเบิกแบ่งหน้า (ยังไม่ commit) · งานใหม่: จดจำการเข้าสู่ระบบ (17/12/2569 · ฉบับ 3)

## 1. โจทย์
- **งาน A** แก้บั๊กเบิกยา 4 จุด (ใบ ER `REQ-20261217-7958`) — ✅ commit `819e02f` แล้ว (session อื่นหรือ user commit 11:05 · รวม `src/AuditLogApp.jsx` 1 บรรทัด `h-full` กราฟผู้เข้าใช้รายวันด้วย — ไม่ใช่งานนี้ แจ้ง user แล้ว)
- **งาน B** "login แล้วข้อมูลแสดงช้า" — ✅ commit `9f2640d`
- **งาน C** ใบเบิกเวชภัณฑ์ยา (รูป `S__64036877.jpg` · `S__64036878.jpg` ใบ REQ-20261214-3875): กลางช่อง · ช่องหน่วยนับกว้างพอดี · จำนวนที่เบิกกลาง · หน้า 2 เว้นบรรทัด — ✅ commit `a0410a1`
- **งาน C2** (user ส่งภาพหน้า 1 ใบ 20 รายการ "ช่องว่างนี้มากเกินไป เพิ่มรายการยาเข้าไปได้อีก") — โค้ดเสร็จ ตรวจผ่าน **ยังไม่ commit**
- **งาน D (ใหม่ ยังไม่เริ่มเขียนโค้ด)** user: "หน้า login ตอนนี้จำชื่อผู้ใช้ ไม่จำรหัสผ่าน ต้องการให้จำได้ด้วย — ผู้ใช้แจ้งว่าพิมพ์รหัสผ่านบ่อยไป"

## 2. สถานะ
- main **นำหน้า origin 4 commit ยังไม่ push**: `64a9d28` (ค้น PO) · `819e02f` (A) · `9f2640d` (B) · `a0410a1` (C) — push ทีเดียว = deploy Netlify 1 ครั้ง · **ห้าม push จนกว่า user สั่ง**
- งาน B ผล: ผู้เบิก 44 คำขอ ~6 MB → 27 คำขอ 3.7 MB · การ์ดใบเบิกหน่วยงานขึ้น ~5 วิ → ~1.6 วิ · admin 67 คำขอ ~10 MB ไม่เปลี่ยน (ตั้งใจ) · ภาพรวมคลังผู้เบิกกดเปิดแล้วข้อมูล/กราฟขึ้นครบ
- งาน A ข้อค้าง: เปิดหน้าจัดยาใบ 7958 (ฉีด Cetirizine 1660028 + บังคับ approved ในเบราว์เซอร์) ✓ ป้ายรอตรวจรับ Speeda 150 / Cetirizine 200 · Cetirizine "มี 100" เสนอ lot OM608 · ข้อความ "ไม่ถึง Lead Time แต่มีของกำลังมา จ่ายตามขอได้ — หลังจ่ายพอใช้ 14 วัน" ถูก (ไม่ใช่เตือนผิด)
- **งาน C2 (uncommitted)**: [src/lib/paginatedPrint.js](../src/lib/paginatedPrint.js) ~บรรทัด 118 ยกแถวไปหน้าลายเซ็น 3 → **1 แถว** + comment หัวไฟล์ "3 แถว"→"1 แถว" · ตัวตรวจ: ไม่มี ✗ · PDF 11 ขนาด ✓ · simulate 15/40 ✓ · ใบ 20 = [19/1] (เดิม [17/3]) · 12 = [11/1] · 40 = [22/17/1] · ⚠ เดิม 2 ขนาดยังอยู่: 30 รายการ [22/7/1] หน้า 2 ใช้ 48% · 55 รายการ [22/23/9/1] หน้า 3 ใช้ 45% · eslint ไฟล์นี้ไม่มีปัญหา · ⚠ มีผลกับใบที่ 2 ที่ใช้ `buildPaginatedHtml` ด้วย ([src/RequisitionApp.jsx](../src/RequisitionApp.jsx) ~2233 — ยังไม่ได้ดูว่าใบอะไร น่าจะใบขอเบิก) → ต้องบอก user + ขอ commit
- **งาน D (อัปเดต 17/12 บ่าย — เขียนเสร็จ ยังไม่ commit)**: `src/AppRoot.jsx` (ช่องติ๊ก ค่าเริ่มต้นไม่ติ๊ก · `readStoredAuth`/`writeStoredAuth`/`clearStoredAuth` · ตรวจบัญชีซ้ำตอนเปิดแอป + ข้อความ `notice` บนหน้า login) · `src/lib/db.js` (`accountBlockedReason`/`toAuthUser`/`logLoginEvent` ใช้ร่วม `loginUser` + ใหม่ `refreshAppUser` เทียบ `updated_at` กับ `auth.account_stamp`) · `src/AuditLogApp.jsx` ต่อท้าย "(จดจำการเข้าสู่ระบบ)" · docs/auth.md + src/CLAUDE.md · eslint ไม่มี error (AppRoot 2 warning เดิม) · build ผ่าน · Playwright 6 กรณีผ่าน (สคริปต์ `scratchpad\remember-login.mjs` ของ session เดิม) · จด `_บันทึกเพิ่ม.csv` แล้ว (C2 + D + VPN)

## 3. ไฟล์
| ไฟล์ | ใช้ทำอะไร |
|---|---|
| [src/AppRoot.jsx](../src/AppRoot.jsx) | งาน D: `AUTH_KEY='wh_auth'` บรรทัด 64 · อ่าน auth จาก `sessionStorage` บรรทัด 77 · `handleLogin` 208 (setItem session) · logout 210 (removeItem) · `LoginPage` 453 · จำชื่อผู้ใช้ `REMEMBER_USER_KEY` 443–450 · `rememberUser` 459 · `handleLogin` ในฟอร์ม 487–496 (`onLogin(result.user)`) · checkbox จำชื่อ 581 · ช่อง username `autoComplete="username"` · รหัส `current-password` (เบราว์เซอร์จำรหัสได้อยู่แล้ว) |
| [src/lib/db.js](../src/lib/db.js) `loginUser` ~2663–2701 | ตรวจ `is_active`/ระงับชั่วคราว/hash แล้วคืน `{ user }` — งาน D ต้องใช้ตรวจซ้ำตอนเปิดแอปจาก login ที่ค้างไว้ |
| [src/lib/paginatedPrint.js](../src/lib/paginatedPrint.js) | `fitTextColMm` (งาน C) · ยกแถว 1 แถว (งาน C2 uncommitted) |
| [scripts/check-paginated-print.mjs](../scripts/check-paginated-print.mjs) | ตัวตรวจแบ่งหน้า — แปลง fixture `r b`→`c b` + คำนวณช่องหน่วยนับด้วย `fitTextColMm` (งาน C) · รัน: `node scripts/check-paginated-print.mjs` · `--pdf 1,6,7,12,20,25,30,40,46,50,55 --out <scratchpad>\pagchk` · `--sizes 6,30,55 --pdf 55,6,30 --simulate 15` (และ 40) |
| `scripts/perf-home-load.mjs` (untracked · ไม่ commit) | วัดหน้าหลักหลัง login: `npm run build` → `npx vite preview --port 4173 --strictPort` → `NOSEARCH=1 node scripts/perf-home-load.mjs http://localhost:4173 test 111111` (admin `Kao_9 96409999`) |
| `C:\Users\PRH0000484\OneDrive\เอกสารคลังยา_รอลง\รูปแก้ไขแอพ\` | 6 ไฟล์ (4 งาน A + 2 งาน C) — ย้ายออก (ห้ามลบ) หลังขึ้นเว็บแล้ว user ลองผ่าน |
| `C:\Users\PRH0000484\Desktop\ยอดคงคลัง\บันทึกการทำงาน\_บันทึกเพิ่ม.csv` | จดแล้ว 2 แถว 17/12 (`แก้ไขแอป:` งาน B · งาน C) · งาน C2/D ยังไม่ได้จด |

## 4. ข้อเท็จจริง/การตัดสินใจ (ไม่ต้องถามซ้ำ)
- งาน B (user เลือก 17/12): เฉพาะผู้เบิก — `loadOverview = isStaff || overviewTouched` คุม alerts/charts/purchase · `fetchSwapReturnDue` ผู้เบิกรอ `deptReady` (`DeptRequisitionStatusCard onLoaded`) · ไม่ลดขนาด `fetchSwapReturnDue` (แตะ Rule #11 เสี่ยง)
- งาน C (user 17/12): "ตรงกลาง" = กลางแนวตั้งของช่อง ลำดับ/รหัส/รายการ/หน่วยนับ/จำนวน (หมายเหตุคงชิดบน) · จำนวนกลางแนวนอน · ช่องหน่วยนับ `fitTextColMm` 22–42mm ตามหน่วยยาวสุดของใบ · **หน้า 2 เว้น 1 บรรทัดทั้ง 2 จุด** (ใต้หัว `.cont` + ใต้เส้นปิดตาราง `.sum` 26px) · ⚠ 30/55 รายการเพิ่มหน้าเพราะช่องรายการแคบลง (หน้าแรก 23→22 แถว) — แจ้ง user แล้ว
- งาน C2: ไม่พบในเอกสารว่า user เคยกำหนด "ยก 3 แถว" → เปลี่ยนเป็น 1 แถว (หน้าลายเซ็นต้องมีรายการ ≥1 ห้ามลายเซ็นลอย)
- **งาน D (user เลือก 17/12): "ติ๊กค้างระบบบนเครื่องนี้"** — เพิ่มช่องติ๊ก "จดจำการเข้าสู่ระบบบนเครื่องนี้ (เครื่องส่วนตัว)" **ค่าเริ่มต้นไม่ติ๊ก** · ติ๊ก = เก็บ auth ใน `localStorage` เปิดแอปครั้งต่อไปเข้าได้เลยจนกด "ออกจากระบบ" · ไม่ติ๊ก = sessionStorage แบบเดิม (ข้อตกลง 11/10/2569 มือถือ ward ใช้ร่วม ยังคงเป็นค่าเริ่มต้น) · **ไม่เก็บรหัสผ่านในแอป** (user ไม่เลือกแบบนั้น)

## 5. ยังไม่ได้ยืนยัน / ความเสี่ยง
- ทั้งหมดยังไม่ขึ้นเว็บ · ยังไม่ลอง iPhone จริง (login ไม่ซูม · PDF 7958 ครบแถว) · ใบเบิกยังไม่ได้พิมพ์จริง
- งาน D ความเสี่ยง: auth ที่ค้างใน localStorage เก็บ role/permissions/department ตอน login → ถ้า admin เปลี่ยนสิทธิ์/ระงับบัญชี เครื่องที่ค้างไว้ยังใช้ของเก่า → **ตอนเปิดแอปจาก localStorage ต้องดึง `app_users` ใหม่ตรวจ `is_active`/ระงับ แล้วอัปเดต role/permissions** (ไม่ผ่าน = ล้างแล้วกลับหน้า login) · ต้องมี audit? (login เดิม log หรือไม่ — ยังไม่ได้เช็ค) · ปุ่มออกจากระบบต้องล้างทั้ง session+local · จุดอื่นที่เขียน `wh_auth` (grep ให้ครบ เช่นแก้โปรไฟล์) ต้องเขียนลงที่เดียวกับที่เก็บอยู่
- ตัวเลขเวลาวัดบน hotspot แกว่ง — ดูจำนวน/ขนาดคำขอเป็นหลัก

## 6. ขั้นต่อไป (เรียงลำดับ)
1. แจ้ง user งาน C2 เสร็จ (ใบ 20 รายการหน้า 1 ได้ 19 แถว · มีผลกับใบที่ 2 ที่ใช้ตัวแบ่งหน้าเดียวกัน) แล้ว**ขอ commit** — ร่าง: `ปรับ: ใบพิมพ์แบ่งหน้า ยกรายการไปหน้าลายเซ็นแค่ 1 แถว — หน้าก่อนหน้าไม่เหลือที่ว่างมาก`
2. งาน D: Read `src/CLAUDE.md` ก่อน (hook บังคับ) · `/scrutinize` แผนก่อนเขียน (memory) · แก้ `AppRoot.jsx`: อ่าน `sessionStorage || localStorage` · `handleLogin(user, persist)` · logout ล้างทั้งสอง · ช่องติ๊กใน LoginPage (ใต้ช่องจำชื่อ ภาษาไทย) · ตรวจบัญชีซ้ำตอนเปิดแอปจาก localStorage (เพิ่มฟังก์ชันใน `db.js` เช่น `refreshAppUser(id)` คืนข้อมูลเดียวกับ `loginUser` แต่ไม่ตรวจรหัส) · อัปเดต [docs/auth.md](auth.md) + `src/CLAUDE.md` ข้อ PWA ("login ยังเก็บ sessionStorage") · lint · build · ลองบน preview (ติ๊ก/ไม่ติ๊ก/ปิดแท็บเปิดใหม่/ออกจากระบบ) · `/scrutinize` diff · ขอ commit
3. ขอ user อนุมัติ push ทุก commit ทีเดียว (Netlify ~20/เดือน)
4. ขึ้นเว็บแล้วให้ user ลอง: iPhone login ไม่ซูม · PDF ใบ 7958 ครบแถว · พิมพ์ใบเบิกดูกลางช่อง/ช่องหน่วยนับ/เว้นบรรทัด/หน้า 1 ไม่ว่างมาก · ติ๊กจดจำการเข้าสู่ระบบ
5. ผ่านแล้วย้าย 6 ไฟล์ใน `รูปแก้ไขแอพ\` ออก (ห้ามลบ) · อัปเดต `_บันทึกผิดพลาด.csv` เรื่อง PDF แถวท้ายหายว่าแก้แล้ว · จด `_บันทึกเพิ่ม.csv` งาน C2/D
6. `/procurement-line-read` + `/work-closeout` + `python scripts/check-complete.py` (ยังไม่ได้ทำใน session นี้)

## 7. ข้อควรระวังเชิงเทคนิค
- `.env` ไม่มี — ค่า Supabase อยู่ `.env.local`
- Playwright นอก repo: import `file:///C:/Users/PRH0000484/warehouse-app/node_modules/@playwright/test/index.mjs` · admin มีป๊อปอัป "รับทราบ" ต้องกดก่อน · บล็อกการเขียน: route POST/PATCH/DELETE ตอบ `[]` ยกเว้น `/rpc/`
- วัดความเร็วใช้ build (`vite preview`) ไม่ใช่ dev (StrictMode ยิงซ้ำ) · ปิด preview: หา PID ด้วย `netstat -ano | grep ":4173 "` แล้ว `taskkill //PID <pid> //F`
- ใบเบิกเวชภัณฑ์ยา: แก้ css ใน `buildCoverHtml` ต้องไม่มี `${` (ตัวตรวจอ่าน css ตรงจากซอร์ส) · fixture `scripts/fixtures/cover-req-0098.json` ยังเป็นแบบ `r b`/22mm ตัวตรวจแปลงให้เอง
- eslint `src/RequisitionApp.jsx` baseline 8 ปัญหา (7 error 1 warning) · `src/AppRoot.jsx` 2 warning (187/206) ของเดิม
- python พิมพ์ไทย `PYTHONIOENCODING=utf-8` · ทะเบียน CSV เพิ่มแถวแบบ append
- มี session อื่นทำงานเครื่องเดียวกัน (commit `819e02f` โผล่ระหว่างทาง) → `git status`/`git log` ก่อน commit ทุกครั้ง · ไม่ add `__pycache__`
- `git stash@{0}` ของเก่า ไม่เกี่ยว ห้าม pop

## 8. คำถาม / เรื่องที่ต้องคุยต่อ · ทำต่อ
### ถาม user (รอคำตอบ)
- [ ] commit งาน D (จดจำการเข้าสู่ระบบ) — เสร็จแล้ว รอ user สั่ง (พร้อม C2)
- [ ] VPN PrachaHOS: เซิร์ฟเวอร์ 183.89.249.42:30443 ไม่ตอบตั้งแต่ ~11:29 17/12 → user แจ้ง IT · ได้ IP ใหม่แก้ค่า Server ใน FortiClient (memory hosxp-needs-vpn)
- [ ] commit งาน C2 (ยกแถว 1 แถว) ไหม — ยังไม่ได้ถาม (ทำขั้น 6.1)
- [ ] push ทุก commit ขึ้น main ไหม — ถาม 17/12 แล้ว user สั่งแค่ commit ยังไม่สั่ง push
- [ ] commit `819e02f` พา `src/AuditLogApp.jsx` (กราฟผู้เข้าใช้รายวัน `h-full`) ไปด้วย ตั้งใจไหม — แจ้ง 17/12 ยังไม่ได้คำตอบ
- [ ] ไฟล์ `บิลยา\.cj0t…` (ไม่มีนามสกุล) ในโฟลเดอร์พัก — น่าจะไฟล์ชั่วคราว OneDrive ยังไม่ได้ถามว่าลบ/ย้ายไหม
### งานที่ user สั่งแต่ยังไม่ได้ทำ / ทำค้าง
- [ ] งาน D จดจำการเข้าสู่ระบบบนเครื่องนี้ — สั่ง 17/12 · ตัดสินแบบแล้ว (หัวข้อ 4) · ขั้น 6.2
- [ ] push `64a9d28` แล้วลองเว็บจริง: โมดอลรอตรวจรับพิมพ์ `33.05/2570` ต้องเหลือ Sertraline 2 lot ไม่ติด Metformin PO 233.05 — สั่ง 15/12 · ยังไม่ push
- [ ] ลองเว็บจริงหลัง push (ขั้น 6.4) + ย้ายรูป `รูปแก้ไขแอพ\` (ขั้น 6.5)
- [ ] เรื่องค้างจาก handoff อัตโนมัติ 10:08 (งานชำนาญงาน + คลัง + ไลน์พี่หนุ่ม) หัวข้อ 8 ของ `C:\Users\PRH0000484\Desktop\ยอดคงคลัง\ชำนาญงาน\handoff-2569-12-15-ชำนาญงาน-ภาคผนวก.md` — ยังไม่ได้แตะ
### ปิดแล้ว
- [x] งาน A commit — ปิด 17/12: `819e02f` · หน้าจัดยาเจ้าหน้าที่ตรวจแล้วถูก
- [x] งาน B แก้วิธีไหน — ปิด 17/12: ผู้เบิกโหลดเท่าที่ใช้ · commit `9f2640d`
- [x] งาน C ใบเบิกกลางช่อง/ช่องหน่วย/เว้นบรรทัดหน้า 2 — ปิด 17/12: commit `a0410a1`
- [x] งาน D แบบไหน — ปิด 17/12: ติ๊กค้างระบบบนเครื่องนี้ ค่าเริ่มต้นไม่ติ๊ก
