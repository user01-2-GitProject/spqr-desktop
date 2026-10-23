import './command.css'

import { host } from '@hermes/plugin-sdk'
import { useCallback, useEffect, useState } from 'react'

import { roman } from './bridge/roman'
import type { BridgeAgent, BridgeApi, StoredJob } from './bridge/types'
import { WorkflowMini } from './Workflow'

interface HermesReadDirEntry {
  name: string
  path: string
  isDirectory: boolean
}

type ReadDir = (path: string) => Promise<{ entries: HermesReadDirEntry[]; error?: string }>

function FileNode({ entry, readDir, depth }: { entry: HermesReadDirEntry; readDir: ReadDir; depth: number }) {
  const [open, setOpen] = useState(false)
  const [children, setChildren] = useState<HermesReadDirEntry[] | null>(null)

  const toggle = async () => {
    if (!entry.isDirectory) {return}

    if (!open && children === null) {
      const res = await readDir(entry.path).catch(() => ({ entries: [] }))
      setChildren(sortEntries(res.entries))
    }

    setOpen(!open)
  }

  return (
    <>
      <button
        className="spqr-cmd-file"
        data-dir={entry.isDirectory || undefined}
        onClick={() => void toggle()}
        style={{ paddingLeft: `${0.75 + depth * 0.75}rem` }}
        title={entry.path}
        type="button"
      >
        {entry.isDirectory ? (open ? '▾ ' : '▸ ') : ''}
        {entry.name}
      </button>
      {open && children?.map(child => <FileNode depth={depth + 1} entry={child} key={child.path} readDir={readDir} />)}
    </>
  )
}

function sortEntries(entries: HermesReadDirEntry[]): HermesReadDirEntry[] {
  return entries
    .filter(e => !e.name.startsWith('.'))
    .sort((a, b) => Number(b.isDirectory) - Number(a.isDirectory) || a.name.localeCompare(b.name))
}

/**
 * SPQR's left column: bots on top, room for the bust workflow in the middle,
 * tasks and the workspace file tree at the bottom.
 */
export function CommandPane({
  api = window.hermesDesktop?.spqrBridge,
  readDir = window.hermesDesktop?.readDir
}: { api?: BridgeApi; readDir?: ReadDir } = {}) {
  const [agents, setAgents] = useState<BridgeAgent[]>([])
  const [jobs, setJobs] = useState<StoredJob[]>([])
  const [files, setFiles] = useState<HermesReadDirEntry[]>([])
  const [root, setRoot] = useState('')
  const [error, setError] = useState('')

  const refresh = useCallback(async () => {
    if (!api) {
      setError('Bridge unavailable')

      return
    }

    try {
      const status = await api.status()
      const slot = status.slots[0]
      setJobs(await api.jobs())

      if (slot && status.daemonRunning) {setAgents((await api.agents(slot)).agents)}

      const dir = status.defaultWorkspace || `${status.repo}/workspaces`
      setRoot(dir)

      if (readDir) {setFiles(sortEntries((await readDir(dir)).entries))}

      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [api, readDir])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const tasks = [...jobs].sort((a, b) => a.created_at - b.created_at)
  const [selected, setSelected] = useState<null | string>(null)
  const selectedIndex = tasks.findIndex(job => job.task_id === selected)

  return (
    <div className="spqr-cmd" data-slot="spqr_command">
      <section className="spqr-cmd-bots">
        <h4>Bots</h4>
        <div className="spqr-cmd-grid">
          {agents.map(agent => (
            <button
              className="spqr-cmd-bot"
              data-off={!agent.enabled || undefined}
              key={agent.id}
              onClick={() => host.navigate('/bridge')}
              title={agent.description}
              type="button"
            >
              <span className="spqr-cmd-avatar">{agent.id.charAt(0).toUpperCase()}</span>
              <span className="truncate">{agent.id}</span>
            </button>
          ))}
          {agents.length === 0 && <p className="spqr-cmd-empty">{error || 'No bots yet'}</p>}
        </div>
      </section>

      <section className="spqr-cmd-workflow">
        <h4>Workflow</h4>
        <WorkflowMini
          label={selectedIndex >= 0 ? `Task ${roman(selectedIndex + 1)}` : undefined}
          taskId={selected}
        />
      </section>

      <section className="spqr-cmd-bottom">
        <div>
          <h4>Tasks</h4>
          <div className="spqr-cmd-scroll">
            {tasks.map((job, i) => (
              <button
                className="spqr-cmd-task"
                data-selected={job.task_id === selected || undefined}
                data-state={job.state}
                key={job.task_id}
                onClick={() => setSelected(current => (current === job.task_id ? null : job.task_id))}
                title={`${job.agent_id} · ${job.state}`}
                type="button"
              >
                <b>{roman(i + 1)}</b>
                <span className="truncate" data-spqr-arabic="">
                  {job.task}
                </span>
              </button>
            ))}
            {tasks.length === 0 && <p className="spqr-cmd-empty">No tasks</p>}
          </div>
        </div>
        <div>
          <h4 title={root}>Files</h4>
          <div className="spqr-cmd-scroll">
            {readDir && files.map(entry => <FileNode depth={0} entry={entry} key={entry.path} readDir={readDir} />)}
            {files.length === 0 && <p className="spqr-cmd-empty">Empty</p>}
          </div>
        </div>
      </section>
    </div>
  )
}
