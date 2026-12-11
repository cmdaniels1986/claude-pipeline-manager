export type NodeStatus = 'unknown' | 'in_progress' | 'validated' | 'stale' | 'breaking'
export type NodeType = 'dataset' | 'model' | 'table' | 'source' | 'report' | 'other'
export type EdgeKind = 'lineage' | 'dependency' | 'writes' | 'reads'

export interface GraphNodeMeta {
  path?: string
  description?: string
  tags?: string[]
  /** who owns this artifact (a name/team) — human- or agent-set, searchable */
  owner?: string
  placeholder?: boolean
}

export interface GraphNode {
  id: string
  label: string
  type: NodeType
  status: NodeStatus
  statusNote?: string
  meta: GraphNodeMeta
  position: { x: number; y: number } | null
}

export interface GraphEdge {
  id: string
  source: string
  target: string
  kind: EdgeKind
}

export interface GraphEvent {
  ts: string
  termId: string | null
  tool: string
  summary: string
}

export interface GraphState {
  version: 1
  projectRoot: string
  updatedAt: string
  nodes: GraphNode[]
  edges: GraphEdge[]
  events: GraphEvent[]
}

// ---- projects (app-managed workspaces) ------------------------------------
export interface ProjectInfo {
  id: string
  name: string
  /** absolute path to this project's folder under the app's user-data dir */
  root: string
  createdAt: string
  lastOpenedAt: string
  /** when set, the goals & tasks live in <sharedTasksPath>/tasks.json in a
   *  cloud-synced folder (OneDrive/Google Drive/Dropbox) shared with a coworker,
   *  instead of the local app-data root. */
  sharedTasksPath?: string
}

export interface ProjectsState {
  projects: ProjectInfo[]
  activeId: string | null
}

// ---- usage-limit auto-resume ----------------------------------------------
export interface ResumeState {
  termId: string
  /** true while waiting for a hit usage limit to reset */
  limited: boolean
  /** epoch ms when the limit resets, or null if unknown */
  resetAt: number | null
  /** human-readable reset description, e.g. "session limit · resets 3:45pm (America/New_York)" */
  resetLabel: string | null
  /** prompts waiting to be sent, in order (drained when usage is available) */
  queue: string[]
}

// ---- goals & tasks --------------------------------------------------------
export type TaskStatus = 'todo' | 'doing' | 'done'
/** whether a whole goal has been completed */
export type GoalStatus = 'active' | 'done'

export interface Task {
  id: string
  title: string
  status: TaskStatus
  note?: string
  createdAt: string
  updatedAt: string
  /** who last touched this task — a coworker's name or "agent" (shared lists) */
  updatedBy?: string
}

export interface Goal {
  id: string
  title: string
  /** 'done' when the human/agent has marked the whole goal complete */
  status: GoalStatus
  note?: string
  tasks: Task[]
  createdAt: string
  updatedAt: string
  updatedBy?: string
}

export interface TaskEvent {
  ts: string
  /** the terminal that made the change; null = edited by the human in the UI */
  termId: string | null
  tool: string
  summary: string
  /** display name of whoever made the change (this machine's user, on a shared list) */
  by?: string
}

/** A deleted goal/task id, kept so a removal propagates across a shared file
 *  instead of the item resurrecting on the next merge. */
export interface TaskTombstone {
  id: string
  ts: string
}

export interface TasksState {
  version: 1
  projectRoot: string
  updatedAt: string
  goals: Goal[]
  events: TaskEvent[]
  removed?: TaskTombstone[]
}

/** which of a project's two lists an edit / goal belongs to */
export type TaskScope = 'mine' | 'shared'

/** the full two-list view of the active project's tasks */
export interface TasksSnapshot {
  /** private to this machine's app (My Goals) */
  mine: TasksState
  /** synced with a coworker (Shared Goals); null when no shared folder is set */
  shared: TasksState | null
  /** the shared folder, when configured */
  sharedPath: string | null
}

export interface TasksChangedPayload extends TasksSnapshot {
  event: TaskEvent | null
  /** which list the event came from */
  scope: TaskScope | null
}

/** surfaced when a cloud drive creates a "conflicted copy" beside the shared file */
export interface TasksWarning {
  projectRoot: string
  message: string
}

