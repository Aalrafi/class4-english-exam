import type { ReactNode } from 'react'

export const btnPrimary = 'w-full min-h-[52px] rounded-2xl bg-gradient-to-r from-[#1c3561] to-[#4269df] px-5 py-3 text-base font-bold text-white shadow-md shadow-blue-900/20 transition hover:brightness-110 active:scale-[0.99] disabled:opacity-50'
export const btnSoft = 'min-h-[48px] rounded-2xl bg-white px-4 py-2.5 text-sm font-semibold text-[#0f2a4a] ring-1 ring-slate-200 transition hover:bg-slate-50 active:scale-[0.99] disabled:opacity-50'
export const btnDanger = 'min-h-[48px] rounded-2xl bg-red-50 px-4 py-2.5 text-sm font-semibold text-red-700 ring-1 ring-red-200 disabled:opacity-50'
export const inputCls = 'w-full min-h-[52px] rounded-2xl bg-white px-4 py-3 text-base ring-1 ring-slate-300 outline-none focus:ring-2 focus:ring-[#0f2a4a]'
export const labelCls = 'mb-1.5 block text-sm font-semibold text-slate-700'
export const cardCls = 'rounded-3xl bg-white p-5 shadow-[0_8px_28px_rgba(23,42,75,0.06)] ring-1 ring-slate-200/80'

export function Shell({ title, subtitle, right, children, wide }: { title: string; subtitle?: string; right?: ReactNode; children: ReactNode; wide?: boolean }) {
  return (
    <div className="min-h-screen">
      <header className="no-print sticky top-0 z-20 border-b border-slate-200/80 bg-white/90 backdrop-blur">
        <div className={`mx-auto flex items-center justify-between gap-3 px-4 py-3 ${wide ? 'max-w-6xl' : 'max-w-2xl'}`}>
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-[#5279ee] to-[#1c3561] text-lg font-extrabold text-white shadow-md shadow-blue-900/25">✎</div>
            <div>
              <p className="text-base font-extrabold leading-tight">{title}</p>
              {subtitle && <p className="text-xs text-slate-500">{subtitle}</p>}
            </div>
          </div>
          {right}
        </div>
      </header>
      <main className={`mx-auto px-4 pb-16 pt-2 ${wide ? 'max-w-6xl' : 'max-w-2xl'}`}>{children}</main>
    </div>
  )
}

export function Bar({ label, correct, total }: { label: string; correct: number; total: number }) {
  const pct = total ? Math.round((correct / total) * 100) : 0
  const color = pct >= 75 ? 'bg-emerald-500' : pct >= 50 ? 'bg-amber-500' : 'bg-red-500'
  return (
    <div>
      <div className="mb-1 flex justify-between text-sm"><span className="font-semibold">{label}</span><span className="text-slate-500">{correct}/{total} · {pct}%</span></div>
      <div className="h-3 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
        <div className={`h-full rounded-full ${color}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

export function Notice({ kind, children }: { kind: 'error' | 'info' | 'warn' | 'success'; children: ReactNode }) {
  const styles = {
    error: 'bg-red-50 text-red-800 ring-red-200',
    info: 'bg-violet-50 text-violet-900 ring-slate-200',
    warn: 'bg-amber-50 text-amber-900 ring-amber-200',
    success: 'bg-emerald-50 text-emerald-900 ring-emerald-200',
  }[kind]
  return <div role={kind === 'error' ? 'alert' : 'status'} className={`rounded-2xl px-4 py-3 text-sm ring-1 ${styles}`}>{children}</div>
}

export function Empty({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className={`${cardCls} py-10 text-center`}>
      <p className="text-lg font-bold">{title}</p>
      {hint && <p className="mt-1 text-sm text-slate-500">{hint}</p>}
    </div>
  )
}

export function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className={cardCls}>
      <p className="text-3xl font-extrabold text-[#0f2a4a]">{value}</p>
      <p className="mt-1 text-sm font-medium text-slate-500">{label}</p>
    </div>
  )
}
