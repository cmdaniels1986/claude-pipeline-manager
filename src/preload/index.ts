import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type {
  AdvisorChangedPayload,
  AgentInfo,
  ChangedNodesResult,
  ClaudeSettingsState,
  ContextChangedPayload,
  CostSuggestionAction,
  CostSuggestionKind,
  CreateTermOptions,
  Diagnostics,
  DismissMode,
  FleetAdvisorPayload,
  GoalStatus,
  GraphChangedPayload,
  GraphState,
  LogEntry,
  MemoryImportResult,
  MemoryScan,
  PreviewReload,
  PreviewState,
  ProjectInfo,
  ProjectsState,
  ResumeState,
  SharedMemoryState,
  TaskScope,
  TaskStatus,
  TasksChangedPayload,
  TasksSnapshot,
  TasksWarning,
  TermInfo,
  TermUsage,
  UpdateCheckResult,
  UpdateStatus
} from '../shared/types'

function subscribe<T>(channel: string): (cb: (payload: T) => void) => () => void {
  return (cb) => {
    const listener = (_e: IpcRendererEvent, payload: T): void => cb(payload)
    ipcRenderer.on(channel, listener)
    return () => ipcRenderer.removeListener(channel, listener)
  }
}

const api = {
  // terminals
  termCreate: (opts: CreateTermOptions): Promise<TermInfo> => ipcRenderer.invoke('term:create', opts),
  termInput: (termId: string, data: string): void => ipcRenderer.send('term:input', { termId, data }),
  termPasteImage: (
    termId: string,
    bytes: Uint8Array,
    mime: string
  ): Promise<{ ok: true; path: string; fileName: string } | { ok: false; error?: string }> =>
    ipcRenderer.invoke('term:pasteImage', { termId, bytes, mime }),
  termResize: (termId: string, cols: number, rows: number): void =>
    ipcRenderer.send('term:resize', { termId, cols, rows }),
  termDispose: (termId: string): Promise<void> => ipcRenderer.invoke('term:dispose', termId),
  termSetLabel: (termId: string, label: string): Promise<void> =>
    ipcRenderer.invoke('term:setLabel', { termId, label }),
  termSetColor: (termId: string, color: string | null): Promise<void> =>
    ipcRenderer.invoke('term:setColor', { termId, color }),
  termList: (): Promise<TermInfo[]> => ipcRenderer.invoke('term:list'),
  reconcileTerminals: (): Promise<TermInfo[]> => ipcRenderer.invoke('term:reconcile'),
  termClaim: (termId: string): Promise<void> => ipcRenderer.invoke('term:claim', termId),
  termPopout: (opts: { termId: string }): Promise<void> => ipcRenderer.invoke('term:popout', opts),
  onTermData: subscribe<{ termId: string; data: string }>('term:data'),
  onTermExit: subscribe<{ termId: string; exitCode: number }>('term:exit'),
  onTermUsage: subscribe<TermUsage>('term:usage'),
  onTermActivity: subscribe<{ termId: string; busy: boolean }>('term:activity'),
  onTermAdopt: subscribe<{ termId: string; label: string; cwd: string; color?: string; logging?: boolean }>(
    'term:adopt'
  ),
  onTermResumed: subscribe<string>('term:resumed'),
  onTermLogging: subscribe<{ termId: string; logging: boolean }>('term:logging'),

  // live logging (per-terminal readable log + its own window)
  logOpen: (termId: string): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('log:open', termId),
  logHistory: (termId: string): Promise<{ entries: LogEntry[]; filePath: string } | null> =>
    ipcRenderer.invoke('log:history', termId),
  logSetEnabled: (termId: string, on: boolean): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('log:setEnabled', { termId, on }),
  logReveal: (termId: string): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('log:reveal', termId),
  onLogEntries: subscribe<{ termId: string; entries: LogEntry[] }>('log:entries'),
  onLogMeta: subscribe<{ termId: string; label?: string; color?: string }>('log:meta'),

  // agents
  agentsList: (): Promise<AgentInfo[]> => ipcRenderer.invoke('agents:list'),
  agentsCreateStarter: (name: string): Promise<AgentInfo> => ipcRenderer.invoke('agents:createStarter', name),
  onAgentsChanged: subscribe<null>('agents:changed'),

  // projects (app-managed library)
  projectsList: (): Promise<ProjectsState> => ipcRenderer.invoke('project:list'),
  getActiveProject: (): Promise<ProjectInfo | null> => ipcRenderer.invoke('project:getActive'),
  projectCreate: (name: string): Promise<ProjectInfo> => ipcRenderer.invoke('project:create', name),
  projectSwitch: (id: string): Promise<ProjectInfo | null> => ipcRenderer.invoke('project:switch', id),
  projectRename: (id: string, name: string): Promise<void> => ipcRenderer.invoke('project:rename', { id, name }),
  projectRemove: (id: string): Promise<ProjectsState> => ipcRenderer.invoke('project:remove', id),
  projectPickSharedFolder: (): Promise<{ canceled: true } | { canceled: false; path: string }> =>
    ipcRenderer.invoke('project:pickSharedFolder'),
  projectSetShared: (id: string, folderPath: string | null): Promise<ProjectInfo | null> =>
    ipcRenderer.invoke('project:setShared', { id, folderPath }),
  projectRevealShared: (folderPath: string): Promise<void> =>
    ipcRenderer.invoke('project:revealShared', folderPath),
  onProjectsChanged: subscribe<ProjectsState>('projects:changed'),
  onTasksWarning: subscribe<TasksWarning>('tasks:warning'),

  // graph
  graphGet: (): Promise<GraphState | null> => ipcRenderer.invoke('graph:get'),
  graphSetPositions: (positions: { id: string; position: { x: number; y: number } }[]): Promise<void> =>
    ipcRenderer.invoke('graph:setPositions', positions),
  graphSetOwner: (id: string, owner: string): Promise<void> =>
    ipcRenderer.invoke('graph:setOwner', { id, owner }),
  graphChangedNodes: (): Promise<ChangedNodesResult> => ipcRenderer.invoke('graph:changedNodes'),
  openGraphWindow: (): Promise<void> => ipcRenderer.invoke('graph:openWindow'),
  exportGraph: (): Promise<{ ok: boolean; path?: string; canceled?: boolean; error?: string }> =>
    ipcRenderer.invoke('graph:export'),
  onGraphChanged: subscribe<GraphChangedPayload>('graph:changed'),

  // goals & tasks
  tasksGet: (): Promise<TasksSnapshot | null> => ipcRenderer.invoke('tasks:get'),
  tasksAddGoal: (p: { title: string; note?: string; scope?: TaskScope }): Promise<unknown> =>
    ipcRenderer.invoke('tasks:addGoal', p),
  tasksUpdateGoal: (p: { goalId: string; title?: string; note?: string; status?: GoalStatus }): Promise<unknown> =>
    ipcRenderer.invoke('tasks:updateGoal', p),
  tasksAddTask: (p: { goalId: string; title: string }): Promise<unknown> => ipcRenderer.invoke('tasks:addTask', p),
  tasksUpdateTask: (p: { taskId: string; title?: string; status?: TaskStatus; note?: string }): Promise<unknown> =>
    ipcRenderer.invoke('tasks:updateTask', p),
  tasksRemove: (ids: string[]): Promise<unknown> => ipcRenderer.invoke('tasks:remove', ids),
  tasksMoveGoal: (p: { goalId: string; scope: TaskScope }): Promise<unknown> =>
    ipcRenderer.invoke('tasks:moveGoal', p),
  onTasksChanged: subscribe<TasksChangedPayload>('tasks:changed'),

  // shared context (coworkers on the same project)
  contextGet: (): Promise<ContextChangedPayload> => ipcRenderer.invoke('context:get'),
  contextPost: (p: { text: string; taskId?: string; taskTitle?: string }): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke('context:post', p),
  contextRemove: (id: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('context:remove', id),
  onContextChanged: subscribe<ContextChangedPayload>('context:changed'),

  // prompt queue + usage-limit auto-resume
  // (promptInject enqueues; the queue drains immediately when usage is available)
  promptInject: (opts: { termId: string; text: string }): Promise<void> =>
    ipcRenderer.invoke('prompt:inject', opts),
  resumeGet: (): Promise<ResumeState[]> => ipcRenderer.invoke('resume:get'),
  resumeNow: (termId: string): Promise<void> => ipcRenderer.invoke('resume:now', termId),
  resumeCancel: (termId: string): Promise<void> => ipcRenderer.invoke('resume:cancel', termId),
  onResumeChanged: subscribe<ResumeState>('resume:changed'),

  // global default model + thinking level (from ~/.claude/settings.json)
  settingsGet: (): Promise<ClaudeSettingsState> => ipcRenderer.invoke('settings:get'),
  onSettingsChanged: subscribe<ClaudeSettingsState>('settings:changed'),

  // cost advisor (session-monitoring suggestions)
  advisorDismiss: (termId: string, kind: CostSuggestionKind, mode?: DismissMode): Promise<void> =>
    ipcRenderer.invoke('advisor:dismiss', { termId, kind, mode }),
  advisorApply: (
    termId: string,
    action: CostSuggestionAction
  ): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('advisor:apply', { termId, action }),
  onAdvisorChanged: subscribe<AdvisorChangedPayload>('advisor:changed'),
  onAdvisorFleet: subscribe<FleetAdvisorPayload>('advisor:fleet'),

  // node source files
  openFile: (path: string): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('file:open', path),
  revealFile: (path: string): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('file:reveal', path),

  // diagnostics
  getDiagnostics: (): Promise<Diagnostics> => ipcRenderer.invoke('app:diagnostics'),
  checkLogin: (): Promise<{ ok: boolean; detail: string }> => ipcRenderer.invoke('app:checkLogin'),
  scanMemory: (): Promise<MemoryScan> => ipcRenderer.invoke('memory:scan'),

  // Global Memory (shared folder "save to global memory" writes into) + linked memory
  memoryShared: (): Promise<SharedMemoryState> => ipcRenderer.invoke('memory:shared'),
  memoryChooseGlobal: (): Promise<
    { canceled: true } | { canceled: false; state: SharedMemoryState; error?: string }
  > => ipcRenderer.invoke('memory:chooseGlobal'),
  memoryClearGlobal: (): Promise<SharedMemoryState> => ipcRenderer.invoke('memory:clearGlobal'),
  memoryImportToGlobal: (): Promise<MemoryImportResult & { error?: string }> =>
    ipcRenderer.invoke('memory:importToGlobal'),
  memoryLink: (kind: 'file' | 'folder'): Promise<{ canceled: true } | { canceled: false; state: SharedMemoryState }> =>
    ipcRenderer.invoke('memory:link', kind),
  memoryUnlink: (id: string): Promise<SharedMemoryState> => ipcRenderer.invoke('memory:unlink', id),
  memoryRemoveGlobal: (name: string): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('memory:removeGlobal', name),
  memoryReveal: (path: string): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('memory:reveal', path),
  onMemoryChanged: subscribe<SharedMemoryState>('memory:changed'),

  // updates
  updatesCheck: (): Promise<UpdateCheckResult> => ipcRenderer.invoke('updates:check'),
  updatesApply: (): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('updates:apply'),
  onUpdatesAvailable: subscribe<UpdateStatus>('updates:available'),

  // live web preview (the <webview> pane beside the terminals)
  previewGet: (): Promise<PreviewState> => ipcRenderer.invoke('preview:get'),
  previewSet: (url: string, label?: string): Promise<{ ok: true; url: string } | { ok: false; error: string }> =>
    ipcRenderer.invoke('preview:set', { url, label }),
  previewClear: (): Promise<void> => ipcRenderer.invoke('preview:clear'),
  openPreviewWindow: (): Promise<void> => ipcRenderer.invoke('preview:openWindow'),
  previewScreenshot: (p: {
    webContentsId: number
    termId: string
  }): Promise<{ ok: true; path: string; fileName: string } | { ok: false; error: string }> =>
    ipcRenderer.invoke('preview:screenshot', p),
  onPreviewChanged: subscribe<PreviewState>('preview:changed'),
  onPreviewReload: subscribe<PreviewReload>('preview:reload')
}

export type Api = typeof api

contextBridge.exposeInMainWorld('api', api)
