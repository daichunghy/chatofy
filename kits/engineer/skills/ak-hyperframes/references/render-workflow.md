# Render workflow

This reference owns the reproducibility pin `hyperframes@0.10.11` (verified as of
2026-12-04 via `npm view hyperframes version`, which reported `0.10.11` with
`engines.node >=22.19.0`). Update this pin and the version markers in the other
references in one commit when bumping.

Upstream moves fast (12 releases between 2026-11-29 and 2026-12-03 alone). Every
command below is the published CLI at that pin; run `--help` on the pinned CLI
before relying on any flag this file does not show.

## 1. Init

Scaffold a new composition project from a named preset:

```bash
npx -y hyperframes@0.10.11 init my-composition --resolution portrait --non-interactive
```

`--resolution` accepts named presets: `landscape` (1920×1080), `portrait`
(1080×1920), `landscape-4k` (3840×2160), `portrait-4k` (2160×3840), `square`
(1080×1080), `square-4k` (2160×2160) — plus the `4k` / `1080p` aliases. Without
`--resolution`, `init` keeps the chosen example's own dimensions.

Other supported flags: `-e/--example <id>` (e.g. `blank`, `warm-grain`),
`--video clip.mp4` (start from existing footage, transcoded to a browser-playable
copy), `--audio track.mp3`, `--tailwind`, `--skip-skills` (do not install the
HyperFrames agent skills into the project), and `--non-interactive` for agents
and CI. `--template` is the old name of `--example`.

## 2. Edit HTML

Edit the generated composition HTML directly. See
[references/composition-basics.md](composition-basics.md) for the root and
clip attribute contract and timeline registration. No build step is required —
HyperFrames renders the HTML as-is.

Prefer a catalog block over hand-building a named visual (see section 8).

## 3. Preview

Serve the composition in Studio with a scrubbable timeline:

```bash
npx -y hyperframes@0.10.11 preview my-composition
```

Open the printed local URL. Use the timeline scrubber to check that
`data-start`/`data-duration` values produce the intended sequencing before
spending render time. In a non-interactive shell `preview` starts in the
background; `--status` shows it and `--stop` stops the preview for that project
(`--foreground` keeps it attached). Stop only previews started for this task.

## 4. Lint, check, snapshot

Lint for fast feedback while editing, then run `check` as the final gate:

```bash
npx -y hyperframes@0.10.11 lint my-composition
npx -y hyperframes@0.10.11 check my-composition
```

`check` reruns lint, then loads the composition in a browser to audit runtime
errors, failed requests, layout overlap and contrast. Useful flags:
`--strict` (also fail on warnings), `--json` (single agent-readable envelope),
`--snapshots` (persist the contrast frames it audited), `--prepare-media` (build
the browser-playable media copies only, then exit). `validate`, `inspect` and
`layout` remain available as narrower/deprecated entry points; prefer `check`.

Inspect frames without rendering:

```bash
npx -y hyperframes@0.10.11 snapshot my-composition --at 1.5,4.3,8.1
npx -y hyperframes@0.10.11 snapshot my-composition --review
```

`snapshot` with no arguments captures 5 key frames; `--frames N` changes the
count, `--at` takes exact seconds, `--review` captures the full review set (each
scene, each beat, every cut), `--against ref.mp4` compares frames to a reference
clip, `--angle iso` views a 3D stage isometrically, and `--zoom` crops into an
element (`--zoom '#headline'` or `--zoom x,y,w,h --zoom-scale 2`). Fix every
reported error before proceeding.

## 5. Render

Render the composition to MP4:

```bash
npx -y hyperframes@0.10.11 render my-composition --strict \
  --output ./assets/videos/my-composition.mp4
```

`--strict` fails the render on lint errors (default output: `renders/<name>.mp4`).
Use `-c/--composition <file>` to render a file other than `index.html`.

Output and performance flags verified at this pin:

