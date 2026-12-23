// ค้นยาหน้าเบิก (ผู้เบิก) — ชื่อที่หน่วยงานเขียน/พิมพ์ ≠ ชื่อใน Master
// ตรวจรูปใบเบิกจริง 10 ใบ 13/11/2569: ช่องว่างต่างกัน ("Amlodipine 10 mg" vs "Amlodipine besilate 10mg"),
// คำคั่นกลาง ("lidocaine 2%" vs "LidocaineHCL 2%"), ชื่อเรียกอื่น (พารา/ORS/SK/ครีมไพล), สะกดต่าง (carvediol)
// pure module — ไม่ import supabase (golden test: npm run test:drugsearch)

// ตัวพิมพ์เล็ก + ตัดช่องว่าง . , - ( ) / + — "N.S.S" = "nss", "D-5-S/3" = "d5s3"
// ซิป = ซิบ: Master สะกด "ถุงซิบ" คนพิมพ์ "ถุงซิป" ไม่เจอเลย (ใบประเมินห้องยา G บย.70/0148 · 21/12/2569) — แก้ที่นี่ไม่ใช่ DRUG_SYNONYMS เพราะพิมพ์ติดกันได้ ("ถุงซิปใส")
export const normDrugText = (s) => String(s ?? '').toLowerCase().normalize('NFC').replace(/[\s.,\-()/+]+/g, '').replace(/ซิป/g, 'ซิบ')

// คำเรียกอื่น → คำที่อยู่ในชื่อ Master (key/value ผ่าน normDrugText แล้ว) · ระดับคำ ไม่ใช่รหัส: 1 คำได้หลายรหัส
// เจอคำที่ผู้เบิกค้นไม่ติดให้เติมที่นี่ + เติมเคสใน drugSearchText.test.js
export const DRUG_SYNONYMS = {
  para: ['acetaminophen'], paracetamol: ['acetaminophen'], พารา: ['acetaminophen'], พาราเซตามอล: ['acetaminophen'],
  syr: ['ml'], syrup: ['ml'],
  ors: ['oralrehydration'], เกลือแร่: ['oralrehydration'], ผงเกลือแร่: ['oralrehydration'],
  sk: ['streptokinase'],
  nss: ['sodiumchloride'], normalsaline: ['sodiumchloride'], '09%': ['sodiumchloride'], น้ำเกลือ: ['sodiumchloride'],
  ครีมไพล: ['ไพลครีม'], ครีมพญายอ: ['พญายอครีม'],
  analgesicbalm: ['methylsalicylatebalm'], ยาหม่อง: ['balm'],
  carvediol: ['carvedilol'], mealeate: ['maleate'], besylate: ['besilate'],
  gualacalate: ['guaiacolate'], guaifenesin: ['guaiacolate'],
  clexane: ['enoxaparin'], vitk: ['phytonadione'], vitamink: ['phytonadione'], tnk: ['tenecteplase'], gemotran: ['tranexamic'],
  // ชื่อย่อ/ชื่อการค้าที่ HOSxP ใช้ (ชื่อเวชภัณฑ์ · คีย์วิธีใช้ · TradeName ในบัญชีเวชภัณฑ์ HOSxP 21/12/2569) — user สั่ง 23/12/2569
  //   "cef3 แล้วหาเจอ" · value ต้องมีในชื่อ Master (test ตรวจกับชื่อจริง) · Master สะกดผิดบางตัว ใส่คู่ไว้ (Metoclopamide · Salmetrol)
  cef3: ['ceftriaxone'], ceftriazone: ['ceftriaxone'], fortum: ['ceftazidime'], augmentin: ['clavulan'],
  bactrim: ['sulfamethoxazole'], cotrimoxazole: ['sulfamethoxazole'], cytotec: ['misoprostol'],
  asa: ['aspirin'], lasix: ['furosemide'], kcl: ['potassiumchloride'], mgso4: ['magnesiumsulfate'], nacl: ['sodiumchloride'],
  sodamint: ['sodiumbicarbonate'], nicar: ['nicardipine'], levophed: ['norepinephrine'], adenocor: ['adenosine'],
  buscopan: ['hyoscine'], plasil: ['metoclopramide', 'metoclopamide'], betadine: ['povidone'], dermovate: ['clobetasol'],
  haldol: ['haloperidol'], hadol: ['haloperidol'], cpz: ['chlorpromazine'], atarax: ['hydroxyzine'], depakin: ['valproate'], depakine: ['valproate'],
  dilantin: ['phenytoin'], ritalin: ['methylphenidate'], benzhexol: ['trihexyphenidyl'], artane: ['trihexyphenidyl'],
  tramal: ['tramadol'], ventolin: ['salbutamol'], seretide: ['salmeterol', 'salmetrol'], methergin: ['methylergometrine'],
  dmpa: ['medroxyprogesterone'], primolut: ['norethisterone'], mmi: ['methimazole'], ferdex: ['ferrousfumarate'],
  tig: ['tetanusgamma'], taf: ['tenofoviralafenamide'], vitc: ['vitaminc'], vitd: ['vitamind'], unima: ['sodiumsulfateenema'],
  kamin: ['ขมิ้นชัน'],
}

