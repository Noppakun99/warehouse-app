-- มุมรูปยา (อัลบั้ม 3 มุม) — user สั่ง 29/12/2569 · apply prod 29/12/2569 ผ่าน MCP (drug_image_angle)
ALTER TABLE public.drug_image ADD COLUMN IF NOT EXISTS angle text;
ALTER TABLE public.drug_image ADD CONSTRAINT drug_image_angle_check CHECK (angle IS NULL OR angle IN ('front','strip','side'));
