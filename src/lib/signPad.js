// signPad.js — เส้นที่ลากในกรอบเซ็น → ภาพ PNG พอดีลายเซ็น (หน้าจอ: ReqSignModal.jsx)
// strokes = [[{x,y}, …], …] หน่วย px ของกรอบ · เก็บเป็นเส้นไม่ใช่ภาพ จึงวาดใหม่ได้คมทุกขนาด

const PAD = 6;
const MIN_W = 80;
const MIN_H = 44; // ขีดเตี้ยๆ ไม่ถูกขยายจนเต็มเส้นเซ็นบนใบ

export function strokeLength(strokes) {
  let n = 0;
  for (const s of strokes) for (let i = 1; i < s.length; i++) n += Math.hypot(s[i].x - s[i - 1].x, s[i].y - s[i - 1].y);
  return n;
}

// แตะจอพลาดเป็นจุดเดียว ไม่นับเป็นลายเซ็น
export const hasSignature = (strokes) => strokeLength(strokes) >= 60;

export function strokeBox(strokes) {
  const xs = strokes.flat().map(p => p.x); const ys = strokes.flat().map(p => p.y);
  const x0 = Math.min(...xs) - PAD; const y0 = Math.min(...ys) - PAD;
  const w0 = Math.max(...xs) + PAD - x0; const h0 = Math.max(...ys) + PAD - y0;
  const w = Math.max(w0, MIN_W); const h = Math.max(h0, MIN_H);
  return { x: x0 - (w - w0) / 2, y: y0 - (h - h0) / 2, w, h };
}

export function drawStrokes(ctx, strokes) {
  ctx.strokeStyle = '#000'; ctx.fillStyle = '#000';
  ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (const s of strokes) {
    ctx.beginPath();
    if (s.length === 1) { ctx.arc(s[0].x, s[0].y, 1.5, 0, Math.PI * 2); ctx.fill(); continue; }
    ctx.moveTo(s[0].x, s[0].y);
    for (let i = 1; i < s.length - 1; i++) ctx.quadraticCurveTo(s[i].x, s[i].y, (s[i].x + s[i + 1].x) / 2, (s[i].y + s[i + 1].y) / 2);
    ctx.lineTo(s.at(-1).x, s.at(-1).y);
    ctx.stroke();
  }
}

export function strokesToPng(strokes) {
  const b = strokeBox(strokes);
  const scale = Math.min(3, 720 / b.w, 240 / b.h);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(b.w * scale); canvas.height = Math.round(b.h * scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale); ctx.translate(-b.x, -b.y);
  drawStrokes(ctx, strokes);
  return canvas.toDataURL('image/png');
}
