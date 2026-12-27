import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, test } from 'vitest'

import { fileDiffVsHead, repoStatus, reviewCommit, reviewDiff, reviewList, reviewRevert, reviewStage } from './git-review-ops'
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
  await listWorktrees(repo, 'git')
  await reviewRevert(repo, 'a.txt', 'git')
  assert.equal(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8'), 'one\n')
  await reviewStage(repo, 'new.md', 'git')
  await reviewCommit(repo, 'add new', false, 'git')
  assert.match(git(repo, 'log', '-1', '--format=%s'), /add new/)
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
