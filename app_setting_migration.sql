-- app_setting: ค่าตั้งของแอปแบบ key → jsonb ใช้ร่วมกันทุกเครื่อง
-- key ที่ใช้: ledger_report_sign_info = ผู้ลงนาม + รหัสศูนย์ต้นทุนท้ายแบบรายงานส่งบัญชี (ห้ามใส่ค่าจริงในไฟล์นี้ repo เป็น public)
-- anon key อ่านได้ตาม ADR-0016 — ห้ามเก็บรหัสผ่าน/token/ข้อมูลผู้ป่วย
CREATE TABLE IF NOT EXISTS app_setting (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_by text,
  updated_at timestamptz DEFAULT now()
);
ALTER TABLE app_setting ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Allow public all" ON app_setting FOR ALL USING (true) WITH CHECK (true);
