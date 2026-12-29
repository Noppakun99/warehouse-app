// node src/lib/locationDrugs.test.js
import assert from 'node:assert/strict'
import { groupLocationDrugs } from './locationDrugs.js'
import { pickDrugImage } from './drugAlbum.js'
let n = 0
const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++ }
const today = new Date(2026, 11, 29)
const it = (code, lot, qty, exp, receiveStatus = 'ตรวจรับแล้ว|คงไว้', unit = '100เม็ด') => ({ code, name: `ยา ${code}`, lot, qty, exp, receiveStatus, unit })

const items = [
  it('1', 'OLD', '3', '01/12/2026'),
  it('1', 'A', '1,200', '27/08/2029'),
  it('2', 'X', 5, '01/01/2030', 'รอตรวจรับ|คงไว้'),
  it('1', 'B', 10, '18/11/2029'),
  it('1', 'C', 7, '18/12/2029', 'รอตรวจรับ|คงไว้'),
  it('1', 'D', 2, '18/12/2029', 'ตรวจรับแล้ว|ตัดออก', '500เม็ด'),
]
const g = groupLocationDrugs(items, today)
eq(g.map(x => x.code), ['1', '2'], '1 ชุดต่อรหัส เรียงตามที่เจอ')
eq(g.reduce((s, x) => s + x.lots.length, 0), items.length, 'lot ไม่หาย')
const sum = (k) => g.flatMap(x => x.sums).reduce((s, x) => s + x[k], 0)
eq(sum('ok') + sum('wait') + sum('expired'), 1227, 'ยอดรวมทุก lot เท่าเดิม')
eq(g[0].sums, [{ unit: '100เม็ด', ok: 1210, wait: 7, expired: 3 }, { unit: '500เม็ด', ok: 2, wait: 0, expired: 0 }], 'คนละหน่วยไม่บวกกัน · จ่ายได้ไม่รวมรอตรวจรับ/หมดอายุ')
eq(g[0].lots.filter(l => l.first).map(l => l.item.lot), ['A'], 'หมดอายุก่อน = lot จ่ายได้ตัวแรก ไม่ใช่ lot ที่หมดอายุแล้ว')
eq(g[0].delisted, true, 'ตัดออก')
eq(g[1].sums[0], { unit: '100เม็ด', ok: 0, wait: 5, expired: 0 }, 'มีแต่รอตรวจรับ = จ่ายได้ 0')
eq(g[1].lots[0].first, false, 'lot เดียวไม่ต้องติดป้าย')
eq(groupLocationDrugs([it('1', 'T', 1, '29/12/2026')], today)[0].sums[0].ok, 1, 'หมดอายุวันนี้ยังไม่นับหมดอายุ')
eq(groupLocationDrugs([{ code: '-', name: 'ก', qty: 1 }, { code: '', name: 'ข', qty: 1 }], today).length, 2, 'ไม่มีรหัส แยกตามชื่อ')
eq(groupLocationDrugs(), [], 'ว่าง')

const imgs = [{ id: 1, company: 'พรอส ฟาร์มา' }, { id: 2, company: 'ก (หัวบิล DKSH)', angle: 'side' }, { id: 3, company: 'ก (หัวบิล DKSH)', angle: 'front' }]
eq(pickDrugImage(imgs, ['บริษัท ดีเคเอสเอช (ประเทศไทย) จำกัด']).id, 3, 'รูปบริษัทของ lot ที่มีของ + หน้ากล่องก่อน')
eq(pickDrugImage(imgs, ['อื่น']).id, 1, 'ไม่ตรงบริษัท = รูปแรก')
eq(pickDrugImage([], ['ก']), null, 'ไม่มีรูป')
console.log(`locationDrugs: ผ่าน ${n} ข้อ`)
