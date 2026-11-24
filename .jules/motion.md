# Motion Journal

## [11-23-26] Button transition-all → specific properties + press feedback

**Learning:** The base Button component used `transition-all duration-100` which animates unintended properties off-GPU (performance finding per AUDIT.md §5). It also lacked press feedback (`:active { transform: scale(0.97) }`) which is a feedback gap per AUDIT.md §3 and find-animation-opportunities.

**Action:** Replaced `transition-all` with explicit `transition-[transform,background-color,border-color,opacity,box-shadow] duration-100 ease-[cubic-bezier(0.23,1,0.32,1)]` and added `active:scale-[0.97]` for press feedback. Added shared easing tokens (`--ease-out`, `--ease-in-out`, `--ease-drawer`) to styles.css for consistency across the codebase.

## [11-23-26] Easing tokens added to styles.css

**Learning:** The codebase had multiple hand-typed cubic-bezier values (e.g., `cubic-bezier(0.22, 1, 0.36, 1)`, `cubic-bezier(0.32, 0.72, 0, 1)`) that nearly matched the AUDIT.md canonical values. Per AUDIT.md §7, curves should live as shared tokens.

**Action:** Added `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)`, `--ease-in-out: cubic-bezier(0.77, 0, 0.175, 1)`, `--ease-drawer: cubic-bezier(0.32, 0.72, 0, 1)` to :root in styles.css. Future motion work should reference these tokens.