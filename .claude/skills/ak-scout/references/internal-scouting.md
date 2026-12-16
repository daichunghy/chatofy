# Internal Scouting with Explore Subagents

Use Explore subagents when the search spans several independent domains and
every condition in the Delegation Gate below holds.

## Delegation Gate

Do not spawn Explore only because this reference says to use Explore. Spawn
Explore only when:
- The user explicitly asked for subagents, delegation, or parallel agent work.
- The active runtime exposes a delegate_agent capability.
- Each subagent has a distinct scope and useful work to do.

If any condition is false, scout in the main agent with `search_files`,
`read_file`, and `run_shell`.

## How It Works

Spawn multiple `Explore` subagents through the runtime's `delegate_agent`
capability to search codebase segments in parallel.

## Runtime Tool Mapping

### Claude Code

Use the native delegate call:

```text
delegate_agent capability(subagent_type="Explore", prompt="<prompt>", description="<short scope>")
```

### Codex Desktop

Explore may be a deferred tool. If `multi_agent_v1` tools are not visible, first
call `tool_search` for multi-agent spawn tools. Then call:

```text
multi_agent_v1.spawn_agent(
  agent_type="Explore",
  message="<prompt>"
)
```

Do not set a model override. The Explore role owns its runtime model
configuration. Close completed agents after collecting results so they do not
consume concurrency slots.

## Prompt Template

```
Quickly scout {DIRECTORY} for files related to: {USER_PROMPT}

Instructions:
- Search for relevant files matching the task
- Use `search_files` capability for file discovery
- List files with brief descriptions
- Stay inside {DIRECTORY}; report any part you did not cover

Report format:
## Found Files
- `path/file.ext` - description

## Patterns
- Key patterns observed
```

## Spawning Strategy

Split along the repository's own boundaries (packages, apps, or top-level
domains), sized so each scope fits one subagent's context window.

### Parallel Execution
- Spawn all agents in a single assistant turn when the runtime supports parallel tool calls
- Each agent gets distinct directory scope
- No overlap between agents

## Stalled Agents

Don't block on a stalled agent and don't restart it. Aggregate what returned
and list the uncovered scopes in the report.

## Reading File Content

When reading file content, chunk it rather than loading whole large files, so the scout stays well inside the context window.

### Step 1: Get Line Counts
```bash
wc -l path/to/file1.ts path/to/file2.ts path/to/file3.ts
```

### Step 2: Calculate Chunks
- **Target:** ~500 lines per chunk (safe for most files)

**Chunking formula:**
```
chunks = ceil(total_lines / 500)
lines_per_chunk = ceil(total_lines / chunks)
```

### Step 3: Read Chunks

**Small files (<500 lines each):**
Use `read_file` directly or `run_shell` with `sed`/`cat` for test-controlled
paths.

**Large file (>500 lines) - use sed for ranges:**
Use `run_shell` with `sed -n` ranges in the main agent. Delegate chunk reading
only when the user explicitly requested parallel delegation and the runtime has
an appropriate worker role.

### Chunking Decision Tree
```
File < 500 lines     → Read entire file
File 500-1500 lines  → Split into 2-3 chunks
File > 1500 lines    → Split into ceil(lines/500) chunks
```

Spawn all in a single assistant turn only when the user authorized delegation.

## Result Aggregation

Combine results from all agents:
1. Deduplicate file paths
2. Merge descriptions
3. Note uncovered scopes
4. List unresolved questions