// คะแนน (น้อย = ขึ้นก่อน) หรือ -1 ถ้าไม่ตรง
//   0 รหัสตรงตัว / ทั้งคำค้นเป็นคำเรียกอื่น ("analgesic balm") · 1 ตรงผ่านคำเรียกอื่น (sk → Streptokinase ก่อน Sketolene)
//   2 ชื่อขึ้นต้นด้วยคำแรก · 3 ชื่อมีครบทุกคำ (ไม่ต้องเรียง)
export function matchDrugQuery(name, code, q) {
  const nq = normDrugText(q)
  if (!nq) return -1
  const hay = normDrugText(name)
  const c = normDrugText(code)
  if (c && c === nq) return 0
  if (DRUG_SYNONYMS[nq]?.some(s => hay.includes(s))) return 0
  const toks = String(q).split(/\s+/).map(normDrugText).filter(Boolean)
  let viaSyn = false
  for (const t of toks) {
    if (DRUG_SYNONYMS[t]?.some(s => hay.includes(s))) { viaSyn = true; continue }
    if (hay.includes(t) || (c && c.includes(t))) continue
    return -1
  }
  if (viaSyn) return 1
  return hay.startsWith(toks[0]) ? 2 : 3
}

// เทียบชื่อยาสำหรับเรียง: ตัวเลขเทียบเป็นจำนวน (6X8 ก่อน 10X15 · 5mg ก่อน 10mg) · ไม่สนช่องว่าง ("ถุงซิบ ใส" = "ถุงซิบใส")
// ห้ามใช้ localeCompare { numeric: true } — แยกทศนิยมเป็นเลข 2 ตัว 0.1% จะมาก่อน 0.02%
const nameParts = (s) => String(s ?? '').replace(/\s+/g, '').split(/(\d+(?:\.\d+)?)/)
export function compareDrugNames(a, b) {
  const x = nameParts(a), y = nameParts(b)
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = i % 2 ? Number(x[i]) - Number(y[i]) : x[i].localeCompare(y[i], 'th')
    if (d) return d
  }
  return x.length - y.length
}

// list = [{ name, code, ... }] → รายการที่ตรง เรียงตามคะแนนแล้วชื่อ
export function rankDrugs(list = [], q, limit = Infinity) {
  const out = []
  for (const d of list) {
    const score = matchDrugQuery(d.name, d.code, q)
    if (score >= 0) out.push({ d, score })
  }
  out.sort((a, b) => (a.score - b.score) || compareDrugNames(a.d.name, b.d.name))
  return out.slice(0, limit).map(x => x.d)
}
