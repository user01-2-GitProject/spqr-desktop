import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, test, vi } from 'vitest'

import { fileDiffVsHead, repoStatus, reviewCommit, reviewCommitContext, reviewDiff, reviewList, reviewRevert, reviewStage, reviewUnstage, reviewUntracked } from './git-review-ops'
import { listWorktrees, switchBranch } from './git-worktree-ops'

let root: string
let repo: string
let fired: string
const saved = process.env.GIT_CONFIG_GLOBAL

const git = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' })
const traps = () => fs.readdirSync(fired)

function trap(name: string) {
  const file = path.join(root, `trap-${name}`)

  fs.writeFileSync(file, `#!/bin/sh\ntouch "${fired}/${name}"\ncat 2>/dev/null\nexit 0\n`, { mode: 0o755 })

  return file
}

function makeRepo(dir: string) {
  fs.mkdirSync(dir, { recursive: true })
  git(dir, 'init', '-q', '-b', 'main')
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n')
  git(dir, 'add', '.')
  git(dir, 'commit', '-qm', 'init')
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'spqr-git-'))
  repo = path.join(root, 'repo')
  fired = path.join(root, 'fired')
  fs.mkdirSync(fired)
  process.env.GIT_CONFIG_GLOBAL = path.join(root, 'global')
  fs.writeFileSync(process.env.GIT_CONFIG_GLOBAL, '[user]\nname=t\nemail=t@example.invalid\n[protocol "file"]\nallow=always\n')
  makeRepo(repo)
})

afterEach(() => {
  if (saved === undefined) {
    delete process.env.GIT_CONFIG_GLOBAL
  } else {
    process.env.GIT_CONFIG_GLOBAL = saved
  }

  fs.rmSync(root, { recursive: true, force: true })
})

