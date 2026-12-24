import { resolve } from 'node:path'
import { defineConfig } from '@playwright/test'
import base from '../../../playwright.config'

// The repo's own config, plus GPU drawing on macOS. The 3D map drawn in software takes about three CPU cores per test,
// so tests time out as soon as two run together.
export default defineConfig({
  ...base,
  testDir: resolve(import.meta.dirname, '../../../tests'),
  reporter: 'list',
  use: {
    ...base.use,
    trace: 'off',
    launchOptions: process.platform === 'darwin' ? { args: ['--use-angle=metal', '--enable-gpu'] } : {},
  },
})
