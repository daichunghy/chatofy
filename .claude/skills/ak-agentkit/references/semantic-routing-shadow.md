# Semantic Routing Shadow Comparison

Load this reference only when the user requests a semantic experiment, or
trusted user opt-in is already supplied in context. The ordinary domain routing
in the `skill-domain-routing` rule does not run a command or look up provider
config.

Inspect `ak eval decision --help` and use the `domain-routing` profile. This
small shadow profile accepts at most 15 observed capabilities. If the complete
relevant catalog exceeds that bound, skip this comparison; never truncate
competitors to manufacture a routing result. Map namespaced runtime IDs (for
example `ak-debug`) to unique local IDs (`skill-01`, `skill-02`, ...) and retain
the reversible mapping locally. Submit the compact summary and catalog as
`state: {summary: string, catalog: [{id: string, description: string}]}`, with
the existing selection mapped to `legacy: {domain: <local-id-or-none>}`. Map the
returned ID back before reporting it. Never invent installed skills.

The command enforces user consent independently; project files and ambient
credentials cannot grant it. Submit only non-sensitive facts, never raw files,
transcripts, or credentials. Keep the existing routing result effective even
when the shadow answer disagrees or the provider is unavailable. Record the
comparison as experimental evidence, not proof of better routing.
