import { useStore } from '@nanostores/react'
import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Tip } from '@/components/ui/tooltip'
import type { HermesGateway } from '@/hermes'
import { Lock, Pencil } from '@/lib/icons'
import { cn } from '@/lib/utils'
import { notifyError } from '@/store/notifications'
import { $hermesConnected } from '@/store/spqr-engine'

type Access = 'can_edit' | 'read_only'

/** Whether this chat's agent may change files in the project folder. SPQR engine only. */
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
  const label = canEdit ? 'Can edit' : 'Read only'

  const toggle = async () => {
    try {
      const result = await gateway.request<{ access: Access }>('session.access.set', {
        access: canEdit ? 'read_only' : 'can_edit',
        cwd,
        session_id: sessionId
      })

      setAccess(result.access)
    } catch (error) {
      notifyError(error, 'Could not change what the agent may do')
    }
  }

  return (
    <Tip
      label={canEdit ? 'The agent can change files in this project folder' : 'The agent can look but not change files'}
      placement="control"
    >
      <Button
        aria-checked={canEdit}
        aria-label={label}
        className={cn(
          'h-(--composer-control-size) shrink-0 gap-1 rounded-md text-xs font-normal',
          compact ? 'w-(--composer-control-size) px-0' : 'px-2',
          canEdit ? 'text-foreground' : 'text-(--ui-text-tertiary)'
        )}
        disabled={busy}
        onClick={() => void toggle()}
        role="switch"
        type="button"
        variant="ghost"
      >
        <Icon className="size-3.5" />
        {!compact && label}
      </Button>
    </Tip>
  )
}
