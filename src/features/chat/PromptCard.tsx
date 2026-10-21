import { useState } from 'react'

import type { PendingPrompt } from '@/state/store'

const CHOICE_LABEL: Record<string, string> = { once: 'Allow once', session: 'Allow for session', always: 'Always allow', deny: 'Deny' }

/** Approval / clarify / sudo / secret requests from the agent. */
export function PromptCard({ prompt }: { prompt: PendingPrompt }) {
  switch (prompt.kind) {
    case 'approval':
      return (
        <section data-kind="approval" data-part="prompt" role="alertdialog">
          <h3>Approval needed</h3>
          {prompt.description && <p>{prompt.description}</p>}
          {prompt.command && <pre>{prompt.command}</pre>}
          <div data-part="prompt-actions">
            {prompt.choices.map(c => (
              <button data-choice={c} key={c} onClick={() => prompt.respond({ choice: c })}>
                {CHOICE_LABEL[c] ?? c}
              </button>
            ))}
          </div>
        </section>
      )

    case 'clarify':
      return <Clarify prompt={prompt} />

    case 'sudo':
    case 'secret':
      return <Secret prompt={prompt} />
  }
}

function Clarify({ prompt }: { prompt: Extract<PendingPrompt, { kind: 'clarify' }> }) {
  const [answers, setAnswers] = useState<Record<string, string>>({})

  return (
    <form
      data-kind="clarify"
      data-part="prompt"
      onSubmit={e => {
        e.preventDefault()
        prompt.respond({ answers, outcome: 'submitted' })
      }}
    >
      <h3>Hermes has a question</h3>
      {prompt.questions.map(q => (
        <fieldset key={q.qid}>
          <legend>{q.question}</legend>
          {q.choices?.length ? (
            q.choices.map(c => {
              const picked = (answers[q.qid] ?? '').split('\n').includes(c)

              return (
                <label key={c}>
                  <input
                    checked={picked}
                    name={q.qid}
                    onChange={() =>
                      setAnswers(a => {
                        if (!q.multi_select) {
                          return { ...a, [q.qid]: c }
                        }

                        const cur = new Set((a[q.qid] ?? '').split('\n').filter(Boolean))
                        cur.has(c) ? cur.delete(c) : cur.add(c)

                        return { ...a, [q.qid]: [...cur].join('\n') }
                      })
                    }
                    type={q.multi_select ? 'checkbox' : 'radio'}
                  />
                  {c}
                </label>
              )
            })
          ) : null}
          <input
            onChange={e => setAnswers(a => ({ ...a, [q.qid]: e.target.value }))}
            placeholder={q.choices?.length ? 'Or type an answer' : 'Your answer'}
            value={q.choices?.includes(answers[q.qid] ?? '') ? '' : (answers[q.qid] ?? '')}
          />
        </fieldset>
      ))}
      <div data-part="prompt-actions">
        <button type="submit">Answer</button>
        <button onClick={() => prompt.respond({ answers: {}, outcome: 'cancelled' })} type="button">
          Skip
        </button>
      </div>
    </form>
  )
}

function Secret({ prompt }: { prompt: Extract<PendingPrompt, { kind: 'sudo' | 'secret' }> }) {
  const [value, setValue] = useState('')

  return (
    <form
      data-kind={prompt.kind}
      data-part="prompt"
      onSubmit={e => {
        e.preventDefault()
        prompt.respond({ value })
      }}
    >
      <h3>{prompt.kind === 'sudo' ? 'Password required' : 'Secret required'}</h3>
      <label>
        {prompt.label}
        <input autoComplete="off" autoFocus onChange={e => setValue(e.target.value)} type="password" value={value} />
      </label>
      <div data-part="prompt-actions">
        <button type="submit">Submit</button>
        <button onClick={() => prompt.respond({ value: '' })} type="button">
          Cancel
        </button>
      </div>
    </form>
  )
}