// ---- shared context (coworkers on the same project) -----------------------
/** A note a coworker posts to the project's shared folder so others picking up
 *  the work have the background — optionally tied to the shared task it's about. */
export interface ContextPost {
  id: string
  /** display name of whoever posted it (this machine's user) */
  author: string
  ts: string
  text: string
  /** the shared task this context is about, when posted from the "working on it" prompt */
  taskId?: string
  taskTitle?: string
}

export interface ContextState {
  version: 1
  updatedAt: string
  posts: ContextPost[]
  /** deleted post ids, so a removal propagates across the shared file */
  removed?: { id: string; ts: string }[]
}

/** the shared-context view for the active project */
export interface ContextSnapshot {
  /** the shared folder path, or null when this project has no shared location */
  sharedPath: string | null
  posts: ContextPost[]
}

export type ContextChangedPayload = ContextSnapshot

export interface AgentInfo {
  name: string
  description?: string
  model?: string
  tools?: string[]
  source: 'user' | 'project'
  filePath: string
}

export interface TermInfo {
  termId: string
  label: string
  cwd: string
  agentName?: string
  color?: string
  alive: boolean
  /** live logging is on for this terminal (📜 on its tab) */
  logging?: boolean
}

export interface CreateTermOptions {
  cwd: string
  agentName?: string
  model?: string
  color?: string
  /** launch with --dangerously-skip-permissions (no permission prompts) */
  dangerous?: boolean
  /** write a readable live log of this session to a file (deleted when the terminal closes) */
  logging?: boolean
  /** tab name chosen in the New Terminal dialog */
  label?: string
  cols: number
  rows: number
}

// ---- live logging ------------------------------------------------------------
export type LogEntryKind = 'you' | 'claude' | 'tool' | 'error' | 'turn' | 'info'

/** One readable line in a terminal's live log. */
export interface LogEntry {
  time: number
  kind: LogEntryKind
  text: string
}

/** tab/agent accent colors offered in the New Terminal dialog */
export const AGENT_COLORS = [
  '#58a6ff',
  '#3fb950',
  '#e3b341',
  '#f0883e',
  '#f85149',
  '#bc8cff',
  '#39c5cf',
  '#ff7b72'
] as const

// ---- startup memory check -------------------------------------------------
/** One Claude Code auto-memory store found under the config dir. */
export interface MemoryBank {
  /** the encoded project-folder name, e.g. "C--Users-cmdan" */
  key: string
  /** absolute path to the store's memory/ folder */
  dir: string
  /** number of "- [Title](file)" entries in its MEMORY.md index */
  entries: number
  /** number of memory .md files besides MEMORY.md */
  files: number
  /** the first few entry titles, so the user can recognize their own memory */
  sampleTitles: string[]
  /** true for the user-level ("all projects") store the app injects into terminals */
  active: boolean
  /** true when it has a readable, non-empty MEMORY.md */
  hasIndex: boolean
}

/** Result of scanning every known memory bank at startup. */
export interface MemoryScan {
  /** the config dir searched (honors CLAUDE_CONFIG_DIR) */
  configDir: string
  /** every memory bank found, active one first */
  banks: MemoryBank[]
  /** the user-level store that gets injected, if present + non-empty */
  active: MemoryBank | null
  /** true when the active cross-project memory was found and will be injected */
  ok: boolean
  /** why the check failed / what to do, when !ok */
  reason?: string
  /** raw character count of everything the app injects into every terminal's
   *  system prompt (graph protocol + all memory banks) */
  injectedChars?: number
  /** ~token estimate of that injected prefix (chars/4), the fixed context floor
   *  each terminal carries — surfaced so the user sees what the tool itself adds */
  injectedTokensApprox?: number
}

// ---- global + linked memory ------------------------------------------------
/** Claude Code's memory kinds (the `metadata.type` in a memory file's frontmatter). */
export const MEMORY_TYPES = ['user', 'feedback', 'project', 'reference'] as const
export type MemoryType = (typeof MEMORY_TYPES)[number]

/** One memory in the Global Memory folder, parsed from its file's frontmatter. */
export interface SharedMemoryEntry {
  /** kebab-case slug — also the file name without .md */
  name: string
  /** file name inside the Global Memory folder */
  file: string
  title: string
  /** one-line summary (the hook after the title in MEMORY.md) */
  description: string
  type?: string
  /** who last saved it (machine username) */
  author?: string
  /** ISO date it was last saved */
  updated?: string
}

