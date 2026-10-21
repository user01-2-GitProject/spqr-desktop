# SPQR Desktop

This branch is Hermes Agent (Nous Research, MIT) with SPQR additions.

- Everything SPQR adds lives in `apps/desktop/src/plugins/spqr/`. Don't edit Hermes files unless a plugin can't do the job.
- Run the desktop app: `npm install` at the repo root, then `cd apps/desktop && npm run dev`.
- Update from Hermes:

  ```bash
  git remote add upstream https://github.com/NousResearch/hermes-agent.git   # once
  git fetch upstream && git merge upstream/main
  ```
