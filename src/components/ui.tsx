import type { ReactNode } from 'react'

export const btnPrimary = 'w-full min-h-[52px] rounded-2xl bg-violet-700 px-5 py-3 text-base font-bold text-white shadow-sm transition hover:bg-violet-800 active:scale-[0.99] disabled:opacity-50'
export const btnSoft = 'min-h-[48px] rounded-2xl bg-white px-4 py-2.5 text-sm font-semibold text-violet-800 ring-1 ring-violet-200 transition hover:bg-violet-50 active:scale-[0.99] disabled:opacity-50'
export const btnDanger = 'min-h-[48px] rounded-2xl bg-red-50 px-4 py-2.5 text-sm font-semibold text-red-700 ring-1 ring-red-200 disabled:opacity-50'
export const inputCls = 'w-full min-h-[52px] rounded-2xl bg-white px-4 py-3 text-base ring-1 ring-slate-300 outline-none focus:ring-2 focus:ring-violet-600'
export const labelCls = 'mb-1.5 block text-sm font-semibold text-slate-700'
export const cardCls = 'rounded-3xl bg-white p-5 shadow-sm ring-1 ring-slate-200/70'

export function Shell({ title, subtitle, right, children, wide }: { title: string; subtitle?: string; right?: ReactNode; children: ReactNode; wide?: boolean }) {
  return (
    <div className="min-h-screen">
      <header className="no-print sticky top-0 z-20 bg-[#f6f4fb]/90 backdrop-blur">
        <div className={`mx-auto flex items-center justify-between gap-3 px-4 py-3 ${wide ? 'max-w-6xl' : 'max-w-2xl'}`}>
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-violet-700 font-serif text-2xl font-bold text-white shadow-sm">E</div>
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
    info: 'bg-violet-50 text-violet-900 ring-violet-200',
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
      <p className="text-3xl font-extrabold text-violet-800">{value}</p>
      <p className="mt-1 text-sm font-medium text-slate-500">{label}</p>
    </div>
  )
}