/** A memory location the user browsed to and linked; loaded into every terminal, read-only. */
export interface LinkedMemorySource {
  id: string
  /** absolute path to a memory folder, a MEMORY.md index, or a single memory file */
  path: string
  addedAt: string
}

/** Persisted at <userData>/memory-sources.json — app-wide, not per project. */
export interface MemorySettings {
  version: 1
  /** where "save this to global memory" writes; null until the user picks one */
  globalDir: string | null
  linked: LinkedMemorySource[]
}

export interface LinkedMemoryInfo extends LinkedMemorySource {
  /** folder = a memory store folder; index = its MEMORY.md; file = one memory file */
  kind: 'folder' | 'index' | 'file'
  exists: boolean
  entries: number
  sampleTitles: string[]
  /** set when the same memory is already loaded another way, so it isn't injected twice */
  duplicateOf?: 'machine' | 'global'
}

export interface SharedMemoryState {
  global: { dir: string; exists: boolean; entries: SharedMemoryEntry[] } | null
  linked: LinkedMemoryInfo[]
}

/** Outcome of copying memory files into Global Memory from the file picker. */
export interface MemoryImportResult {
  canceled?: boolean
  added: string[]
  updated: string[]
  skipped: { file: string; reason: string }[]
}

export interface Diagnostics {
  claudeExePath: string
  claudeVersion: string
  mcpPort: number
  hasAppendSystemPromptFile: boolean
  /** ANTHROPIC_API_KEY present → sessions bill per-token (real $); else subscription (notional) */
  apiKeyBilling: boolean
  warnings: string[]
}

export interface GraphChangedPayload {
  graph: GraphState
  event: GraphEvent | null
}

/** result of scoping the graph to files changed in the working tree / branch */
export interface ChangedNodesResult {
  /** node ids whose source file is modified in a git repo */
  changed: string[]
  /** current branch name (of the first repo found), if determinable */
  branch: string | null
  /** how many distinct git repos the node source files span */
  repos: number
  /** set when git couldn't run or no node had a resolvable source file */
  reason?: string
}

export interface UpdateStatus {
  /** commits behind origin/main; 0 = up to date */
  behind: number
  /** subject line of the newest remote commit */
  latest: string
}

/** result of a manual update check — surfaces why a check couldn't run */
export interface UpdateCheckResult {
  ok: boolean
  behind?: number
  latest?: string
  reason?: string
}

/** Token subtotals attributed to one query source (main/subagent/auxiliary),
 *  when Claude Code's telemetry breaks usage down by `query_source`. */
export interface SourceUsage {
  source: string
  input: number
  output: number
  cacheRead: number
  cacheCreation: number
}

export interface TermUsage {
  termId: string
  model?: string
  inputTokens: number
  outputTokens: number
  cacheCreationTokens: number
  cacheReadTokens: number
  /** total context size of the most recent turn (input + cache + output), ~how full the window is */
  contextTokens: number
  messages: number
  /** estimated USD; null when the model's pricing is unknown */
  costUsd: number | null
  /** per-source token subtotals when the CLI attributes usage by query_source
   *  (main/subagent/auxiliary); absent on builds that don't emit the attribute */
  bySource?: SourceUsage[]
}

/** Current Claude Code "thinking" / reasoning-effort level, read from the user's
 *  global ~/.claude/settings.json. This is a global setting the CLI rewrites when
 *  you cycle thinking (Shift+Tab), so it's shared across all running sessions. */
export interface EffortState {
  /** raw as persisted: 'low' | 'medium' | 'high' | 'xhigh', or 'max' when ultracode
   *  is on; null when unset (default) */
  level: string | null
  /** tab-sized display label: 'Low' | 'Medium' | 'High' | 'Extra High' | 'Max',
   *  or null when there's nothing worth showing */
  label: string | null
}

/** Live snapshot of the global ~/.claude/settings.json bits we badge on tabs.
 *  The CLI persists both the default model and the effort level here and rewrites
 *  the file when you change either in a session (/model, Shift+Tab), so watching
 *  it gives an instant signal without waiting on telemetry. */
