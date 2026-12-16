# Skill Domain Routing

Route domain work from the runtime's live installed-skill catalog. Kit
composition can replace an entire skill set, so a copied command inventory in
this shared rule is never authoritative.

Match the user's primary intent to an installed skill whose description covers
it, and read that skill's complete instructions before acting. If no installed
skill matches, continue under `primary-workflow.md` with native capabilities;
never recommend or invoke an absent skill.

- Pick one primary skill per distinct intent; add a secondary skill only when
  the task genuinely crosses domains.
- Treat installed skill metadata as the availability and routing authority.
  Never infer availability from another kit, an earlier session, or this file.

A semantic shadow comparison of this routing runs only on explicit user opt-in;
then follow `references/semantic-routing-shadow.md` in the `ak-agentkit` skill.
