// node src/lib/drugAlbum.test.js
import assert from 'node:assert/strict'
import { groupAlbums, parseAngle, angleLabel } from './drugAlbum.js'
let n = 0
const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++ }

const imgs = [
  { id: 1, brand: 'A', company: 'พรอส', angle: 'side' },
  { id: 2, brand: 'B', company: 'อาร์เอ็กซ์', angle: null },
  { id: 3, brand: 'A', company: 'พรอส', angle: 'front' },
  { id: 4, brand: 'a ', company: 'พรอส', angle: 'strip' },
  { id: 5, brand: 'A', company: 'พรอส' },
]
const g = groupAlbums(imgs)
eq(g.map(a => a.brand), ['A', 'B'], 'ลำดับชุดตามรูปแรก')
eq(g[0].images.map(i => i.id), [3, 5, 4, 1], 'หน้ากล่อง → ไม่ระบุ → แผง → ด้านข้าง')
eq(g.reduce((s, a) => s + a.images.length, 0), imgs.length, 'รูปไม่หาย')
eq(groupAlbums([{ id: 1, brand: 'A', company: 'X' }, { id: 2, brand: 'A', company: 'Y' }]).length, 2, 'ยี่ห้อเดียวกันคนละบริษัท = คนละชุด')
eq(groupAlbums([{ id: 1, brand: 'A', company: 'X' }, { id: 2, brand: 'A', company: 'X' }])[0].images.map(i => i.id), [1, 2], 'มุมเท่ากันคงลำดับเดิม')
eq(groupAlbums(), [], 'ว่าง')
eq([parseAngle('หน้ากล่อง'), parseAngle(' แผง / เม็ดยา '), parseAngle('side'), parseAngle(''), parseAngle(undefined), parseAngle('ข้างหลัง')],
  ['front', 'strip', 'side', null, null, undefined], 'parseAngle')
eq([angleLabel('strip'), angleLabel(null)], ['แผง/เม็ดยา', ''], 'angleLabel')
console.log(`drugAlbum: ผ่าน ${n} ข้อ`)