export interface ClaudeSettingsState {
  /** global default model (raw id/alias, e.g. 'opus[1m]'), or null when unset */
  model: string | null
  effort: EffortState
}

// ---- cost advisor (session-monitoring suggestions) ------------------------
/** which cost pattern a suggestion is about */
export type CostSuggestionKind =
  | 'cache_off'
  | 'cache_thrash'
  | 'context_bloat'
  | 'context_ceiling'
  | 'model_rightsize'
  | 'verbose_output'
  | 'attribution_hotspot'

/** a one-click remediation the app can perform for a suggestion */
export interface CostSuggestionAction {
  label: string
  /** inject_clear = type `/clear` to reset an over-large context;
   *  set_model = type `/model <model>` to switch this session to a cheaper tier */
  kind: 'inject_clear' | 'set_model'
  /** target model alias for set_model (e.g. "sonnet"); ignored by other kinds */
  model?: string
  /** false when the action can't be undone (still low-stakes; the card explains) */
  reversible: boolean
}

/** One money/quota-saving suggestion about a live session, derived purely from
 *  its token telemetry. Savings is always a RANGE with a disclosed basis (never
 *  false precision); confidence is a SEPARATE axis from savings. */
export interface CostSuggestion {
  /** stable identity: `${termId}:${kind}` — used for dedup + dismissal */
  id: string
  termId: string
  kind: CostSuggestionKind
  severity: 'high' | 'medium' | 'low'
  /** one-line typed verdict, e.g. "Caching is essentially off this session" */
  finding: string
  /** the recommendation / what to do about it */
  detail: string
  /** conservative savings band, as a percent of this session's token spend */
  savingsLowPct: number
  savingsHighPct: number
  /** how the estimate was derived — shown so the number isn't hand-wavy */
  basis: string
  confidence: 'low' | 'med' | 'high'
  /** the numbers behind the call — powers the "why am I seeing this?" expander */
  evidence: string[]
  /** present only when there's a one-click fix; advisory-only otherwise */
  action?: CostSuggestionAction
}

export interface AdvisorChangedPayload {
  termId: string
  suggestions: CostSuggestion[]
}

/** How the user dismissed a suggestion: 'session' = hide for now (also nudges
 *  the kind toward auto-retire), 'snooze' = hide the kind for a while,
 *  'mute' = never show this kind again. */
export type DismissMode = 'session' | 'snooze' | 'mute'

/** A fleet-level (cross-terminal) suggestion — the thing a multi-terminal
 *  manager can see that a single Claude Code session cannot. Currently: several
 *  terminals on Opus at once, which on a subscription is what burns the weekly
 *  Opus cap fastest. */
export interface FleetSuggestion {
  kind: 'fleet_opus_burn'
  severity: 'high' | 'medium' | 'low'
  finding: string
  detail: string
  /** combined recent token burn across the contributing terminals (tokens/min) */
  combinedBurnPerMin: number
  /** the terminals driving it, for the evidence list */
  terms: { termId: string; label?: string; model: string; burnPerMin: number }[]
  /** reset description if any terminal has actually hit a usage limit (scraped) */
  resetLabel?: string | null
  evidence: string[]
  basis: string
  /** stable-ish identity for renderer-side dedup/dismiss */
  sig: string
}

export interface FleetAdvisorPayload {
  suggestion: FleetSuggestion | null
}

// ---- live web preview ------------------------------------------------------
/** how the currently shown preview URL was chosen */
export type PreviewSource = 'agent' | 'detected' | 'manual'

/** a dev-server URL seen in a terminal's output or announced by an agent */
export interface PreviewCandidate {
  url: string
  /** terminal that printed/announced it; null when typed by the human */
  termId: string | null
  label?: string
  /** ISO time it was last seen */
  ts: string
}

/** the active project's live-preview state, mirrored to every window */
export interface PreviewState {
  /** the URL the preview pane shows, or null when nothing has been picked yet */
  url: string | null
  label: string | null
  source: PreviewSource | null
  /** ISO time the current url was selected */
  selectedAt: string | null
  /** recently seen dev-server URLs, newest first */
  candidates: PreviewCandidate[]
}

/** why the preview should reload */
export interface PreviewReload {
  reason: 'agent' | 'files'
  /** the changed file, for the 'files' reason */
  path?: string
  termId?: string | null
}
