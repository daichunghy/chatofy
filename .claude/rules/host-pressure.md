# Host Pressure

Run heavy builds, tests, preflights, and installs through `ak host gate -- <cmd>`; it waits
while the machine is saturated and then runs the command unchanged. Check `ak host status` before
fanning out parallel agents or worktrees. This paces commands; it never cuts task scope.
