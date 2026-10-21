import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

import { desktop } from '@/lib/desktop'

/** Assistant/markdown renderer. Raw HTML is NOT rendered (react-markdown default) — keep it that way. */
export function Markdown({ text }: { text: string }) {
  return (
    <div data-part="markdown">
      <ReactMarkdown
        components={{
          a: ({ href, children }) => (
            <a
              href={href}
              onClick={e => {
                e.preventDefault()

                if (href) {
                  void desktop.openExternal(href)
                }
              }}
            >
              {children}
            </a>
          )
        }}
        remarkPlugins={[remarkGfm]}
      >
        {text}
      </ReactMarkdown>
    </div>
  )
}
