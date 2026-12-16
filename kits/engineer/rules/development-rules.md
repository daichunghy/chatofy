# Development Rules

Use this file when editing code, tests, scripts, or configuration, and when writing
project files or reports.

## Baseline

- Follow project docs in `docs/` and existing local patterns.
- Apply KISS and DRY. Deliver the full requested scope — do not trim, defer, or
  simplify away features the user explicitly asked for. Add nothing beyond the
  request. When the user passes `--yagni`, additionally apply YAGNI (You Aren't
  Gonna Need It): challenge and cut any scope not needed for the stated outcome.
- Implement real behavior. Do not add fake data, mocks, or temporary shortcuts just to satisfy a check.
- Keep changes scoped to the request and the affected contracts.
- Use descriptive kebab-case file names for new files when the repo has no stronger convention.
- Split code only when it reduces real complexity or matches existing module boundaries.

## Quality Gates

- Run the narrowest useful test first, then broaden when shared behavior or public contracts changed.
- Do not hide failing tests, lint, type, build, or syntax errors.
- Preserve public contracts unless the change intentionally updates them and the user accepted that scope.
- Keep commits focused and use conventional commit format without AI references.
- Never commit secrets, dotenv files, tokens, private keys, database credentials, or personal data.

## Tooling

- Use `gh` for GitHub operations when needed.
- Use current docs only when the API/tooling may have changed.
- Use relevant skills by reading their descriptions first, then opening only the needed `SKILL.md`.
- Use `/ak-preview` only when a visual explanation will materially help the user understand the change.

## Files and reports

- Create new markdown files only in the project's plans and docs directories, which the
  session context names, unless the user asks for another place, so plans and reports
  stay where the project and its tools look for them.
- When a skill's script fails, report the failure; fix skill code only when the task
  authorizes it, because skill files are shared and an unasked edit changes other work.
- Back up before any database schema or data change (migration, drop, bulk update), so
  the change can be undone.
- Lead reports with the outcome. Keep them short by choosing what to include, not by
  compressing the writing into fragments, abbreviations, or arrow chains; write
  complete sentences, and list unresolved questions at the end.
