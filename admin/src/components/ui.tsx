import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleDashed,
  Clock3,
  Info,
  Loader2,
  X,
  XCircle,
} from 'lucide-react'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react'
import { Link } from 'react-router'

import { ApiError } from '../lib/api'
import { humanize, initials } from '../lib/format'

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ')
}

// ----------------------------------------------------------------------------- buttons
type Variant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'accent'

const variants: Record<Variant, string> = {
  primary: 'bg-ink text-on-ink hover:opacity-90',
  accent: 'bg-cobalt text-white hover:opacity-90',
  secondary: 'border border-line-strong text-ink hover:bg-sunken',
  danger: 'bg-danger text-white hover:opacity-90',
  ghost: 'text-ink-2 hover:bg-sunken hover:text-ink',
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant
  size?: 'sm' | 'md'
  loading?: boolean
  icon?: ReactNode
}

export function Button({ variant = 'secondary', size = 'md', loading, icon, className, children, disabled, ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || loading}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-full font-semibold transition disabled:cursor-not-allowed disabled:opacity-45',
        size === 'sm' ? 'h-8 px-3 text-xs' : 'h-10 px-4 text-sm',
        variants[variant],
        className,
      )}
    >
      {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  )
}

/** The signature CTA: an ink bar with a cobalt arrow block (from the chosen visual language). */
export function CtaButton({ children, loading, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { loading?: boolean }) {
  return (
    <button
      type="submit"
      {...rest}
      disabled={rest.disabled || loading}
      className={cx(
        'group flex h-14 w-full items-stretch overflow-hidden rounded-full bg-ink text-on-ink disabled:opacity-50',
        className,
      )}
    >
      <span className="flex flex-1 items-center px-6 text-sm font-semibold tracking-[0.14em] uppercase">
        {loading ? <Loader2 className="mr-2 size-4 animate-spin" aria-hidden /> : null}
        {children}
      </span>
      <span className="m-1.5 flex aspect-square items-center justify-center rounded-full bg-cobalt text-white transition group-hover:translate-x-0.5">
        <ArrowRight className="size-5" aria-hidden />
      </span>
    </button>
  )
}

// ----------------------------------------------------------------------------- status
type Tone = 'success' | 'warning' | 'danger' | 'info' | 'neutral'

const TONE_BY_STATUS: Record<string, Tone> = {
  verified: 'success',
  approved: 'success',
  completed: 'success',
  resolved: 'success',
  accepted: 'success',
  active: 'success',
  live: 'success',
  pending_verification: 'warning',
  submitted: 'warning',
  under_review: 'warning',
  changes_requested: 'warning',
  pending: 'warning',
  countered: 'warning',
  awaiting_confirmation: 'warning',
  exchange_scheduled: 'info',
  handover_pending: 'info',
  reserved: 'info',
  sold: 'info',
  open: 'warning',
  investigating: 'info',
  awaiting_evidence: 'warning',
  action_taken: 'info',
  rejected: 'danger',
  suspended: 'danger',
  blocked: 'danger',
  disputed: 'danger',
  flagged: 'danger',
  critical: 'danger',
  high: 'danger',
  warning: 'warning',
  medium: 'warning',
  notice: 'info',
  low: 'neutral',
  info: 'neutral',
  cancelled: 'neutral',
  expired: 'neutral',
  archived: 'neutral',
  withdrawn: 'neutral',
  dismissed: 'neutral',
  draft: 'neutral',
  inactive: 'neutral',
}

const TONE_CLASS: Record<Tone, string> = {
  success: 'bg-success-soft text-success',
  warning: 'bg-warning-soft text-warning',
  danger: 'bg-danger-soft text-danger',
  info: 'bg-cobalt-soft text-cobalt-ink',
  neutral: 'bg-sunken text-ink-2',
}

const TONE_ICON: Record<Tone, typeof Info> = {
  success: CheckCircle2,
  warning: Clock3,
  danger: XCircle,
  info: Info,
  neutral: CircleDashed,
}

export function StatusBadge({ status, label, tone }: { status: string; label?: string; tone?: Tone }) {
  const t = tone ?? TONE_BY_STATUS[status] ?? 'neutral'
  const Icon = t === 'danger' && (status === 'flagged' || status === 'disputed') ? AlertTriangle : TONE_ICON[t]
  return (
    <span className={cx('inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap', TONE_CLASS[t])}>
      <Icon className="size-3.5 shrink-0" aria-hidden />
      {label ?? humanize(status)}
    </span>
  )
}

// ----------------------------------------------------------------------------- layout
export function PageHeader({
  title,
  count,
  description,
  actions,
  back,
}: {
  title: string
  count?: number
  description?: ReactNode
  actions?: ReactNode
  back?: { to: string; label: string }
}) {
  return (
    <header className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-line-strong pb-5">
      <div className="min-w-0">
        {back ? (
          <Link to={back.to} className="micro mb-3 inline-flex items-center gap-1 hover:text-ink">
            <ChevronLeft className="size-3.5" aria-hidden /> {back.label}
          </Link>
        ) : null}
        <h1 className="display flex items-start gap-3 text-5xl text-ink sm:text-6xl">
          <span className="min-w-0 break-words">{title}</span>
          {count !== undefined ? (
            <span className="mt-1 font-sans text-base font-semibold tracking-normal text-cobalt-ink normal-case">[{count}]</span>
          ) : null}
        </h1>
        {description ? <p className="mt-3 max-w-2xl text-sm text-ink-2">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  )
}

export function Card({ children, className, title, actions, label }: { children: ReactNode; className?: string; title?: ReactNode; actions?: ReactNode; label?: string }) {
  return (
    <section className={cx('rounded-2xl border border-line bg-surface', className)} aria-label={label}>
      {title || actions ? (
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5">
          <h2 className="text-sm font-semibold text-ink">{title}</h2>
          {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      <div className="p-5">{children}</div>
    </section>
  )
}

export function KeyValues({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
      {items.map(([k, v]) => (
        <div key={k} className="min-w-0">
          <dt className="micro">{k}</dt>
          <dd className="mt-0.5 text-sm break-words text-ink">{v ?? '—'}</dd>
        </div>
      ))}
    </dl>
  )
}

export function Avatar({ name, url, size = 40 }: { name: string; url?: string | null; size?: number }) {
  const style = { width: size, height: size }
  if (url) return <img src={url} alt="" style={style} className="shrink-0 rounded-full border border-line object-cover" />
  return (
    <span style={style} className="flex shrink-0 items-center justify-center rounded-full bg-cobalt text-xs font-bold text-white" aria-hidden>
      {initials(name)}
    </span>
  )
}

// ----------------------------------------------------------------------------- forms
export function Field({ label, hint, error, children, htmlFor }: { label: string; hint?: ReactNode; error?: string; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="micro">
        {label}
      </label>
      {children}
      {error ? (
        <p className="text-xs font-medium text-danger" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="text-xs text-ink-3">{hint}</p>
      ) : null}
    </div>
  )
}

const control =
  'w-full rounded-xl border border-line bg-surface px-3.5 text-sm text-ink placeholder:text-ink-3 focus:border-cobalt focus:outline-none disabled:opacity-60'

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cx(control, 'h-10', props.className)} />
}

export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={cx(control, 'h-10 pr-8', props.className)} />
}

export function Textarea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea rows={4} {...props} className={cx(control, 'py-2.5', props.className)} />
}

export function Checkbox({ label, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: ReactNode }) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 text-sm text-ink">
      <input type="checkbox" {...props} className="mt-0.5 size-4 shrink-0 accent-[var(--cc-cobalt)]" />
      <span>{label}</span>
    </label>
  )
}

