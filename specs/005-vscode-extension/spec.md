# Feature Specification: VS Code Extension (Phase 5)

**Feature Branch**: `005-vscode-extension`  
**Created**: 2026-05-27  
**Status**: Draft  
**Input**: User description: "A VS Code extension that drives the autonomous agent visibly inside the user's real editor: pick an employee in a sidebar, start a task, watch the agent open and fill in files in real editor tabs, see command output in a VS Code terminal, approve gated actions in-editor. Thin client over the existing backend."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Drive the agent from a VS Code sidebar (Priority: P1)

The user installs the extension, opens VS Code, clicks the Talent Core icon in the Activity Bar,
picks an AI employee, enters a task, clicks **Start**. A status indicator and an event timeline
appear in the sidebar; the agent's run is fully visible inside VS Code without leaving it.

**Why this priority**: This is the phase's reason for existing — running the agent natively inside
the editor, not in a separate browser tab. Without it the extension delivers nothing.

**Independent Test**: With the backend running, click the sidebar icon, pick an employee, submit a
task, and confirm the run starts and the timeline populates in the sidebar until completion.

**Acceptance Scenarios**:

1. **Given** the extension is installed and the backend is reachable, **When** the user opens the
   Talent Core sidebar, **Then** they see a start form with employee picker, task input, optional
   limits + auto-approve + model picker, and a list of recent runs to reopen.
2. **Given** a filled start form, **When** the user clicks Start, **Then** a run begins and the
   sidebar switches to a live view with a status indicator and an ordered event timeline (the same
   event types the web Run Console shows).
3. **Given** a finished or in-progress run, **When** the user reopens it from the sidebar, **Then**
   the timeline reconstructs end to end from the stored event log.

---

### User Story 2 - Watch files open and "type" inside the real editor (Priority: P1)

When the agent writes a file, VS Code opens that file in a real editor tab and its content reveals
progressively — as if the agent is typing — so the user watches the code appear in the editor they
already use. Switching tabs interrupts the animation; the file's on-disk content (and the displayed
end state) always equals what the agent actually wrote.

**Why this priority**: This is the "Cursor-like" wow moment — the editor itself becomes the demo.
Equal-priority with Story 1.

**Independent Test**: Start a run that writes a file; confirm an editor tab opens for it, the content
reveals progressively, and after completion the on-disk content exactly matches the agent's write.

**Acceptance Scenarios**:

1. **Given** a run in progress, **When** the agent writes a file, **Then** VS Code opens that file in
   an editor tab and brings it to focus.
2. **Given** the file is open, **When** its content is being revealed, **Then** it animates
   progressively rather than appearing all at once.
3. **Given** an animation is mid-reveal, **When** the user switches to a different tab, **Then** the
   animation stops and the file shows its current (complete) state.
4. **Given** the agent has finished writing, **When** the run ends, **Then** every written file's
   on-disk content is exactly what the agent wrote — the animation never alters real content.

---

### User Story 3 - See command output stream into VS Code (Priority: P1)

When the agent runs a command, VS Code surfaces the command and its output in a dedicated terminal or
output channel that scrolls live, so the user reads stdout/stderr in the same place they'd read their
own.

**Why this priority**: Closes the gap between "agent ran something" and "I can see what happened" in
the editor. Equal-priority — together US1+US2+US3 are the editor experience.

**Independent Test**: Start a run that invokes a command; confirm the command and its output appear in
a Talent Core terminal/output channel inside VS Code, with exit code on completion.

**Acceptance Scenarios**:

1. **Given** the agent dispatches a command, **When** it runs, **Then** the command line and its
   output stream into a dedicated VS Code terminal/output channel labeled for Talent Core.
2. **Given** the command finishes, **When** the result returns, **Then** the channel shows the exit
   code (and stderr clearly if it failed).
3. **Given** multiple commands in one run, **When** they run sequentially, **Then** the channel keeps
   a readable, ordered history of all of them.

---

### User Story 4 - Approve gated actions in-editor (Priority: P1)

