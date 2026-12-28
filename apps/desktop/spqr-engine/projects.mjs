import fs from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'

const MAX_NAME = 200
const MAX_PATH = 4096
const MAX_FOLDERS = 32

function now() {
  return Date.now() / 1000
}

function plainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const proto = Object.getPrototypeOf(value)
  if (proto !== Object.prototype && proto !== null) return null
  return value
}

function cleanName(value, fallback = 'Project') {
  const name = typeof value === 'string' ? value.trim().slice(0, MAX_NAME) : ''
  return name || fallback
}

function cleanPathInput(value) {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > MAX_PATH) return null
  if (trimmed.includes('\0')) return null
  if (!path.isAbsolute(trimmed)) return null
  return path.resolve(trimmed)
}

function realDir(value) {
  const resolved = cleanPathInput(value)
  if (!resolved) return null
  let real
  try {
    real = fs.realpathSync(resolved)
  } catch {
    return null
  }
  let stat
  try {
    stat = fs.statSync(real)
  } catch {
    return null
  }
  if (!stat.isDirectory()) return null
  return real
}

function slugify(name) {
  const slug = String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
  return slug || 'project'
}

function projectId() {
  return `p_${randomBytes(6).toString('hex')}`
}

function folderRecord(dir, { label = null, isPrimary = false, addedAt = now() } = {}) {
  return {
    path: dir,
    label: typeof label === 'string' && label.trim() ? label.trim().slice(0, MAX_NAME) : null,
    is_primary: Boolean(isPrimary),
    added_at: addedAt
  }
}

function normalizeStoredProject(raw) {
  const obj = plainObject(raw)
  if (!obj || typeof obj.id !== 'string' || !obj.id) return null
  const folders = Array.isArray(obj.folders)
    ? obj.folders
        .map(f => {
          const o = plainObject(f)
          if (!o) return null
          const abs = cleanPathInput(o.path)
          if (!abs) return null
          const dir = realDir(abs) || abs
          return folderRecord(dir, { label: o.label, isPrimary: o.is_primary, addedAt: o.added_at })
        })
        .filter(Boolean)
    : []
  const seen = new Set()
  const deduped = []
  for (const f of folders) {
    if (seen.has(f.path)) continue
    seen.add(f.path)
    deduped.push(f)
  }
  const primary = cleanPathInput(obj.primary_path)
  const primaryReal = primary ? (realDir(primary) || primary) : null
  const primaryPath = primaryReal && deduped.some(f => f.path === primaryReal) ? primaryReal : deduped[0]?.path ?? null
  for (const f of deduped) f.is_primary = f.path === primaryPath
  return {
    id: obj.id,
    slug: typeof obj.slug === 'string' && obj.slug ? obj.slug.slice(0, 80) : slugify(obj.name),
    name: cleanName(obj.name, 'Project'),
    description: typeof obj.description === 'string' ? obj.description.slice(0, 2000) : null,
    icon: typeof obj.icon === 'string' && obj.icon ? obj.icon.slice(0, 200) : null,
    color: typeof obj.color === 'string' && obj.color ? obj.color.slice(0, 50) : null,
    board_slug: typeof obj.board_slug === 'string' && obj.board_slug ? obj.board_slug.slice(0, 200) : null,
    primary_path: primaryPath,
    archived: Boolean(obj.archived),
    created_at: Number.isFinite(obj.created_at) ? obj.created_at : now(),
    folders: deduped
  }
}

function pathExistsAsDir(dir) {
  try {
    return fs.statSync(dir).isDirectory()
  } catch {
    return false
  }
}

