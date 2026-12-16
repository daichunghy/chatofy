# PR Body Template

Use this template when creating or updating PRs via `gh pr create` / `gh pr edit`.

Render **headings and prose** in the writing language resolved in
`ship-workflow.md` Step 12. Keep the PR **title** as English conventional commits.

## Template (English headings — localize when language ≠ en)

```markdown
## End-to-end work summary
<facts from task/issue/plan → implement → verify → review → ship>
<mark inferences explicitly; omit steps that did not run>

## Change outline
<the smallest picture of the change's shape, from Step 5b (`merge-risk.md`):
UI → component tree with the state each component owns; backend → call tree
from the entry point to its side effects; refactor → file tree; an edited
existing shape → a `diff` block; Mermaid only when a tree cannot carry it;
or "None: <reason>" for a trivial change>

## Subagent delegation
<when the repository's or the user's instructions forbid AI references in PRs,
keep this heading (the PR body contract requires it) with only "Not listed:
repository attribution policy." and describe independent reviews under
Completion evidence without naming a model, agent or tool>
- Count: <N>
- <role>: <task> — <status> — <result>
<or "None.">

## Technical decisions
- <decision> — <rationale/evidence>
<or "None.">

## Deviations from plan
- <deviation> — <why> — <impact>
<or "No plan." / "No deviations.">

## Completion evidence
- Acceptance: <criterion> → <evidence>
- Tests: <command/result or "skipped: reason">
- Review: <outcome>
- CI: <status or "pending">
- UI screenshots: <before and after links or "N/A (non-UI)" or "Unavailable: reason">
- Changes: <git diff --stat summary>

## Merge risk
Rating: <low|medium|high>
- Alignment: <clear|watch|risk> — <verdict>; gaps: [path:line](link)
- Impact: <clear|watch|risk> — <verdict>; gaps: [path:line](link)
- Verification: <clear|watch|risk> — <verdict>; gaps: [path:line](link)
- Rollback cost: <clear|watch|risk> — <verdict>; gaps: [path:line](link); incident: <steps>
- Error detection: <clear|watch|risk> — <verdict>; gaps: [path:line](link)
<or "Not assessed: --skip-risk" / "Not assessed: <reason>">

## Checklist
- [x] <completed item>
- [ ] <incomplete/skipped item> — reason: <why>

## Human actions required
<None or concrete human follow-ups>

## Linked Issues
- Closes #XX — <issue title>
- Relates to #YY — <issue title>
<or "No linked issues.">

## Ship Mode
- Mode: <official|beta>
- Target: <target-branch>
- Writing language: <tag> (source: <source>; fallback: <reason or none>)
```

## Vietnamese heading map (`language: vi`)

| English | Vietnamese |
|---------|------------|
| End-to-end work summary | Tóm tắt công việc end-to-end |
| Change outline | Phác thảo thay đổi |
| Subagent delegation | Ủy thác subagent |
| Technical decisions | Quyết định kỹ thuật |
| Deviations from plan | Lệch so với plan |
| Completion evidence | Bằng chứng hoàn thành |
| Merge risk | Rủi ro merge |
| Checklist | Checklist |
| Human actions required | Việc cần người xử lý |
| Linked Issues | Issues liên quan |
| Ship Mode | Chế độ ship |

## Notes

- Evidence-backed only: use `None` / `Not run` / `Unavailable` instead of inventing narrative
- Preserve `Closes #N` keywords exactly
- UI/UX PRs need real before and after screenshots or an explicit unavailable reason
- In `## Merge risk`, keep these tokens in English in every language, so
  `pr-body-contract.cjs` and reviewers can read them: `Rating:`, `low`,
  `medium`, `high`, the five criterion labels, `clear`, `watch`, `risk`,
  `gaps:`, `incident:` and `Not assessed:`; localize only the explanations
- Link each gap to the pushed commit, not the branch:
  `https://github.com/<owner>/<repo>/blob/<pushed-sha>/<path>#L<n>`; never
  print numeric scores or weights
- With a high rating or a proposed split, add the reason under
  "Human actions required"; the rating informs the merge, it does not block it
