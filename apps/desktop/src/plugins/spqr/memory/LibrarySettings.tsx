import { ToggleRow } from '@hermes/plugin-sdk'
import { useState } from 'react'

import { backupBeforeBurn, setBackupBeforeBurn } from './burn'

/** Settings ▸ Plugins ▸ Library of Alexandria: what burning the library does. */
export function LibrarySettings() {
  const [backup, setBackup] = useState(backupBeforeBurn)

  return (
    <ToggleRow
      checked={backup}
      description={
        backup
          ? 'Burning the library writes a backup of every note beside the library folder first.'
          : 'Burning the library deletes every note for good. Nothing is kept.'
      }
      label="Back up the library before burning it"
      onChange={(on: boolean) => {
        setBackupBeforeBurn(on)
        setBackup(on)
      }}
    />
  )
}