/** `refusal` says why a folder may not be a project, or null when it may. */
export function createProjectStore(file, refusal = () => null) {
  let data = { version: 1, active_id: null, projects: [] }

  const folderProblem = dir => (pathExistsAsDir(dir) ? refusal(dir) : 'missing')

  // The rule is asked again each time, so a folder that is gone or not allowed keeps its project and
  // chats, and works again as soon as the reason is gone.
  function projectPayload(project) {
    const usable = project.folders.filter(f => !folderProblem(f.path))
    const primary = usable.length === 0 || usable.some(f => f.path === project.primary_path)
      ? project.primary_path
      : usable[0].path
    return {
      ...project,
      unusable: usable.length ? null : folderProblem(primary),
      primary_path: primary,
      folders: project.folders.map(f => ({ ...f, is_primary: f.path === primary }))
    }
  }

  function load() {
    let raw
    try {
      raw = fs.readFileSync(file, 'utf8')
    } catch {
      return
    }
    try {
      const parsed = JSON.parse(raw)
      const obj = plainObject(parsed)
      if (!obj || obj.version !== 1 || !Array.isArray(obj.projects)) throw new Error('bad format')
      const projects = obj.projects.map(normalizeStoredProject).filter(Boolean)
      const activeId = typeof obj.active_id === 'string' && projects.some(p => p.id === obj.active_id) ? obj.active_id : null
      data = { version: 1, active_id: activeId, projects }
    } catch {
      try {
        fs.renameSync(file, `${file}.corrupt-${Date.now()}`)
      } catch {
        // ignore
      }
      data = { version: 1, active_id: null, projects: [] }
    }
  }

  function save() {
    const tmp = `${file}.tmp-${process.pid}`
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 })
    fs.renameSync(tmp, file)
  }

  function listPayload() {
    return { projects: data.projects.map(projectPayload), active_id: activeId() }
  }

  function get(id) {
    return data.projects.find(p => p.id === id) || null
  }

  function ensureUsableFolder(dir, exceptId = null) {
    const reason = refusal(dir)
    if (reason) throw new Error(reason)
    for (const p of data.projects) {
      if (exceptId && p.id === exceptId) continue
      if (p.folders.some(f => f.path === dir)) {
        throw new Error('This folder is already in a project')
      }
    }
  }

  function addProject(input = {}) {
    const name = cleanName(input.name, 'Project')
    const rawFolders = Array.isArray(input.folders) ? input.folders : []
    const primaryRaw = input.primary_path ?? input.primaryPath ?? rawFolders[0]
    const dirs = []
    for (const entry of rawFolders.slice(0, MAX_FOLDERS)) {
      const dir = realDir(entry)
      if (!dir) throw new Error('Project folder must be an existing directory')
      if (!dirs.includes(dir)) {
        ensureUsableFolder(dir)
        dirs.push(dir)
      }
    }
    if (dirs.length === 0 && primaryRaw != null) {
      const dir = realDir(primaryRaw)
      if (!dir) throw new Error('Project folder must be an existing directory')
      ensureUsableFolder(dir)
      dirs.push(dir)
    }
    if (dirs.length === 0) throw new Error('A project needs at least one folder')

    const primary = realDir(primaryRaw)
    const primaryPath = primary && dirs.includes(primary) ? primary : dirs[0]
    const project = {
      id: projectId(),
      slug: typeof input.slug === 'string' && input.slug.trim() ? slugify(input.slug) : slugify(name),
      name,
      description: typeof input.description === 'string' ? input.description.slice(0, 2000) : null,
      icon: typeof input.icon === 'string' && input.icon ? input.icon.slice(0, 200) : null,
      color: typeof input.color === 'string' && input.color ? input.color.slice(0, 50) : null,
      board_slug: typeof input.board_slug === 'string' && input.board_slug ? input.board_slug.slice(0, 200) : null,
      primary_path: primaryPath,
      archived: false,
      created_at: now(),
      folders: dirs.map(dir => folderRecord(dir, { isPrimary: dir === primaryPath }))
    }
    data.projects.push(project)
    if (input.use) data.active_id = project.id
    save()
    return projectPayload(project)
  }

  function updateProject(id, patch = {}) {
    const project = get(id)
    if (!project) throw new Error('Unknown project')
    if (typeof patch.name === 'string') project.name = cleanName(patch.name, project.name)
    if (Object.prototype.hasOwnProperty.call(patch, 'description')) {
      project.description = typeof patch.description === 'string' && patch.description ? patch.description.slice(0, 2000) : null
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'icon')) {
      project.icon = typeof patch.icon === 'string' && patch.icon ? patch.icon.slice(0, 200) : null
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'color')) {
      project.color = typeof patch.color === 'string' && patch.color ? patch.color.slice(0, 50) : null
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'board_slug') || Object.prototype.hasOwnProperty.call(patch, 'boardSlug')) {
      const v = patch.board_slug ?? patch.boardSlug
      project.board_slug = typeof v === 'string' && v ? v.slice(0, 200) : null
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'archived')) project.archived = Boolean(patch.archived)
    save()
    return projectPayload(project)
  }

  function addFolder(id, input = {}) {
    const project = get(id)
    if (!project) throw new Error('Unknown project')
    const dir = realDir(input.path)
    if (!dir) throw new Error('Project folder must be an existing directory')
    if (project.folders.some(f => f.path === dir)) return projectPayload(project)
    ensureUsableFolder(dir, id)
    if (project.folders.length >= MAX_FOLDERS) throw new Error('Too many folders')
    const isPrimary = Boolean(input.is_primary ?? input.isPrimary)
    if (isPrimary) {
      for (const f of project.folders) f.is_primary = false
      project.primary_path = dir
    }
    project.folders.push(folderRecord(dir, { label: input.label, isPrimary }))
    if (!project.primary_path) project.primary_path = dir
    save()
    return projectPayload(project)
  }

  function deleteProject(id) {
    const before = data.projects.length
    data.projects = data.projects.filter(p => p.id !== id)
    if (data.projects.length === before) throw new Error('Unknown project')
    if (data.active_id === id) data.active_id = null
    save()
    return listPayload()
  }

  function setActive(id) {
    if (id === null || id === undefined || id === '') {
      data.active_id = null
      save()
      return { active_id: null }
    }
    if (typeof id !== 'string' || !get(id)) throw new Error('Unknown project')
    data.active_id = id
    save()
    return { active_id: activeId() }
  }

  function resolvePathForChat(cwd) {
    const dir = typeof cwd === 'string' ? realDir(cwd) || cleanPathInput(cwd) : null
    if (!dir) return null
    let best = null
    for (const project of data.projects) {
      for (const folder of project.folders) {
        if (dir === folder.path || dir.startsWith(folder.path + path.sep)) {
          if (!best || folder.path.length > best.folder.path.length) best = { project, folder }
        }
      }
    }
    return best
  }

  // `folder` is set when the path itself, through links too, is a folder of the project that can be used.
  function ownerOf(cwd) {
    const owner = resolvePathForChat(cwd)
    if (!owner) return { project: null, folder: null }
    const dir = owner.folder.path
    return { project: projectPayload(owner.project), folder: realDir(cwd) === dir && !folderProblem(dir) ? dir : null }
  }

  function activeProject() {
    const active = data.active_id ? get(data.active_id) : null
    const payload = active && projectPayload(active)
    return payload && !payload.unusable ? payload : null
  }

  function activeId() {
    return activeProject()?.id ?? null
  }

  load()
  return {
    file,
    load,
    save,
    list: listPayload,
    get: id => {
      const p = get(id)
      return p ? projectPayload(p) : null
    },
    activeId,
    activeProject,
    create: addProject,
    update: updateProject,
    addFolder,
    delete: deleteProject,
    setActive,
    ownerOf,
    resolvePathForChat
  }
}
