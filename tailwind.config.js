/** @type {import('tailwindcss').Config} */
export default {
  // dark mode = class บน <html> (สลับด้วยปุ่มใน AppShell) — ไม่ตามระบบอัตโนมัติ
  // ปัจจุบันใส่ dark: เฉพาะ shell (sidebar/top bar) เนื้อหา sub-app ยังสว่าง
  darkMode: 'class',
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      // Toast.jsx — popup แจ้งผล: เข้า 200ms ease-out · แถบนับถอยหลัง (duration ตั้งที่ style)
      keyframes: {
        'toast-in': { from: { opacity: '0', transform: 'translateY(-8px) scale(0.95)' }, to: { opacity: '1', transform: 'none' } },
        'toast-progress': { from: { transform: 'scaleX(1)' }, to: { transform: 'scaleX(0)' } },
      },
      animation: {
        'toast-in': 'toast-in 200ms ease-out',
        'toast-progress': 'toast-progress 3500ms linear forwards',
      },
    },
  },
  plugins: [],
}
