---
name: ak-copywriting
description: "Write conversion copy with headline templates, email patterns, landing page structures, CTA optimization, a CRO checklist and style extraction. Not for long-form website articles; those belong to the Marketing kit's SEO skill."
when_to_use: "Invoke for high-converting copy or a style from assets/writing-styles/."
category: marketing
keywords: [copy, headlines, email, landing-page]
license: Proprietary
argument-hint: "[copy-type] [context]"
metadata:
  author: agentkit
  version: "1.1.0"
---

# Copywriting

Resolve the deliverable, audience, purpose and accepted brand voice from the brief. Ask only
for a missing decision that would change the copy. Load the relevant reference group below:
landing/CTA, email, headlines, social, or style extraction. Formulas are optional structures,
not authority to override voice. A restrained brand rejecting urgency gets calm concrete copy,
not invented scarcity to satisfy PAS/AIDA.

Ground product, performance, numerical and testimonial claims in supplied evidence or cited
sources. Do not invent customer proof. Preserve uncertainty and distinguish proposed claims.
Deliver copy in the requested format/path, checking audience fit, factual support and CTA.
Use existing output conventions; no Engineer-only organization skill is required.

For a page that needs both search and conversion work, split it: search structure (title, meta,
headings, schema) belongs to the Marketing kit's SEO skill, while headline, CTA and persuasion
copy stay here, checked against the CRO checklist.

Style extraction from documents, images and video (`scripts/extract-writing-styles.py`) runs through multix and needs `GEMINI_API_KEY`, set as the `ak-ai-multimodal` skill's `.env.example` describes. Check whether it is set without printing it, and prefer the `ak secrets` vault (see the `ak-vault` skill).

## References

| File | Purpose |
|------|---------|
| `references/writing-styles.md` | 30 writing styles quick reference |
| `references/copy-formulas.md` | AIDA, PAS, BAB, 4Ps, FAB formulas |
| `references/headline-templates.md` | Headline patterns & templates |
| `references/email-copy.md` | Email copy patterns |
| `references/landing-page-copy.md` | Landing page structure |
| `references/cta-patterns.md` | CTA optimization |
| `references/cro-checklist.md` | 25 conversion checks for copy and page review |
| `references/power-words.md` | Power words by emotion |
| `references/social-media-copy.md` | Platform-specific copy |
| `scripts/extract-writing-styles.py` | Extract styles from multi-format files |
| `templates/copy-brief.md` | Creative brief template |
