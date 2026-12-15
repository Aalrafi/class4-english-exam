import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// SECURITY: the real Units 11-18 bank (questions + answers + explanations)
// lives in a private, gitignored file. It is exposed to the demo store ONLY
// for a local demo run (VITE_ENABLE_LOCAL_DEMO=true) or a local test run,
// and only when that file exists on this machine. Production builds and
// public-repo clones always receive the tiny invented sample set instead,
// so no real prompt/answer/explanation can enter dist/ or the public repo.
function demoQuestionsPlugin(demoEnabled: boolean, isTest: boolean): Plugin {
  const VIRTUAL_ID = 'virtual:demo-questions'
  return {
    name: 'demo-questions',
    resolveId(id) {
      if (id === VIRTUAL_ID) return '\0' + VIRTUAL_ID
    },
    load(id) {
      if (id !== '\0' + VIRTUAL_ID) return
      const realPath = resolve(process.cwd(), 'src/data/questions-units-11-18.json')
      const useReal = (demoEnabled || isTest) && existsSync(realPath)
      const file = useReal ? realPath : resolve(process.cwd(), 'src/data/sample-questions.json')
      const data = readFileSync(file, 'utf8')
      return `export const source = ${JSON.stringify(useReal ? 'real-bank' : 'sample')};\nexport const questions = ${data};\n`
    },
  }
}

// GitHub Pages serves a project site under /<repo>/, so the base path must be
// configurable. Set VITE_BASE_PATH=/your-repo-name/ in the Pages workflow
// (or .env). Local dev and custom domains use '/'.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const demoEnabled = (process.env.VITE_ENABLE_LOCAL_DEMO ?? env.VITE_ENABLE_LOCAL_DEMO) === 'true'
  return {
    base: process.env.VITE_BASE_PATH || env.VITE_BASE_PATH || '/',
    plugins: [demoQuestionsPlugin(demoEnabled, mode === 'test'), react(), tailwindcss()],
  }
})
