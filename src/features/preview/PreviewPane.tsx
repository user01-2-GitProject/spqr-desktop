import { desktop } from '@/lib/desktop'
import { set, useApp } from '@/state/store'

/**
 * Right-hand preview opened by the agent's preview tool (`preview.open` events).
 * Guest pages run in a sandboxed iframe with no popups/top-navigation.
 */
export function PreviewPane() {
  const tabs = useApp(s => s.previews)
  const active = useApp(s => s.activePreview)
  const tab = tabs[active] ?? tabs[0]

  if (!tab) {
    return null
  }

  const close = (url: string) => set(s => ({ previews: s.previews.filter(t => t.url !== url), activePreview: 0 }))

  return (
    <aside aria-label="Preview" data-part="preview">
      <div data-part="preview-tabs" role="tablist">
        {tabs.map((t, i) => (
          <span aria-selected={i === active} key={t.url} role="tab">
            <button onClick={() => set({ activePreview: i })}>{t.label || t.url}</button>
            <button aria-label="Close tab" onClick={() => close(t.url)}>
              ✕
            </button>
          </span>
        ))}
        {/^https?:/i.test(tab.url) && <button onClick={() => void desktop.openExternal(tab.url)}>Open in browser</button>}
      </div>
      <iframe sandbox="allow-scripts allow-forms allow-same-origin" src={tab.url} title={tab.label || tab.url} />
    </aside>
  )
}