// ----------------------------------------------------------------------------- feedback
export function Loading({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 py-10 text-sm text-ink-2" role="status">
      <Loader2 className="size-4 animate-spin" aria-hidden /> {label}…
    </div>
  )
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const message = error instanceof ApiError ? error.message : 'Something went wrong. Check your connection and try again.'
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-danger/40 bg-danger-soft px-4 py-3 text-sm text-danger" role="alert">
      <AlertTriangle className="size-4 shrink-0" aria-hidden />
      <span className="flex-1">{message}</span>
      {onRetry ? (
        <Button size="sm" onClick={onRetry}>
          Retry
        </Button>
      ) : null}
    </div>
  )
}

export function EmptyState({ title, body }: { title: string; body?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-line px-6 py-12 text-center">
      <p className="display text-2xl text-ink">{title}</p>
      {body ? <p className="mx-auto mt-2 max-w-md text-sm text-ink-2">{body}</p> : null}
    </div>
  )
}

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    const fields = Object.entries(e.fieldErrors)
    if (fields.length) return fields.map(([f, m]) => `${humanize(f)}: ${m}`).join(' · ')
    return e.message
  }
  return 'Something went wrong. Please try again.'
}

// ----------------------------------------------------------------------------- tabs & pagination
export function Tabs<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { value: T; label: string; count?: number }[]; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <button
          key={o.value}
          role="tab"
          type="button"
          aria-selected={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx(
            'h-9 rounded-full px-4 text-sm font-semibold transition',
            value === o.value ? 'bg-ink text-on-ink' : 'border border-line text-ink-2 hover:border-line-strong hover:text-ink',
          )}
        >
          {o.label}
          {o.count !== undefined ? <span className="ml-1.5 opacity-70">[{o.count}]</span> : null}
        </button>
      ))}
    </div>
  )
}

