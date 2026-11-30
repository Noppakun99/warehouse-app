-- ============================================================
-- แบบประเมินความพึงพอใจการเบิกยาผ่านแอป (หน้า "ประเมินความพึงพอใจ" · เมนูกลุ่ม ช่วยเหลือ)
-- คำถามชุดเดียวกับใบกระดาษ — ถ้อยคำอยู่ src/lib/satisfactionSurvey.js
-- 1 ใบเบิก (req_number) = 1 ใบประเมิน (user ตัดสิน 30/11/2569 — ประเมินทุกครั้งที่ห้องยาเบิกผ่านแอป)
-- source = 'app' (ผู้ใช้หน่วยงานนั้นตอบเองในแอป) | 'paper' (เจ้าหน้าที่คีย์จากใบกระดาษ · username ว่าง)
-- username/role เก็บไว้ตัดบัญชีทดสอบ/ผู้พัฒนา — หน้าสรุปไม่แสดงชื่อ
-- ห้ามเก็บข้อมูลผู้ป่วย (ADR-0016) · รันซ้ำได้ (IF NOT EXISTS)
-- ============================================================
CREATE TABLE IF NOT EXISTS satisfaction_survey (
  id          BIGSERIAL PRIMARY KEY,
  round       TEXT NOT NULL,                          -- รอบประเมิน เช่น 2569-1
  req_number  TEXT NOT NULL,                          -- เลขใบเบิก (requisitions.req_number) ที่ประเมิน
  source      TEXT NOT NULL CHECK (source IN ('app', 'paper')),
  username    TEXT,                                   -- บัญชีผู้ตอบ (app) · paper = NULL
  role        TEXT,                                   -- role ณ วันที่ตอบ (ใช้ตัดบัญชีผู้พัฒนา)
  department  TEXT NOT NULL,                          -- หน่วยงานของใบเบิก
  uses        TEXT[] NOT NULL DEFAULT '{}',           -- ใช้แอปทำอะไรบ้าง (key ใน satisfactionSurvey.js)
  use_other   TEXT,
  q1          SMALLINT CHECK (q1 BETWEEN 1 AND 5),
  q2          SMALLINT CHECK (q2 BETWEEN 1 AND 5),
  q3          SMALLINT CHECK (q3 BETWEEN 1 AND 5),
  q4          SMALLINT CHECK (q4 BETWEEN 1 AND 5),
  q5          SMALLINT CHECK (q5 BETWEEN 1 AND 5),
  comment     TEXT,
  eval_date   DATE NOT NULL DEFAULT CURRENT_DATE,
  entered_by  TEXT,                                   -- ผู้บันทึก (paper = เจ้าหน้าที่ที่คีย์)
  created_at  TIMESTAMPTZ DEFAULT NOW(),
  updated_at  TIMESTAMPTZ DEFAULT NOW(),
  -- 1 ใบเบิกประเมินได้ครั้งเดียว ไม่ว่าตอบในแอปหรือคีย์จากกระดาษ (unique ธรรมดา — ห้ามเปลี่ยนเป็น partial index)
  CONSTRAINT satisfaction_survey_req UNIQUE (req_number)
);

-- RLS — public read/write (internal app) ตาม pattern เดิม (ADR-0016) · สิทธิ์คีย์ใบกระดาษ/ดูสรุปคุมที่ UI (staff/admin)
ALTER TABLE satisfaction_survey ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow public all" ON satisfaction_survey;
CREATE POLICY "Allow public all" ON satisfaction_survey FOR ALL USING (true) WITH CHECK (true);
