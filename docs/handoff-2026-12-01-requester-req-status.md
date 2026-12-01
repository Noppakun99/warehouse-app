# Handoff — การ์ดสถานะใบเบิกผู้เบิก + ปุ่มได้รับยาแล้ว · ย้าย CLAUDE.md → skill (01/12/2569 บ่าย)

ต่อจาก [handoff-2026-12-01-verify-bill-nov69.md](handoff-2026-12-01-verify-bill-nov69.md) (งานค้างในนั้น §5–§6 ยังค้างอยู่ทั้งหมด ยกเว้นข้อ commit)

## 1. โจทย์ (user สั่ง 01/12/2569)
1. ร่างไลน์แจ้งพี่โก้ 7 บิลตรวจรับแล้วไม่อยู่ทะเบียนส่งบัญชี พ.ย.69 (บริษัท · เลขบิล · มูลค่า) — ✅ ให้ในแชทแล้ว (user ส่งเอง · ยังไม่รู้ว่าส่งหรือยัง)
2. เช็ค nateherk + hook CLAUDE.md เกิน → ย้ายไป skill — ✅
3. ถาม: ยืมยานอกบัญชี รพ.ปทุมธานี คลังต้องตัดเบิกให้ห้องยา G ไหม — ✅ ตอบแล้ว: **ไม่ต้อง** (ลงแค่ทะเบียน `รพ.ยืมยา` Y=ส่งต่อผู้ดูแล Z=IPD ราคา 0 + import:loan · ยกเว้นยาในบัญชีที่มีรหัส Master เช่น KCl 1670062 = ลงรับ ยืมยา + ตัดเบิกห้องยา G) · ADR-0025 ยังสถานะ "เสนอ"
4. **ฟีเจอร์: ผู้เบิกเห็นว่าใบเบิกถึงขั้นไหน + ปุ่ม "ได้รับยาแล้ว" หาง่าย** — user เลือก **ก+ข** และ **ทุกคนในหน่วยงานกดรับได้** — 🟡 เขียนโค้ดเสร็จ ยังไม่ทดสอบ browser ยังไม่ commit
5. "commit ทำงานที่หัวหน้าแจ้งต่อ" — ✅ commit c0cbf42 (docs/skill/สคริปต์) · ตีความ "งานที่หัวหน้าแจ้ง" = ฟีเจอร์ข้อ 4 แล้วทำต่อ (**ยังไม่ได้ยืนยันกับ user** — ถ้าหมายถึงเรื่องอื่น เช่น คอลัมน์เรท 3 เดือนในรายงานแจ้งซื้อ ซึ่งยังรอหัวหน้าเลือก ให้ถาม)

## 2. สถานะ
- ✅ commit **c0cbf42** `[skip ci]`: skill `verify-bill` + `document-inbox` · `scripts/verify-bill.py` · `scripts/mark-bills-sent.ps1` · CLAUDE.md (190 บรรทัด 20,079 ตัวอักษร) · work-closeout · handoff 3 ไฟล์ — **ยังไม่ push** (main ahead 4: c612e36 · 8e67154 · 4960fd7 · c0cbf42)
- 🟡 ฟีเจอร์ข้อ 4 (uncommitted):
  - [src/lib/requesterReqStatus.js](../src/lib/requesterReqStatus.js) pure: `REQUESTER_STEPS` (ส่งใบ·คลังรับใบ·จัดยา·ตรวจนับ·จ่ายแล้ว) · `requesterStepIndex` · `requesterHeadline` · `needsReceiveConfirm` · `sortOpenRequisitions` + test 18 assertions `npm run test:reqstatus` (เพิ่มใน package.json + docs/testing.md)
  - [src/lib/db.js](../src/lib/db.js): `fetchDeptOpenRequisitions(department)` (ทุกใบของหน่วยงาน ไม่ใช่ received/rejected) · `subscribeRequisitionChanges(name, cb)` คืน unsubscribe · `confirmReceivedRequisition` เพิ่ม `.eq('status','dispensed')` + `maybeSingle` → ไม่เจอแถว throw `ALREADY_RECEIVED_MSG` (กัน 2 คนกดพร้อมกัน)
  - [src/DashboardPanels.jsx](../src/DashboardPanels.jsx): `DeptRequisitionStatusCard({auth,onOpenHistory})` — ไม่มีใบค้าง = ไม่แสดง · แถบ 5 ขั้น · ใบ dispensed มีปุ่ม "ได้รับยาแล้ว" → ConfirmModal (ผู้ยืนยัน = auth.name หรือ username) · realtime
  - [src/AppRoot.jsx](../src/AppRoot.jsx) ~L960: วางการ์ดเหนือ CartReminderCard ฝั่ง requester · ลิงก์ไป `requisition-history`
  - [src/RequisitionApp.jsx](../src/RequisitionApp.jsx) `RequisitionHistory`: ปุ่ม "ได้รับยาแล้ว" บนหัวใบ (ข้างป้ายสถานะ ไม่ต้องกาง) · ใบ dispensed ขึ้นบนสุด · ปุ่มท้ายใบยังอยู่ แต่ทั้งคู่เปิด ConfirmModal เดียว (ลบ inline 2 ปุ่มเดิม) · state `confirmingReceived` เก็บ req ทั้งตัว + `receiving`
  - ตรวจแล้ว: `npx eslint` 6 ไฟล์ = 10 ปัญหาเท่า baseline (ไม่มีใหม่) · `npm run build` ผ่าน · test 18/18 ผ่าน
  - ❌ ยังไม่รีวิวจอตาม ui-style-guide §ก่อนส่งงาน (1280 + 375px) · ❌ ยังไม่ /scrutinize diff หลังแก้ (memory `scrutinize-before-after-app-edit`) · ❌ ยังไม่ commit/push