export function Pagination({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize))
  if (total <= pageSize) return null
  return (
    <nav className="mt-4 flex items-center justify-between text-sm text-ink-2" aria-label="Pagination">
      <span className="tabular">
        {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total}
      </span>
      <div className="flex gap-2">
        <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => onPage(page - 1)} icon={<ChevronLeft className="size-4" />}>
          Previous
        </Button>
        <Button size="sm" variant="ghost" disabled={page >= pages} onClick={() => onPage(page + 1)}>
          Next <ChevronRight className="size-4" />
        </Button>
      </div>
    </nav>
  )
}

// ----------------------------------------------------------------------------- dialogs
export function Dialog({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) {
      if (typeof d.showModal === 'function') d.showModal()
      else d.setAttribute('open', '')
    }
    if (!open && d.open) {
      if (typeof d.close === 'function') d.close()
      else d.removeAttribute('open')
    }
  }, [open])
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      className={cx(
        'm-auto w-[calc(100%-2rem)] rounded-3xl border border-line bg-surface p-0 text-ink shadow-2xl',
        wide ? 'max-w-3xl' : 'max-w-lg',
      )}
    >
      {open ? (
        <div className="p-6">
          <div className="mb-5 flex items-start justify-between gap-4">
            <h2 id={titleId} className="display text-3xl">
              {title}
            </h2>
            <button type="button" onClick={onClose} className="rounded-full p-1.5 text-ink-2 hover:bg-sunken" aria-label="Close dialog">
              <X className="size-5" />
            </button>
          </div>
          {children}
        </div>
      ) : null}
    </dialog>
  )
}

/**
 * A moderation action that must carry a written reason (the API rejects reasons under
 * five characters). The reason is stored in the immutable audit log and usually shown to the student.
 */