When the agent proposes a gated action (package install, file delete, network, push, etc.), VS Code
shows an in-editor approval prompt with Approve / Reject; the run stays paused until the user
decides. Auto-approve mode (selected at start) skips the prompt.

**Why this priority**: Human-in-the-loop is the safety guarantee; without it the editor surface
cannot host the agent (constitution Principle III).

**Independent Test**: Run a task that triggers a gated action; confirm the prompt appears in VS Code,
the run is paused, and Approve/Reject resumes or drops it.

**Acceptance Scenarios**:

1. **Given** a gated action is proposed, **When** the prompt shows, **Then** the run status is
   awaiting-approval and the action does NOT execute until the user decides.
2. **Given** the prompt, **When** the user clicks Approve, **Then** the action proceeds and the
   timeline records the decision.
3. **Given** the prompt, **When** the user clicks Reject, **Then** the action is dropped and the
   timeline records the rejection.
4. **Given** the run was started with auto-approve, **When** a gated action arises, **Then** no
   prompt appears and the timeline shows it was pre-authorized.

---

### User Story 5 - Final result & reopen (Priority: P2)

When a run ends, the sidebar shows a clear final result (outcome, stop reason, files changed). The
user can later reopen a finished run from the recent-runs list and re-watch its timeline (without
re-running the agent).

**Why this priority**: Closes the loop; depends on US1 working. Important but not required for the
first demo.

**Independent Test**: Complete a run; confirm the result view appears with outcome/reason/files;
reopen the run by id and confirm the timeline replays from storage.

**Acceptance Scenarios**:

1. **Given** a run finishes, **When** the result event arrives, **Then** the sidebar shows outcome,
   stop reason, and the list of files the agent changed.
2. **Given** a finished run, **When** the user clicks it in the recent-runs list, **Then** the
   sidebar reconstructs the full ordered timeline and final result from the stored event log.

---

### Edge Cases

- **Backend not running**: starting fails with a clear "backend unreachable" message — the extension
  never silently spins. A retry / start-backend hint is shown.
- **Run already in progress**: starting a second run is refused with a clear message offering to view
  the active run.
- **No workspace folder open**: the extension still works in the sidebar; written files open by
  absolute path in editor tabs (no implicit workspace mutation).
- **Stream interruption**: if the live event stream drops, the sidebar shows a reconnecting state and
  resumes without dupes/gaps (same `seq` rule as the web console).
- **File the agent writes is open and dirty in the editor**: the extension reflects the on-disk
  content via VS Code's normal reload prompt; it never overwrites unsaved user edits.
- **Animation mid-write tab switch**: switching tabs immediately stops the typing reveal; current
  on-disk content is shown.
- **Long commands / lots of output**: the output channel must remain responsive (no main-thread freeze)
  and not lose the final exit code.
- **Closed sidebar mid-run**: the run continues on the backend; reopening the sidebar replays from
  storage.
- **Unsupported VS Code version**: the extension refuses to activate with a clear message.

## Requirements *(mandatory)*

### Functional Requirements

**Sidebar & run lifecycle (US1, US5)**

- **FR-001**: The extension MUST provide an Activity Bar entry that opens a Talent Core sidebar.
- **FR-002**: The sidebar MUST present a start form with employee picker (from the existing roster),
  task input, optional limits, an auto-approve toggle, and a model picker.
- **FR-003**: On Start, the extension MUST initiate a run via the backend and switch the sidebar to a
  live view with run status and an ordered timeline of run events (thought / tool_call / tool_result /
  approval_request / approval_decision / status / limit / refusal / error / result).
- **FR-004**: The extension MUST let the user reopen a finished run; on reopen, the full ordered
  timeline and final result MUST reconstruct from the stored event log.
- **FR-005**: The extension MUST handle a transient stream interruption by reconnecting without
  losing or duplicating events (gap-free resume).

**Editor file driving (US2)**

- **FR-006**: When the agent writes a file, the extension MUST open that file in a real editor tab in
  VS Code and bring it to focus.
- **FR-007**: The file's content MUST appear progressively (typing/reveal animation) rather than all
  at once.