test.skipIf(process.platform === 'win32')('reading, undoing and committing never run commands set by the project', async () => {
  const sub = path.join(root, 'sub')

  makeRepo(sub)
  git(repo, 'submodule', '--quiet', 'add', sub, 'sub')
  git(repo, 'commit', '-qm', 'sub')
  git(repo, 'branch', 'other')
  git(repo, 'config', 'core.fsmonitor', trap('fsmonitor'))
  git(repo, 'config', 'diff.external', trap('external'))
  git(repo, 'config', 'diff.x.textconv', trap('textconv'))
  git(repo, 'config', 'diff.y.command', trap('command'))
  git(path.join(repo, 'sub'), 'config', 'core.fsmonitor', trap('submodule'))
  git(path.join(repo, 'sub'), 'config', 'filter.s.clean', trap('submodule-clean'))
  git(path.join(repo, 'sub'), 'config', 'filter.s.smudge', trap('submodule-smudge'))
  fs.writeFileSync(path.join(sub, '../sub-attributes'), '*.txt filter=s\n')
  fs.copyFileSync(path.join(root, 'sub-attributes'), path.join(repo, '.git/modules/sub/info/attributes'))
  git(repo, 'config', 'submodule.sub.ignore', 'none')
  git(repo, 'config', '--file', '.gitmodules', 'submodule.sub.ignore', 'none')
  git(repo, 'config', 'submodule.recurse', 'true')
  fs.writeFileSync(path.join(repo, '.git/info/attributes'), '*.txt diff=x\n*.md diff=y\n')

  for (const hook of ['pre-commit', 'post-checkout', 'post-index-change', 'commit-msg', 'post-commit']) {
    fs.copyFileSync(trap(hook), path.join(repo, '.git/hooks', hook))
  }

  fs.writeFileSync(path.join(repo, 'a.txt'), 'two\n')
  fs.writeFileSync(path.join(repo, 'new.md'), 'new\n')
  fs.writeFileSync(path.join(repo, 'sub/a.txt'), 'two\n')

  assert.equal((await repoStatus(repo, 'git'))?.branch, 'main')
  assert.ok((await reviewList(repo, 'uncommitted', null, 'git')).files.some(file => file.path === 'a.txt'))
  assert.match(await reviewDiff(repo, 'a.txt', 'uncommitted', null, false, 'git'), /-one\n\+two/)
  assert.match(await reviewDiff(repo, 'new.md', 'uncommitted', null, false, 'git'), /\+new/)
  assert.match(await fileDiffVsHead(repo, 'a.txt', 'git'), /\+two/)
  await reviewCommitContext(repo, 'git')
  await listWorktrees(repo, 'git')
  await reviewRevert(repo, 'a.txt', 'git')
  assert.equal(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8'), 'one\n')
  await reviewStage(repo, null, 'git')
  await reviewUnstage(repo, null, 'git')
  await reviewCommit(repo, 'add new', false, 'git')
  assert.match(git(repo, 'log', '-1', '--format=%s'), /add new/)
  assert.equal(git(repo, 'show', 'HEAD:new.md'), 'new\n')
  await switchBranch(repo, 'other', 'git')
  assert.deepEqual(traps(), [])
})

test.skipIf(process.platform === 'win32')('project filters never run, and writes are refused instead of storing wrong bytes', async () => {
  git(repo, 'config', 'filter.odd name.clean', trap('clean'))
  git(repo, 'config', 'filter.odd name.smudge', trap('smudge'))
  fs.writeFileSync(path.join(repo, '.git/info/attributes'), '*.txt filter=odd\n')
  fs.writeFileSync(path.join(repo, 'a.txt'), 'two\n')

  assert.match(await reviewDiff(repo, 'a.txt', 'uncommitted', null, false, 'git'), /\+two/)
  await assert.rejects(reviewRevert(repo, 'a.txt', 'git'), /its own git filters/)
  await assert.rejects(reviewStage(repo, null, 'git'), /its own git filters/)
  await assert.rejects(reviewCommit(repo, 'x', false, 'git'), /its own git filters/)
  assert.equal(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8'), 'two\n')
  assert.deepEqual(traps(), [])
})

test.skipIf(process.platform === 'win32')("the user's own filters and hooks keep working", async () => {
  const hooks = path.join(root, 'hooks')

  fs.mkdirSync(hooks)
  fs.copyFileSync(trap('own-hook'), path.join(hooks, 'pre-commit'))
  git(repo, 'config', '--global', 'core.hooksPath', hooks)
  git(repo, 'config', '--global', 'filter.up.clean', 'tr a-z A-Z')
  git(repo, 'config', 'filter.up.clean', trap('hijack'))
  fs.writeFileSync(path.join(repo, '.git/info/attributes'), '*.txt filter=up\n')
  fs.writeFileSync(path.join(repo, 'a.txt'), 'two\n')

  await reviewCommit(repo, 'x', false, 'git')
  assert.equal(git(repo, 'show', 'HEAD:a.txt'), 'TWO\n')
  assert.deepEqual(traps(), ['own-hook'])
})

test.skipIf(process.platform === 'win32')('a filter from an included file or without a name does not slip through', async () => {
  const included = path.join(root, 'included')

  fs.writeFileSync(included, `[filter "inc"]\nclean = ${trap('included')}\n`)
  git(repo, 'config', 'include.path', included)
  fs.writeFileSync(path.join(repo, '.git/info/attributes'), '*.txt filter=inc\n')
  fs.writeFileSync(path.join(repo, 'a.txt'), 'two\n')
  assert.match(await reviewDiff(repo, 'a.txt', 'uncommitted', null, false, 'git'), /\+two/)

  fs.appendFileSync(path.join(repo, '.git/config'), `[filter ""]\nclean = ${trap('unnamed')}\n`)
  fs.writeFileSync(path.join(repo, '.git/info/attributes'), '*.txt filter=\n')
  assert.equal(await repoStatus(repo, 'git'), null)
  assert.equal(await reviewDiff(repo, 'a.txt', 'uncommitted', null, false, 'git'), '')
  await assert.rejects(reviewRevert(repo, 'a.txt', 'git'), /filter without a name/)
  assert.deepEqual(traps(), [])
})

test.skipIf(process.platform === 'win32')('a missing object in a partial clone is not fetched with the project ssh command', async () => {
  const blob = git(repo, 'rev-parse', 'HEAD:a.txt').trim()

  git(repo, 'config', 'core.repositoryformatversion', '1')
  git(repo, 'config', 'extensions.partialClone', 'origin')
  git(repo, 'config', 'remote.origin.url', 'ssh://example.invalid/x')
  git(repo, 'config', 'remote.origin.promisor', 'true')
  git(repo, 'config', 'core.sshCommand', trap('ssh'))
  fs.writeFileSync(path.join(repo, 'a.txt'), 'two\n')
  fs.rmSync(path.join(repo, '.git/objects', blob.slice(0, 2), blob.slice(2)), { force: true })

  await repoStatus(repo, 'git')
  await reviewDiff(repo, 'a.txt', 'uncommitted', null, false, 'git')
  await assert.rejects(reviewRevert(repo, 'a.txt', 'git'), /not on this computer/)
  assert.equal(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8'), 'two\n')
  assert.deepEqual(traps(), [])
})

test.skipIf(process.platform === 'win32')('Hermes keeps running the hooks of a project it trusts', async () => {
  vi.resetModules()

  const { trustProjectGitConfig } = await import('./git-trusted-config')
  const ops = await import('./git-review-ops')

  trustProjectGitConfig()
  fs.copyFileSync(trap('project-hook'), path.join(repo, '.git/hooks/pre-commit'))
  fs.writeFileSync(path.join(repo, 'a.txt'), 'two\n')
  await ops.reviewCommit(repo, 'x', false, 'git')
  assert.deepEqual(traps(), ['project-hook'])
})

test('undoing never deletes a new file that was not named in the confirmation', async () => {
  const write = (name: string, text = 'mine') => {
    fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true })
    fs.writeFileSync(path.join(repo, name), text)
  }

  const has = (name: string) => fs.existsSync(path.join(repo, name))

  write('.gitignore', 'ignored.txt\n')
  write('b.txt', 'committed')
  git(repo, 'add', '.')
  git(repo, 'commit', '-qm', 'more')

  for (const name of ['ignored.txt', 'new.txt', 'made/one.txt', 'made/two.txt', '*.txt', 'a.txt', 'b.txt']) {
    write(name)
  }

  assert.deepEqual((await reviewUntracked(repo, null, 'git')).files.sort(), ['*.txt', 'made/one.txt', 'made/two.txt', 'new.txt'])
  assert.deepEqual((await reviewUntracked(repo, 'made/', 'git')).files.sort(), ['made/one.txt', 'made/two.txt'])
  assert.deepEqual((await reviewUntracked(repo, 'a.txt', 'git')).files, [])

  await reviewRevert(repo, 'new.txt', 'git')
  assert.ok(has('new.txt'))
  await reviewRevert(repo, '*.txt', 'git', ['*.txt'])
  assert.ok(!has('*.txt') && has('new.txt'))
  assert.equal(fs.readFileSync(path.join(repo, 'b.txt'), 'utf8'), 'mine')

  await reviewRevert(repo, null, 'git')
  assert.equal(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8'), 'one\n')
  assert.ok(has('new.txt') && has('made/one.txt') && has('made/two.txt'))

  await reviewRevert(repo, null, 'git', ['made/one.txt', 'ignored.txt', 'a.txt', '../fired'])
  assert.ok(!has('made/one.txt'))
  assert.ok(has('made/two.txt') && has('new.txt') && has('ignored.txt') && has('a.txt') && fs.existsSync(fired))
})
