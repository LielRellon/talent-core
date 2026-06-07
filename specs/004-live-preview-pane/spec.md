# Feature Specification: Live Preview Pane (Phase 4)

**Feature Branch**: `004-live-preview-pane`  
**Created**: 2026-05-27  
**Status**: Draft  
**Input**: User description: "A live preview pane for the Run Console — launch the agent-built web app from its workspace in a sandboxed container on a mapped localhost port, show it in an iframe, stream logs, refresh on change, stop cleanly. Human-gated start, bounded lifetime, no orphaned containers."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Launch and view the agent's app live (Priority: P1)

After the agent builds a web app in its workspace, the user clicks **Preview**. The system starts the
app from the workspace and shows it running in an embedded frame beside the timeline/files. The user
interacts with the real running page.

**Why this priority**: This is the phase's headline — seeing the thing the agent built actually run,
not just its source. Without it there is no preview feature.

**Independent Test**: Have a run produce a tiny web server (or static page), click Preview, and
confirm the running app renders in the embedded frame and responds to interaction.

**Acceptance Scenarios**:

1. **Given** a run whose workspace contains a startable web app, **When** the user clicks Preview,
   **Then** the system starts the app and, once it is serving, shows it in the embedded frame with a
   running status and the address/port it is served on.
2. **Given** the preview is running, **When** the user interacts with the page in the frame, **Then**
   it behaves like the real app (requests are served by the running app).
3. **Given** the workspace has a recognizable start command, **When** the user opens Preview, **Then**
   that command is pre-filled/used; **When** it does not, **Then** the user is told and can enter a
   command to run.

---

### User Story 2 - Start is explicit, safe, and bounded (Priority: P1)

Starting a long-running server is a deliberate, human-initiated, sandboxed action. It never starts on
its own, runs isolated from the host, exposes only its one preview port on localhost, and is bounded
by a lifetime so it cannot linger forever.

**Why this priority**: Running an arbitrary long-lived process is the riskiest capability in the
product; the safety guarantees are a precondition for shipping it at all (constitution Principle I).

**Independent Test**: Confirm the preview only starts on an explicit user click; that it runs isolated
(no host access beyond the workspace, only the one localhost port); and that it self-stops at the
configured lifetime.

**Acceptance Scenarios**:

1. **Given** any run, **When** no one clicks Preview, **Then** no preview process is ever started
   (the agent cannot start it; it is a human-gated action).
2. **Given** a running preview, **When** inspected, **Then** it runs inside the same isolation as the
   agent's commands (a container bound to the workspace), with only a single localhost-bound port
   exposed and no host filesystem access beyond the workspace.
3. **Given** a preview has run for its maximum allowed lifetime (or idle timeout), **When** the limit
   is reached, **Then** the preview is stopped automatically and the user is informed.
4. **Given** secrets exist in the host environment (e.g. API keys), **When** the preview runs, **Then**
   none of those secrets are present in the preview environment.

---

### User Story 3 - Stop cleanly, no orphans (Priority: P1)

The user can stop the preview at any time, and the system guarantees the underlying process/container
is fully torn down — on explicit Stop, when the run ends, and when the backend itself shuts down.

**Why this priority**: A preview that cannot be reliably killed leaks resources and ports and
undermines the bounded-autonomy guarantee. Equal-priority safety with Story 2.

**Independent Test**: Start a preview, then (a) click Stop, (b) end/!start another run, and (c)
shut down the backend — in each case confirm no preview process/container remains and the port is free.

**Acceptance Scenarios**:

1. **Given** a running preview, **When** the user clicks Stop, **Then** the process/container is
   terminated, the port is freed, and the status shows stopped.
2. **Given** a running preview, **When** the backend process shuts down, **Then** the preview
   container is not left running (no orphan).
3. **Given** a stopped preview, **When** the user starts a new preview, **Then** it reuses or cleanly
   allocates a port without conflict.

---

### User Story 4 - See status, logs, and refresh (Priority: P2)

The user sees the preview's lifecycle status (starting / running / stopped / failed), can read its
output logs (to diagnose a failed or misbehaving start), and can refresh the embedded view to pick up
changes the agent made.

**Why this priority**: Makes the preview usable and debuggable, but the core value (Stories 1-3) works
without rich logs/refresh; this layers on top.

**Independent Test**: Start a preview that fails (bad command) and confirm a failed status with logs
explaining why; start one that succeeds, change a file, and confirm a refresh shows the change.

**Acceptance Scenarios**:

1. **Given** a preview is starting, **When** the user watches the status, **Then** it transitions
   through starting → running (or → failed) with clear labeling.
2. **Given** a preview failed to start, **When** the user views logs, **Then** the captured output
   explains the failure.
3. **Given** a running preview and a changed file, **When** the app hot-reloads or the user clicks
   refresh, **Then** the embedded view reflects the current app.

---

### Edge Cases

- **No start command found**: workspace has no recognizable start script → UI explains and offers a
  command input; nothing starts until the user provides/confirms one.
- **Command never serves**: a start command that runs but never listens on a port → the start times
  out into a `failed` status with logs, not an indefinite "starting".
- **Port already in use**: the system allocates a free port or reports the conflict clearly.
- **Preview already running**: starting a second preview while one runs either replaces it (after a
  clean stop) or is refused with a clear message — never two at once.
