import { useApp } from '@/state/store'

export function Toasts() {
  const toasts = useApp(s => s.toasts)

  return (
    <div aria-live="polite" data-part="toasts">
      {toasts.map(t => (
        <div data-level={t.level} data-part="toast" key={t.id} role="status">
          <strong>{t.text}</strong>
          {t.detail && <div>{t.detail}</div>}
        </div>
      ))}
    </div>
  )
}
