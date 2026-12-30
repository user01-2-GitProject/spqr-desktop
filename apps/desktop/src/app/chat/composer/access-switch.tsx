import { useStore } from '@nanostores/react'
import { useEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Tip } from '@/components/ui/tooltip'
import type { HermesGateway } from '@/hermes'
import { useDelayedTrue } from '@/hooks/use-delayed-true'
import { Lock, Pencil } from '@/lib/icons'
import { cn } from '@/lib/utils'
import { notifyError } from '@/store/notifications'
import { $hermesConnected } from '@/store/spqr-engine'

type Access = 'can_edit' | 'read_only'

// The engine gives up on saving a copy after a minute.
const PREPARE_TIMEOUT_MS = 120_000

/**
 * Whether this chat's agent may change files in the project folder. SPQR engine only.
 * Mounted per chat and folder (its key), so an answer about one never lands on another.
 */
export function AccessSwitch({
  busy,
  compact = false,
  cwd,
  gateway,
  sessionId
}: {
  busy: boolean
  compact?: boolean
  cwd?: null | string
  gateway: HermesGateway
  sessionId?: null | string
}) {
  const hermesConnected = useStore($hermesConnected)
  const [access, setAccess] = useState<Access | null>(null)
  const [preparing, setPreparing] = useState(false)
  const [problem, setProblem] = useState<null | string>(null)
  const saving = useDelayedTrue(preparing)
  const button = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (hermesConnected) {
      return
    }

    let current = true

    const off = gateway.onEvent(event => {
      const next = (event.payload as { access?: Access } | undefined)?.access

      if (event.type === 'session.info' && event.session_id === sessionId && next) {
        setAccess(next)
      }
    })

    gateway.request<{ access: Access }>('session.access.get', { session_id: sessionId }).then(
      result => current && setAccess(result.access),
      () => current && setAccess(null)
    )

    return () => {
      current = false
      off()
    }
  }, [gateway, hermesConnected, sessionId])

  if (hermesConnected || !access || (compact && busy)) {
    return null
  }

  const canEdit = access === 'can_edit'
  const Icon = canEdit ? Pencil : Lock
  const label = saving ? 'Saving a copy for undo…' : canEdit ? 'Can edit' : 'Read only'

  const change = async (next: Access, withoutUndo?: true) => {
    const result = await gateway.request<{ access: Access }>('session.access.set', {
      access: next,
      cwd,
      session_id: sessionId,
      ...(withoutUndo && { without_undo: true })
    })

    setAccess(result.access)
  }

  const toggle = async () => {
    try {
      if (!canEdit) {
        setPreparing(true)

        const undo = await gateway.request<{ problem: null | string }>(
          'session.undo.prepare',
          { cwd, session_id: sessionId },
          PREPARE_TIMEOUT_MS
        )

        if (!button.current) {
          return
        }

        if (undo.problem) {
          setProblem(undo.problem)

          return
        }
      }

      await change(canEdit ? 'read_only' : 'can_edit')
    } catch (error) {
      notifyError(error, 'Could not change what the agent may do')
    } finally {
      setPreparing(false)
    }
  }

  return (
    <>
      <Tip
        label={canEdit ? 'The agent can change files in this project folder' : 'The agent can look but not change files'}
        placement="control"
      >
        <Button
          aria-checked={canEdit}
          aria-label={label}
          className={cn(
            'h-(--composer-control-size) shrink-0 gap-1 rounded-md text-xs font-normal',
            compact && !saving ? 'w-(--composer-control-size) px-0' : 'px-2',
            canEdit ? 'text-foreground' : 'text-(--ui-text-tertiary)'
          )}
          disabled={busy || preparing}
          onClick={() => void toggle()}
          ref={button}
          role="switch"
          type="button"
          variant="ghost"
        >
          <Icon className="size-3.5" />
          {(!compact || saving) && label}
        </Button>
      </Tip>
      <ConfirmDialog
        cancelLabel="Stay read only"
        confirmLabel="Let it edit anyway"
        description={`${problem ?? ''} If you go on, the agent can change and delete files in this folder, and SPQR can not show those changes or bring anything back.`}
        destructive
        onClose={() => setProblem(null)}
        onConfirm={() => change('can_edit', true)}
        open={problem !== null}
        title="Changes here can not be undone"
      />
    </>
  )
}