export function ReasonDialog({
  open,
  onClose,
  title,
  description,
  confirmLabel,
  tone = 'primary',
  reasonLabel = 'Reason',
  placeholder,
  optional = false,
  minLength = 5,
  onConfirm,
  canConfirm = true,
  children,
}: {
  open: boolean
  onClose: () => void
  title: string
  description?: ReactNode
  confirmLabel: string
  tone?: 'primary' | 'danger' | 'accent'
  reasonLabel?: string
  placeholder?: string
  optional?: boolean
  minLength?: number
  onConfirm: (reason: string) => Promise<unknown>
  /** Extra gate, e.g. a checklist that must be completed first. */
  canConfirm?: boolean
  children?: ReactNode
}) {
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const id = useId()
  useEffect(() => {
    if (open) {
      setReason('')
      setError(null)
    }
  }, [open])
  const trimmed = reason.trim()
  const valid = optional ? trimmed.length === 0 || trimmed.length >= minLength : trimmed.length >= minLength
  return (
    <Dialog open={open} onClose={onClose} title={title}>
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          if (!valid || !canConfirm) return
          setBusy(true)
          setError(null)
          try {
            await onConfirm(trimmed)
            onClose()
          } catch (err) {
            setError(errorMessage(err))
          } finally {
            setBusy(false)
          }
        }}
        className="flex flex-col gap-4"
      >
        {description ? <div className="text-sm text-ink-2">{description}</div> : null}
        {children}
        <Field
          label={optional ? `${reasonLabel} (optional)` : reasonLabel}
          htmlFor={id}
          hint={optional ? 'Saved in the audit log.' : `At least ${minLength} characters. Saved in the audit log.`}
        >
          <Textarea id={id} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={placeholder} maxLength={1000} required={!optional} />
        </Field>
        {error ? <ErrorState error={new ApiError(0, 'action_failed', error)} /> : null}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant={tone} loading={busy} disabled={!valid || !canConfirm}>
            {confirmLabel}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

// ----------------------------------------------------------------------------- toasts
type Toast = { id: number; message: string; tone: 'success' | 'danger' }
const ToastContext = createContext<(message: string, tone?: Toast['tone']) => void>(() => {})

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const push = useCallback((message: string, tone: Toast['tone'] = 'success') => {
    const id = Date.now() + Math.random()
    setToasts((t) => [...t, { id, message, tone }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500)
  }, [])
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed right-4 bottom-4 z-50 flex flex-col gap-2" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={cx(
              'pointer-events-auto flex max-w-sm items-center gap-2 rounded-2xl px-4 py-3 text-sm font-medium shadow-lg',
              t.tone === 'success' ? 'bg-ink text-on-ink' : 'bg-danger text-white',
            )}
          >
            {t.tone === 'success' ? <CheckCircle2 className="size-4 shrink-0" aria-hidden /> : <AlertTriangle className="size-4 shrink-0" aria-hidden />}
            {t.message}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}

export function useToast() {
  return useContext(ToastContext)
}

// ----------------------------------------------------------------------------- table
export function Table({ head, children, label }: { head: ReactNode[]; children: ReactNode; label: string }) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
      <table className="w-full min-w-[720px] text-left text-sm" aria-label={label}>
        <thead>
          <tr className="border-b border-line">
            {head.map((h, i) => (
              <th key={i} scope="col" className="micro px-4 py-3 font-semibold whitespace-nowrap">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">{children}</tbody>
      </table>
    </div>
  )
}

export function Td({ children, className }: { children?: ReactNode; className?: string }) {
  return <td className={cx('px-4 py-3 align-middle', className)}>{children}</td>
}

export function Timeline({ items }: { items: { key: string; title: ReactNode; meta: ReactNode; body?: ReactNode }[] }) {
  if (!items.length) return <p className="text-sm text-ink-3">Nothing recorded yet.</p>
  return (
    <ol className="relative ml-1.5 border-l border-line">
      {items.map((it) => (
        <li key={it.key} className="mb-5 ml-5 last:mb-0">
          <span className="absolute -left-[5px] mt-1.5 size-2.5 rounded-full border-2 border-surface bg-cobalt" aria-hidden />
          <div className="text-sm font-semibold text-ink">{it.title}</div>
          <div className="text-xs text-ink-3">{it.meta}</div>
          {it.body ? <div className="mt-1 text-sm whitespace-pre-wrap text-ink-2">{it.body}</div> : null}
        </li>
      ))}
    </ol>
  )
}
