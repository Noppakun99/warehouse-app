import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import react from 'eslint-plugin-react'
import { defineConfig, globalIgnores } from 'eslint/config'
import warehouse from './eslint-rules/warehouse.js'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{js,jsx}'],
    plugins: { react },
    extends: [
      js.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      // process = โค้ดที่รันได้ทั้งเบราว์เซอร์และ Node (supabase.js อ่าน env 2 ทาง, golden test)
      // ใช้ได้เฉพาะหลัง `typeof process !== 'undefined'` guard เท่านั้น — เบราว์เซอร์ไม่มี process
      globals: { ...globals.browser, process: 'readonly' },
      parserOptions: {
        ecmaVersion: 'latest',
        ecmaFeatures: { jsx: true },
        sourceType: 'module',
      },
    },
    rules: {
      'no-unused-vars': ['error', { varsIgnorePattern: '^[A-Z_]' }],
      'react/jsx-uses-vars': 'error',
    },
  },
  {
    // กันบั๊กเดิมซ้ำ — ที่มาแต่ละข้อใน eslint-rules/warehouse.js
    files: ['src/**/*.{js,jsx}'],
    plugins: { warehouse },
    rules: {
      'warehouse/filter-value-quoted': 'error',
      'warehouse/supplier-changed-dash': 'error',
      'warehouse/thai-date-display': 'error',
      'warehouse/bulk-visible-only': 'error',
    },
  },
])