| Flag | Effect |
| --- | --- |
| `-o/--output <path>` | output file (or directory for sequences) |
| `--format mp4\|mov\|webm\|gif\|png-sequence\|hls` | container/codec; `mov` (ProRes) and `webm` keep alpha for overlays |
| `--fps <n>` | frame rate (e.g. `60`) |
| `--quality <draft\|standard\|high>` | encoder quality preset |
| `--resolution <preset>` | override composition dimensions |
| `--workers <n>` | parallel render workers |
| `--docker` | deterministic render inside the Docker image |
| `--no-browser-gpu` | opt out of GPU-backed browser capture |
| `--frames-cache-dir <dir>` | reuse captured frames across runs |
| `--variables '<json>'` / `--variables-file <path>` | template variables |
| `--batch <rows.json>` | one render per row, `{name}` substituted in `--output` |
| `--gif-loop <n>`, `--lint-verbose` | GIF loop count, verbose lint output |

Verify the output the same way as any other rendered video artifact:

```bash
ffprobe -v error -show_streams -show_format -of json ./assets/videos/my-composition.mp4
```

The render is not proven complete until `ffprobe` reports a nonzero duration
and the expected width/height.

## 6. Optional: remote/cloud render

With HeyGen credentials configured (see
[references/env-and-deps.md](env-and-deps.md)), cloud rendering is a
**separate top-level command**, not a `render` flag — `render` has no
`--engine`/cloud option:

```bash
npx -y hyperframes@0.10.11 cloud render my-composition --dry-run
npx -y hyperframes@0.10.11 cloud render my-composition \
  --output ./assets/videos/my-composition.mp4
```

`--dry-run` builds and inspects the upload zip without authenticating. Useful
flags: `--quality draft|standard|high`, `--resolution 1080p|4k` (4k is billed at
1.5x), `--aspect-ratio 16:9|9:16|1:1` (auto-detected from the HTML when omitted),
`--fps`, `--variables`, `--composition`, `--callback-url` with `--no-wait` for
async runs, and `--asset-id` to re-render an already-uploaded zip. `cloud list` /
`cloud get` / `cloud delete` manage prior cloud renders; a timed-out render can be
resumed with `cloud get <render_id>` instead of re-uploading.

For distributed self-hosted rendering (not HeyGen's managed cloud) use the
separate `lambda` (AWS) and `cloudrun` (GCP) top-level commands.

## 7. Share for review

Sign in once, then upload the rendered video as a review link:

```bash
npx -y hyperframes@0.10.11 auth login
npx -y hyperframes@0.10.11 share --public
```

`share` opens the result to anyone with the link; without audience flags it
prompts. `--update` adds the current video as a new version, `--status [--json]`
reads the existing share without uploading, and `--manage` opens web settings.
Five free projects per workspace; rendering locally still needs no account.

## 8. Catalog blocks

About 450 ready-made blocks and components install as editable source into the
project:

```bash
npx -y hyperframes@0.10.11 add flash-through-white
npx -y hyperframes@0.10.11 add instagram-follow
npx -y hyperframes@0.10.11 add data-chart
```

`add <id>` targets the current project (`--dir <path>` for another one) and
copies the block to the clipboard by default (`--no-clipboard` for CI/headless).
Group names install a whole family (`add captions`, `add html-in-canvas`).
Browse with `catalog` (or hyperframes.heygen.com/catalog) before building any
named visual by hand.

## 9. Agent skills

```bash
npx -y hyperframes@0.10.11 skills          # install the full published set
npx -y hyperframes@0.10.11 skills update   # refresh the core set from the CLI's tag
npx -y hyperframes@0.10.11 skills check --json
```

See [references/heygen-skills.md](heygen-skills.md) for what each skill covers.
`init` installs the core set only when missing and never overwrites an installed
skill; run installs from the video project's own directory.

## 10. Diagnostics and housekeeping

```bash
npx -y hyperframes@0.10.11 doctor --json    # every dependency (always exits 0; gate on .ok)
npx -y hyperframes@0.10.11 info             # project/composition summary
npx -y hyperframes@0.10.11 history          # project render history
npx -y hyperframes@0.10.11 upgrade          # bump the project's pinned CLI
npx -y hyperframes@0.10.11 clean            # clear caches/artifacts
```