- **App crashes after starting**: status moves to `failed`/`stopped` with logs; the frame shows a
  clear "preview stopped" state, not a broken page forever.
- **Run/workspace gone**: attempting to preview a run whose workspace no longer exists is refused with
  a clear message.
- **Backend restart with a preview running**: on shutdown the preview is torn down; on next start there
  is no orphaned container and the port is free.
- **Slow start**: a long-but-legitimate startup shows a "starting" state with progress/logs rather
  than failing prematurely (within the start timeout).

## Requirements *(mandatory)*

### Functional Requirements

**Launching & viewing (Stories 1, 4)**

- **FR-001**: The system MUST let the user start a preview of a given run's workspace from the Run
  Console with an explicit action (a Start/Preview control).
- **FR-002**: The system MUST detect a reasonable start command from the workspace when one exists,
  and MUST let the user view/override it or supply one when none is detected.
- **FR-003**: Once the app is serving, the system MUST display it in an embedded frame within the Run
  Console and show the address/port it is served on.
- **FR-004**: The user MUST be able to interact with the running app inside the embedded frame.
- **FR-005**: The system MUST provide a way to refresh the embedded view to reflect current files, and
  SHOULD reflect changes automatically when the running app supports live reload.

**Safety & isolation (Story 2)**

- **FR-006**: The preview MUST run inside the same class of isolation as the agent's commands (a
  container bound to the run's workspace), never directly on the host.
- **FR-007**: The preview MUST expose only a single preview port, bound to localhost; it MUST NOT make
  the workspace or host reachable in any other way.
- **FR-008**: The preview container MUST NOT have host filesystem access beyond the run's workspace.
- **FR-009**: Starting a preview MUST be human-initiated only; the agent MUST NOT be able to start a
  preview (it is a gated, outward-facing action).
- **FR-010**: Host secrets (e.g. the reasoning-provider API key) MUST NOT be present in the preview
  environment.

**Bounded lifetime & teardown (Stories 2, 3)**

- **FR-011**: Each preview MUST have a bounded maximum lifetime (and/or idle timeout); on reaching it,
  the preview MUST be stopped automatically and the user informed.
- **FR-012**: The user MUST be able to stop a running preview, after which its process/container is
  terminated and its port freed.
- **FR-013**: The system MUST guarantee no orphaned preview process/container remains after Stop, after
  the run ends, or after the backend shuts down.
- **FR-014**: At most one preview MUST exist at a time.

**Status & logs (Story 4)**

- **FR-015**: The system MUST expose the preview's status: starting, running (with address/port),
  stopped, or failed.
- **FR-016**: The system MUST capture and make available the preview's output logs, sufficient to
  diagnose a failed or misbehaving start.
- **FR-017**: A start command that runs but never serves MUST resolve to a `failed` status within a
  bounded start timeout, with logs — not an indefinite "starting" state.

**Errors (all)**

- **FR-018**: All failure conditions (no start command, command fails, never serves, port conflict,
  missing workspace, already running) MUST surface a clear message/status, never an indefinite
  loading state.

### Key Entities *(include if feature involves data)*

- **Preview**: A running instance serving one run's workspace app. Has a status (starting/running/
  stopped/failed), the start command used, the allocated port/address, captured logs, a start time,
  and a bounded lifetime. At most one exists at a time.
- **Workspace (existing)**: The run's isolated directory; the source the preview serves and the
  boundary for its isolation.
- **Start Command**: The command used to launch the app — detected from the workspace or supplied by
  the user.
- **Preview Log**: The captured output stream of the preview process, shown to the user.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: For a typical small web app, the user goes from clicking Preview to an interactive
  running app in the embedded frame in under ~15 seconds (excluding any dependency install).
- **SC-002**: 100% of previews start ONLY from an explicit human action; the agent can never start one.
- **SC-003**: A running preview exposes exactly one localhost-bound port and no other host access; this
  holds in 100% of previews.
- **SC-004**: 0 orphaned preview processes/containers remain after Stop, run-end, or backend shutdown,
  across all tested cases.
- **SC-005**: 100% of previews are subject to a bounded lifetime and are stopped at/under it.
- **SC-006**: Host secrets never appear in the preview environment (verified: the reasoning-provider
  key is absent inside the preview) in 100% of previews.
- **SC-007**: A start command that never serves resolves to `failed` with logs within the start
  timeout in 100% of such cases (no infinite "starting").
- **SC-008**: Every error condition shows a clear message/status within a few seconds rather than an
  indefinite spinner.

## Assumptions

- Phases 1-3 (agent runtime, Run Console, file viewer) exist and work as delivered; this extends them.
- The host can run an isolated container that publishes a localhost port (the same container mechanism
  used for the agent's commands).
- Previews target web apps that serve over HTTP; non-web apps are out of scope this phase.
- A single local user; one run and one preview at a time.
- The workspace is available on the host while previewing (worktrees are retained); if absent the UI
  explains it.
- Dependency installation, if needed, is handled within the workspace/start flow (e.g. the agent
  already installed deps, or the start command does) — not a separate concern of this spec.

## Out of Scope (this phase)

- Editing files from the preview or opening a full terminal into the container.
- Multiple simultaneous previews / multi-agent.
- VS Code extension / native IDE driving.
- Public or remote exposure of the preview (localhost only).
- Previewing non-web (mobile/desktop) apps.
- Authentication, multi-user, cloud hosting.
