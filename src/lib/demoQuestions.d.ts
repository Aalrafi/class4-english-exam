// Resolved by the demo-questions plugin in vite.config.ts.
// 'real-bank' only for a local demo/test run when the private, gitignored
// src/data/questions-units-11-18.json exists on disk. Every other build
// (including production) gets the tiny invented sample set, so the real
// questions/answers/explanations can never enter a published bundle.
declare module 'virtual:demo-questions' {
  export const source: 'real-bank' | 'sample'
  export const questions: any[]
}