- ✅ `_บันทึกเพิ่ม.csv` 3 แถว (7 บิล · ย้าย CLAUDE.md · `แก้ไขแอป:` ฟีเจอร์) + `daily-log.py` แล้ว

## 3. ไฟล์
| ไฟล์ | ใช้ทำอะไร |
|---|---|
| ไฟล์ข้อ 4 ตาม §2 | ฟีเจอร์ — `git diff` ดูทั้งหมด |
| [.claude/skills/document-inbox/SKILL.md](../.claude/skills/document-inbox/SKILL.md) | ตาราง 7 โฟลเดอร์พักที่ย้ายจาก CLAUDE.md |
| `Desktop\บิลยา_ตรวจรับ\ใบยืม-คืนยา_ต.ค.69\_ขั้นตอนการยืมยา_รพ.ปทุมธานี_เริ่ม31.8.69.jpg` | แผ่นขั้นตอนยืมยานอกบัญชี (ข้อ 7 ส่งห้องยา/ward ตรง) |

## 4. ข้อเท็จจริง/การตัดสินใจ
- user เลือก: การ์ดหน้าหลัก (ก) + ปุ่มบนหัวใบในประวัติ (ข) · ไม่ทำ toast (ค) · **ทุกคนในหน่วยงานกดรับได้**
- หน้าประวัติยังกรอง `requester_name` = ใบของตัวเองเหมือนเดิม (ไม่เปิดให้เห็น/แก้/ลบใบคนอื่น) — คนอื่นในหน่วยงานกดรับผ่าน**การ์ดหน้าหลัก** · ตัดสินใจเองเพื่อไม่ขยายสิทธิ์แก้/ลบ → ต้องบอก user
- ไม่มี popup ผู้เบิก (ตกลง 10/10/2569) · ไม่มี audit action ใหม่ (`received_requisition` เดิม) → ไม่ต้อง sync label 3 ที่ · ไม่แตะ schema
- DB 01/12: requisitions ทั้งระบบ 10 ใบ · received 6 (กดรับเฉลี่ย 124 ชม.) · dispensed ค้าง 3 ใบห้องยา 1 (REQ-20261120-6883 31 รายการ · -9871 · -3837 จ่าย 24/11) · picking 1 (REQ-20261127-3622 37 รายการ)

## 5. ยังไม่ได้ยืนยัน / ความเสี่ยง
- ยังไม่เห็นจอจริง — แถบ 5 ขั้น `grid-cols-5` ที่ 375px ป้าย "คลังรับใบ" อาจขึ้น 2 บรรทัด · หัวใบประวัติมีปุ่มเพิ่ม 1 ปุ่ม (flex-wrap อยู่แล้ว)
- RequisitionHistory/AppRoot ยังเรียก `supabase` ตรงจาก component (ของเดิม ไม่ได้แก้)
- "งานที่หัวหน้าแจ้ง" อาจหมายถึงเรื่องอื่น — ถาม user
- โฟลเดอร์พัก `รูปตรวจรับยา\` มี 7 รูป S__63750157–163 ยังไม่ลง (บอก user แล้ว รอตอบ)

## 6. ขั้นต่อไป
1. `npm run dev` → login เป็น requester ห้องยา 1 (มีใบ dispensed จริง 3 ใบ — **ห้ามกดยืนยันรับจริง** ถ้า user ไม่อนุญาต · เขียน DB จริง) → ถ่ายจอ 1280 + 375px หน้าหลัก + ประวัติการเบิก → ตาราง review ตาม ui-style-guide §ก่อนส่งงาน (Chrome ผ่าน `scripts/open-chrome.ps1` ไม่ใช่ Chromium Playwright)
2. `/scrutinize` diff หลังแก้ → แก้ตามผล
3. อัปเดตเอกสาร: CONTEXT.md (การ์ดใบเบิกของหน่วยงาน — ใครกดรับได้) · docs/architecture/sub-apps.md ส่วน Requisition/Dashboard
4. ถาม user commit (โค้ด = ห้าม `[skip ci]` บนสุด) + push (โควตา Netlify — ยังไม่ deploy วันนี้)
5. แก้ `_บันทึกเพิ่ม.csv` แถว `แก้ไขแอป:` สถานะ commit/ขึ้นเว็บ หลัง commit
6. งานค้างเดิม: skill ตัดยอดยาเสพติด · ปิดยอด พ.ย. ≤ 3/12 · 2/12 ถาม GPO Lasix/Lidocaine · ลงรูปตรวจรับ 7 รูป (`/document-inbox`)

## 7. ข้อควรระวังเชิงเทคนิค
- hook require-src-claude-md: ต้อง Read `src/CLAUDE.md` ก่อน Edit ไฟล์ใน src/ ทุก session
- lint baseline: `git stash` แล้ว `npx eslint <ไฟล์>` เทียบจำนวน (ไฟล์ใหม่ untracked ไม่ถูก stash)
- Bash heredoc กิน backslash · `_บันทึกเพิ่ม.csv` เขียนแบบ append ตรวจ prefix (memory `csv-register-safe-write`)