- **FR-008**: The animation MUST be interruptible — switching tabs immediately ends it and shows the
  file's current full content.
- **FR-009**: The extension MUST NEVER write files itself; it only opens what the agent wrote. The
  final on-disk content of every written file MUST be exactly what the agent wrote.
- **FR-010**: If the file is open with unsaved user edits, the extension MUST NOT overwrite them; it
  MUST defer to VS Code's normal "file changed on disk" behavior.

**Command output (US3)**

- **FR-011**: Each `run_command` action and its output (stdout/stderr) MUST be displayed in a
  dedicated VS Code terminal or output channel labeled for Talent Core.
- **FR-012**: The channel MUST show the command line, then its streaming output, then the exit code
  on completion; multiple commands within a run MUST appear in order.

**Approvals (US4)**

- **FR-013**: When the agent proposes a gated action, the extension MUST present an in-editor prompt
  with Approve / Reject; the run MUST stay paused until the user decides (or pre-authorization
  applies).
- **FR-014**: An approve/reject decision MUST be sent through the backend's existing approvals
  endpoint; the extension MUST NOT bypass this gate or execute the action itself.
- **FR-015**: In auto-approve mode, no prompt MUST appear; the timeline MUST clearly show actions
  were pre-authorized.

**Constraints**

- **FR-016**: The extension MUST require no backend changes; it consumes the existing endpoints only.
  Any capability gap MUST be documented, not patched by editing the backend.
- **FR-017**: The extension MUST connect only to a local backend (default `http://localhost:8787`),
  configurable; no other network endpoints.
- **FR-018**: All failure conditions (backend unreachable, unknown run, run-already-active, missing
  workspace) MUST surface a clear in-editor message — never an indefinite spinner.

### Key Entities *(include if feature involves data)*

- **Run (existing)**: A backend-managed agent run; the extension is a view of it.
- **Sidebar Run State (view model)**: Selected employee, task, limits, model, auto-approve, current
  run id, status, accumulated timeline events, pending approval, final result.
- **Editor File Driver (view model)**: For each `write_file` event — the file path, the target
  content from the event (animation source), and whether an animation is currently playing in its
  editor.
- **Command Channel (view model)**: The ordered list of commands in this run with their outputs and
  exit codes, displayed in a Talent Core output channel/terminal.
- **Pending Approval (view model)**: A gated action awaiting an Approve/Reject decision (callId,
  action description, reason).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A user can go from clicking the sidebar icon to a running, visibly-streaming task
  inside VS Code in under 60 seconds, without leaving the editor.
- **SC-002**: For 100% of `write_file` events during a run, an editor tab opens for that file and a
  progressive reveal plays within a few seconds of the event.
- **SC-003**: For 100% of written files, the on-disk content after the run exactly matches the
  agent's written content (the animation never alters it).
- **SC-004**: For 100% of `run_command` events, the command line, output, and exit code appear in
  the Talent Core terminal/output channel.
- **SC-005**: For 100% of gated actions (without auto-approve), an in-editor approval prompt appears
  and the run does NOT proceed until the user decides.
- **SC-006**: 100% of run-event streams that drop and reconnect resume without duplicate or missing
  events (gap-free by seq).
- **SC-007**: Every error condition surfaces a clear in-editor message within a few seconds — never
  an indefinite spinner.
- **SC-008**: A user can reopen a finished run from the sidebar and see the full ordered timeline
  and final result reconstructed from the stored log.

## Assumptions

- The Phase 1-4 backend is running and reachable on localhost; the extension is purely a client.
- The user has a current/supported VS Code version installed; older versions are refused with a clear
  message.
- The existing roster of AI employees is the source of selectable personas.
- A single local user; one run at a time, matching the backend.
- Local install via `.vsix` is sufficient; Marketplace publishing is out of scope.

## Out of Scope (this phase)

- Editing files in the extension UI (the agent is the only writer).
- Native IDE driving for Xcode, Android Studio, JetBrains.
- Multi-agent / parallel runs.
- Publishing to the VS Code Marketplace.
- Replacing the web Run Console — both coexist.
- Authentication, multi-user, cloud persistence.
