# HeyGen HyperFrames agent skills

<!-- verified: 2026-12-04, against hyperframes@0.10.11 skills-manifest.json and README -->

HeyGen ships a family of specialized agent skills alongside the
[`hyperframes`](https://github.com/heygen-com/hyperframes) CLI, each covering
one facet of HTML-first video composition. `ak-hyperframes` does not copy or
re-implement any of them — it wraps the CLI itself and points here so the
agent can install the deeper skill set on demand.

For agents and non-interactive runs, install the core set with the CLI's own
`skills` command:

```bash
npx -y hyperframes@0.10.11 skills update
```

`skills update` installs the skills from the release tag that matches the CLI you
are running, so the skills and the CLI always agree. Use
`npx -y hyperframes@0.10.11 skills` for the full published set,
`npx -y hyperframes@0.10.11 skills update <name>` for one on-demand skill, and
`hyperframes skills check [--json]` to report whether what is installed is
current. Skills land in the shared `~/.agents/skills/` store and are mirrored to
the detected coding agents. The external picker
`npx skills add heygen-com/hyperframes` also works but resolves the skills.sh
registry blob, which can lag upstream `main` by hours.

As of `0.10.11` upstream publishes **9 skills** — 6 core, 3 on demand
(`skills-manifest.json` lists exactly these):

| Set | Skill | Covers |
| --- | --- | --- |
| Core | `hyperframes` | Read first for any "make/edit/animate/render a video" request. Holds the render contract and the work loop, and routes to the references for format, motion, look, captions, whole films, storyboards. |
| Core | `hyperframes-cli` | The CLI by job — scaffold, check, look at frames, edit the timeline, preview, render locally or in the cloud, share, project history — plus reading its JSON and recovering from build or render failures. |
| Core | `hyperframes-registry` | The ~450 ready-made blocks/components installed as editable source: transitions, overlays, titles, kinetic type, captions, charts, maps, 3D, camera moves. Use before hand-building any named visual; also `add` and `catalog`. |
| Core | `media-use` | Get or make any media for a video — music, SFX, images, icons, logos, voiceover, avatar and generated video, transcripts, cutouts, colour grades — with HeyGen or free local tools, and mix placed audio. |
| Core | `reverse-any-video` | Rebuild any video file as an editable HyperFrames project (motion graphics, talking heads, live action, AI footage), checked frame by frame against the original. |
| Core | `style-sampling` | Make a new episode on your topic in one of five proven styles: Collage Explainer, Finance Explainer, Animated Science Explainer, 3D Brand Explainer, 3D True Crime. |
| On demand | `figma` | Bring Figma into a video — rendered assets, brand tokens, components, storyboard frames as reconstructed motion, shaders. Triggered by a figma.com link. |
| On demand | `slideshow` | A presentation, pitch deck or interactive deck — slides, fragment reveals, branching, hotspot navigation, presenter mode with speaker notes. Output is a navigable deck, not an MP4. |
| On demand | `remotion-to-hyperframes` | Bring existing video code or footage into HyperFrames (Remotion first; also Motion Canvas, Lottie, Three.js, canvas, other tools' renders), verified frame by frame. |

Community-maintained extras live in a separate repo
([`hyperframes-community-skills`](https://github.com/heygen-com/hyperframes-community-skills)):
`camera-3d-captions`, `vox-explainer`, `p5-paint-animation`, `prod-by-claude`,
`session-story`, `day-in-my-life`, `duo`, `x-posting-license`. Review before use —
these are not part of the published 9.

This list is upstream's own to change; run `hyperframes skills check --json`
or read `skills-manifest.json` at the pinned tag before treating names or counts
here as current — update the `<!-- verified: ... -->` marker above when you do.

Once installed, each skill's `SKILL.md` auto-discovers in Claude Code and other
supported agents — consult them directly for composition-level technique rather
than duplicating their content here. Claude Code users can also install the
plugin instead of loose skills:
`claude plugin marketplace add heygen-com/hyperframes`.
