---
name: ak-hyperframes
description: "Wrap the HeyGen HyperFrames CLI to render short social videos, launch clips and motion graphics from HTML compositions, including catalog blocks, key-frame review and share links."
when_to_use: "Invoke for HTML-first video; remotion is the React-based alternative."
category: media
keywords: [video, hyperframes, heygen, html, vertical, social, motion-graphics, catalog, captions]
license: Proprietary
argument-hint: "[composition or command]"
metadata:
  author: agentkit
  version: "1.2.0"
---

# ak-hyperframes

Wrap HeyGen's [`hyperframes`](https://github.com/heygen-com/hyperframes) CLI
for HTML-first programmatic video generation. This skill is docs+wrap only —
no vendored HeyGen source, no copied HeyGen agent skills. Every command below
runs the published npm package through `npx`, pinned to a known-good version.

## When to use

- Short vertical/social videos (1080×1920, 9:16) rendered from HTML/CSS.
- Product-launch clips, promo loops, motion graphics authored as HTML
  composition rather than React components or timeline editors.
- Any task where the composition source of truth is HTML markup with
  `data-composition-id` / `data-start` timing attributes (see
  [references/composition-basics.md](references/composition-basics.md)).
- Reusing a ready-made block (transition, overlay, title, caption style,
  chart, map, 3D move) from the ~450-entry catalog instead of hand-building it.

Not a fit for React-first compositions, frame-accurate interpolation curves,
or Remotion's audio/caption ecosystem — see also the installed remotion skill
for that alternative (React-based programmatic video). Not a fit for pure
FFmpeg/ImageMagick encode-only tasks — see also the ak-media-processing skill.

## Prerequisites

- Node.js **22.19+** (the package declares `engines.node >=22.19.0`)
- FFmpeg and FFprobe on `PATH`; headless Chrome (`hyperframes browser ensure`)
- Optional: HeyGen credentials (`HEYGEN_API_KEY` or `hyperframes auth login`)
  for cloud rendering and share links; local rendering works without them.

Run the bundled verifier before starting any render work:

```bash
node scripts/verify-prereqs.mjs
# or, for machine-readable output:
node scripts/verify-prereqs.mjs --json
```

See [references/env-and-deps.md](references/env-and-deps.md) for install
instructions per platform and the pinned-version verification note.

## Version and render route

`references/render-workflow.md` owns the pinned CLI invocation/version. Use that pin for
reproducibility; it is not a claim of latest availability. A mismatch requires reporting
installed versus expected version and resolving the invocation, not silently upgrading.
Load that reference for init/edit/preview/lint/check/snapshot/render. Always pass `check`
(which reruns lint) before render because render depends on valid composition attributes.
Reuse successful prerequisite diagnostics until the environment changes, and stop only
preview processes started for this task.

## Composition contract

HyperFrames compositions are plain HTML files. The root carries
`data-composition-id`, `data-start="0"`, `data-width`, `data-height`, and
usually `data-duration`; each timed clip carries `id`, `data-start`,
`data-duration`, and `data-track-index`. See
[references/composition-basics.md](references/composition-basics.md) for the
full attribute reference and a complete vertical 1080×1920 example.

Animation is seekable: register a paused timeline on
`window.__timelines[<composition-id>]` (GSAP, CSS, Lottie, Three.js, Anime.js,
WAAPI or a custom adapter all work). The renderer seeks each frame and encodes
with FFmpeg, so the same input always produces the same video.

## Distribution routes

Pick the lightest route that fits the task; all of them share the same
composition files.

| Route | Command | Use when |
| --- | --- | --- |
| CLI (default here) | `npx -y hyperframes@<pin> …` | local rendering, CI, agents |
| CLI skills | `npx -y hyperframes@<pin> skills update` | deeper HyperFrames expertise needed |
| External skill registry | `npx skills add heygen-com/hyperframes` | non-CLI agent setups (reads skills.sh, can lag `main`) |
| Claude Code plugin | `claude plugin marketplace add heygen-com/hyperframes` | plugin-managed install/updates in Claude Code |
| MCP connector | HyperFrames by HeyGen connector | chat-only clients, no local install |
| Studio desktop app | hyperframes.studio/studio/download | humans editing visually (free plan) |

## Reference material

- [references/heygen-skills.md](references/heygen-skills.md) — the 9 HeyGen
  agent skills this wrapper defers to instead of re-implementing (6 core + 3
  on demand); install them using the pinned command in the render-workflow
  reference when deeper HyperFrames-specific expertise (whole films, captions,
  style sampling, registry blocks, reverse-engineering a video) is needed.
- [references/composition-basics.md](references/composition-basics.md) — HTML
  composition attribute contract with a full vertical-preset example.
- [references/render-workflow.md](references/render-workflow.md) — the full
  `init → edit → preview → lint/check → snapshot → render` flow with every
  pinned invocation, plus catalog, share, cloud and distributed render.
- [references/env-and-deps.md](references/env-and-deps.md) — Node 22.19+/FFmpeg/
  FFprobe/Chrome and HeyGen credential setup per platform.

## Troubleshooting

| Symptom | Action |
| --- | --- |
| `command not found: ffmpeg` | Run `node scripts/verify-prereqs.mjs` for the exact remediation for your platform. |
| `Unsupported engine` / odd runtime errors on Node 22.x | The floor is 22.19.0; check `node --version` and upgrade. |
| `npx hyperframes` reports an unknown flag | The pinned version in the render-workflow reference may be behind upstream; run the pinned CLI with `--help` to confirm current flags before updating the pin. |
| `render` fails with a blank/short MP4 | Run `check` first; most render failures are malformed `data-start`/`data-duration`/`data-composition-id` attributes or a missing timeline registration caught by lint/check. |
| Render looks wrong but check passes | Capture stills with `snapshot --at` / `snapshot --review` and inspect frames before re-rendering the whole clip. |
| Remote/cloud render needed | Configure HeyGen credentials per [references/env-and-deps.md](references/env-and-deps.md), then use `hyperframes cloud render` (a separate top-level command, not a `render` flag) — see [references/render-workflow.md](references/render-workflow.md). For self-hosted distributed renders use the separate `lambda` (AWS) or `cloudrun` (GCP) commands. |

## See also

- The installed remotion skill (`ak-remotion`) — React-based programmatic
  video generation; use it when the composition is naturally a React
  component tree rather than HTML markup.
- [references/nexu-html-video-alternative.md](references/nexu-html-video-alternative.md)
  — the `nexu-io/html-video` template/Studio CLI, an alternative HTML-to-MP4
  engine; use it only when its template catalog or an existing install fits
  the request better than a HyperFrames composition.
- The ak-motion-graphics skill — router across all in-repo video/motion
  skills plus external motion-skills packs.
