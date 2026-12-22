import { contextBridge, ipcRenderer, webFrame } from 'electron'
import type {
  AutomationHookEvent,
  BrowserState,
  ChatEventPayload,
  GameLogEntry,
  GameState,
  TerminalEvent
} from '../shared/types'
import type { OsvaCodeApi } from '../shared/api'
import type {
  RemoteClientEvent,
  RemoteClientState,
  RemoteHostState,
  RemoteRendererCommand
} from '../shared/remote'
import type { UpdateStatus } from '../shared/updates'
import type { TeamSyncState } from '../shared/teamSync'
import type { TeamWatchState } from '../shared/teamWatch'

const api: OsvaCodeApi = {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setZoomFactor: (factor) => webFrame.setZoomFactor(factor),
  saveSettings: (settings) => ipcRenderer.invoke('settings:save', settings),
  getMcpStatus: () => ipcRenderer.invoke('mcp:status'),
  listModels: (providerId) => ipcRenderer.invoke('models:list', providerId),
  runDecision: (req) => ipcRenderer.invoke('decisions:run', req),
  testDecisionProvider: (provider) => ipcRenderer.invoke('decisions:test', provider),
  testOpenBot: (server) => ipcRenderer.invoke('bots:test', server),
  listBots: () => ipcRenderer.invoke('bots:list'),
  openBotConversation: (botIds) => ipcRenderer.invoke('bots:open', botIds),
  sendBotMessage: (conversationId, text, botId) => ipcRenderer.invoke('bots:send', conversationId, text, botId),
  listBotMessages: (conversationId, botId) => ipcRenderer.invoke('bots:messages', conversationId, botId),
  pickFolder: () => ipcRenderer.invoke('dialog:pickFolder'),
  saveShareFile: (defaultName, content) => ipcRenderer.invoke('dialog:saveShareFile', defaultName, content),
  openShareFile: () => ipcRenderer.invoke('dialog:openShareFile'),
  pickAttachment: (kind) => ipcRenderer.invoke('dialog:pickAttachment', kind),
  mediaTrim: (id, start, end) => ipcRenderer.invoke('media:trim', id, start, end),
  mediaPcm: (id, start, end) => ipcRenderer.invoke('media:pcm', id, start, end),
  mediaClose: (id) => ipcRenderer.invoke('media:close', id),
  mediaOpen: (path) => ipcRenderer.invoke('media:open', path),
  mediaPreview: (id) => ipcRenderer.invoke('media:preview', id),
  exportFlowFile: (fileName, content) => ipcRenderer.invoke('flow:exportFile', fileName, content),
  importFlowFile: () => ipcRenderer.invoke('flow:importFile'),
  saveArtifact: (folder, defaultName, content) => ipcRenderer.invoke('artifact:save', folder, defaultName, content),
  downloadUrl: (url, defaultName, folder) => ipcRenderer.invoke('artifact:download-url', url, defaultName, folder),
  canvaExport: (designId, format) => ipcRenderer.invoke('canva:export', designId, format),
  sendChat: (requestId, history, options) =>
    ipcRenderer.invoke('chat:send', requestId, history, options),
  simplify: (requestId, text) => ipcRenderer.invoke('chat:simplify', requestId, text),
  respondPermission: (permissionId, decision, edited) =>
    ipcRenderer.invoke('chat:permission-response', permissionId, decision, edited),
  setChatMode: (requestId, mode) => ipcRenderer.invoke('chat:set-mode', requestId, mode),
  abort: (requestId) => ipcRenderer.invoke('chat:abort', requestId),
  syncList: () => ipcRenderer.invoke('sync:list'),
  syncPull: (id) => ipcRenderer.invoke('sync:pull', id),
  syncPush: (payload) => ipcRenderer.invoke('sync:push', payload),
  syncDelete: (owuiId) => ipcRenderer.invoke('sync:delete', owuiId),
  projectRead: (folder) => ipcRenderer.invoke('project:read', folder),
  projectSaveInstructions: (folder, content) =>
    ipcRenderer.invoke('project:save-instructions', folder, content),
  projectSaveNotes: (folder, content) => ipcRenderer.invoke('project:save-notes', folder, content),
  projectCatalog: (folder) => ipcRenderer.invoke('project:catalog', folder),
  projectInstallCatalogSkill: (folder, id) =>
    ipcRenderer.invoke('project:install-catalog-skill', folder, id),
  projectSaveSkill: (folder, name, content) =>
    ipcRenderer.invoke('project:save-skill', folder, name, content),
  projectDeleteSkill: (folder, name) => ipcRenderer.invoke('project:delete-skill', folder, name),
  projectSaveAction: (folder, name, content) =>
    ipcRenderer.invoke('project:save-action', folder, name, content),
  projectDeleteAction: (folder, name) => ipcRenderer.invoke('project:delete-action', folder, name),
  projectCommands: (folder) => ipcRenderer.invoke('project:commands', folder),
  getSession: () => ipcRenderer.invoke('auth:session'),
  login: (email, password, serverUrl) =>
    ipcRenderer.invoke('auth:login', email, password, serverUrl),
  signup: (name, email, password, serverUrl) =>
    ipcRenderer.invoke('auth:signup', name, email, password, serverUrl),
  loginAnonymous: () => ipcRenderer.invoke('auth:anonymous'),
  logout: () => ipcRenderer.invoke('auth:logout'),
  conversationsLoad: (userId) => ipcRenderer.invoke('conversations:load', userId),
  conversationsSave: (userId, json) => ipcRenderer.invoke('conversations:save', userId, json),
  conversationsSaveSync: (userId, json) => {
    ipcRenderer.sendSync('conversations:save-sync', userId, json)
  },
  onChatEvent: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: ChatEventPayload): void =>
      callback(payload)
    ipcRenderer.on('chat:event', listener)
    return () => ipcRenderer.removeListener('chat:event', listener)
  },
  hookPort: () => ipcRenderer.invoke('hooks:port'),
  onAutomationHook: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: AutomationHookEvent): void =>
      callback(payload)
    ipcRenderer.on('automation:hook', listener)
    return () => ipcRenderer.removeListener('automation:hook', listener)
  },
  tunnelStatus: () => ipcRenderer.invoke('hooks:tunnel-status'),
  tunnelStart: () => ipcRenderer.invoke('hooks:tunnel-start'),
  tunnelStop: () => ipcRenderer.invoke('hooks:tunnel-stop'),
  onTunnel: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, url: string | null): void => callback(url)
    ipcRenderer.on('automation:tunnel', listener)
    return () => ipcRenderer.removeListener('automation:tunnel', listener)
  },
  revertWorkspace: (folder, path, previous) => ipcRenderer.invoke('workspace:revert', folder, path, previous),
  revertHunk: (folder, path, previous, hunk) =>
    ipcRenderer.invoke('workspace:revert-hunk', folder, path, previous, hunk),
  listWorkspaceFiles: (folder) => ipcRenderer.invoke('workspace:list-files', folder),
  readWorkspaceFile: (folder, relativePath) => ipcRenderer.invoke('workspace:read-file', folder, relativePath),
  writeWorkspaceFile: (folder, relativePath, text) =>
    ipcRenderer.invoke('workspace:write-file', folder, relativePath, text),
  openInVscode: (folder, relativePath) =>
    ipcRenderer.invoke('workspace:open-vscode', folder, relativePath),
  workspaceItemMenu: (folder, path) => ipcRenderer.invoke('workspace:item-menu', folder, path),
  revealWorkspaceItem: (folder, path, mode) => ipcRenderer.invoke('workspace:reveal-item', folder, path, mode),
  createWorktree: (folder, slug) => ipcRenderer.invoke('workspace:create-worktree', folder, slug),
  listWorktrees: () => ipcRenderer.invoke('workspace:list-worktrees'),
  gitBranch: (folder) => ipcRenderer.invoke('workspace:git-branch', folder),
  gitBranches: (folder) => ipcRenderer.invoke('workspace:git-branches', folder),
  gitCheckout: (folder, branch) => ipcRenderer.invoke('workspace:git-checkout', folder, branch),
  gitStatus: (folder) => ipcRenderer.invoke('workspace:git-status', folder),
  fetchPluginsCatalog: (serverUrl) => ipcRenderer.invoke('plugins:catalog', serverUrl),
  takePluginInstallRequest: () => ipcRenderer.invoke('plugins:take-install-request'),
  onPluginInstallReady: (callback) => {
    const listener = (): void => callback()
    ipcRenderer.on('plugins:install-ready', listener)
    return () => ipcRenderer.removeListener('plugins:install-ready', listener)
  },
  navigateBrowser: (url) => ipcRenderer.invoke('browser:navigate', url),
  openBrowserFile: (relativePath) => ipcRenderer.invoke('browser:open-file', relativePath),
  browserCommand: (command) => ipcRenderer.invoke('browser:command', command),
  newBrowserTab: (url) => ipcRenderer.invoke('browser:new-tab', url),
  closeBrowserTab: (id) => ipcRenderer.invoke('browser:close-tab', id),
  activateBrowserTab: (id) => ipcRenderer.invoke('browser:activate-tab', id),
  setBrowserBounds: (bounds) => ipcRenderer.invoke('browser:bounds', bounds),
  getBrowserState: () => ipcRenderer.invoke('browser:state'),
  openBrowserExternal: () => ipcRenderer.invoke('browser:external'),
  openLink: (url) => ipcRenderer.invoke('browser:open-link', url),
  linkMenu: (url) => ipcRenderer.invoke('browser:link-menu', url),
  onBrowserReveal: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, url: string): void => callback(url)
    ipcRenderer.on('browser:reveal', listener)
    return () => ipcRenderer.removeListener('browser:reveal', listener)
  },
  onBrowserState: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, state: BrowserState): void => callback(state)
    ipcRenderer.on('browser:state', listener)
    return () => ipcRenderer.removeListener('browser:state', listener)
  },
  scanMobileDevices: (folder) => ipcRenderer.invoke('devices:scan', folder),
  startMobileDevice: (platform, id) => ipcRenderer.invoke('devices:start', platform, id),
  detectGameSources: (folder) => ipcRenderer.invoke('game:detect', folder),
  loadGame: (source, folder) => ipcRenderer.invoke('game:load', source, folder),
  gameCommand: (command) => ipcRenderer.invoke('game:command', command),
  setGameAutoReload: (enabled) => ipcRenderer.invoke('game:auto-reload', enabled),
  setGameBounds: (bounds) => ipcRenderer.invoke('game:bounds', bounds),
  getGameState: () => ipcRenderer.invoke('game:state'),
  getGameLogs: () => ipcRenderer.invoke('game:logs'),
  clearGameLogs: () => ipcRenderer.invoke('game:clear-logs'),
  onGameState: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, state: GameState): void => callback(state)
    ipcRenderer.on('game:state', listener)
    return () => ipcRenderer.removeListener('game:state', listener)
  },
  onGameLogs: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, logs: GameLogEntry[]): void => callback(logs)
    ipcRenderer.on('game:logs', listener)
    return () => ipcRenderer.removeListener('game:logs', listener)
  },
  cliLimits: (fresh) => ipcRenderer.invoke('cli:limits', fresh),
  cliAuth: (agent, profileId) => ipcRenderer.invoke('cli:auth', agent, profileId),
  cliProfileCreate: (agent, name) => ipcRenderer.invoke('cli:profile-create', agent, name),
  cliProfileSelect: (agent, profileId) => ipcRenderer.invoke('cli:profile-select', agent, profileId),
  cliProfileRename: (agent, profileId, name) => ipcRenderer.invoke('cli:profile-rename', agent, profileId, name),
  cliProfileDelete: (agent, profileId) => ipcRenderer.invoke('cli:profile-delete', agent, profileId),
  cliLogout: (agent, profileId) => ipcRenderer.invoke('cli:logout', agent, profileId),
  listSubagents: (folder) => ipcRenderer.invoke('cli:subagents', folder),
  terminalTools: () => ipcRenderer.invoke('terminal:tools'),
  cliUpdates: (fresh) => ipcRenderer.invoke('cli:updates', fresh),
  cliUpdate: (agent) => ipcRenderer.invoke('cli:update', agent),
  onCliUpdatesChanged: (callback) => {
    const listener = (): void => callback()
    ipcRenderer.on('cli:updates-changed', listener)
    return () => ipcRenderer.removeListener('cli:updates-changed', listener)
  },
  workItemsProviders: () => ipcRenderer.invoke('work-items:providers'),
  workItemsList: () => ipcRenderer.invoke('work-items:list'),
  workItemsGet: (id, folder) => ipcRenderer.invoke('work-items:get', id, folder),
  workItemsDetect: (folder) => ipcRenderer.invoke('work-items:detect', folder),
  teamGet: () => ipcRenderer.invoke('team:get'),
  teamAdd: (code, name) => ipcRenderer.invoke('team:add', code, name),
  teamRename: (code, name) => ipcRenderer.invoke('team:rename', code, name),
  teamRemove: (code) => ipcRenderer.invoke('team:remove', code),
  teamConfirmKey: (code, confirmed) => ipcRenderer.invoke('team:confirm-key', code, confirmed),
  teamSetRelay: (enabled, url) => ipcRenderer.invoke('team:set-relay', enabled, url),
  teamSyncGetState: () => ipcRenderer.invoke('team-sync:state'),
  teamSyncHostStart: (opts) => ipcRenderer.invoke('team-sync:host-start', opts),
  teamSyncHostStop: (removeWorktree) => ipcRenderer.invoke('team-sync:host-stop', removeWorktree),
  teamSyncHostApprove: (batchId) => ipcRenderer.invoke('team-sync:host-approve', batchId),
  teamSyncHostDiscard: (batchId) => ipcRenderer.invoke('team-sync:host-discard', batchId),
  teamSyncHostRevert: () => ipcRenderer.invoke('team-sync:host-revert'),
  teamSyncHostSetPreview: (url) => ipcRenderer.invoke('team-sync:host-preview', url),
  teamSyncJoin: (invite, folder) => ipcRenderer.invoke('team-sync:join', invite, folder),
  teamSyncLeave: () => ipcRenderer.invoke('team-sync:leave'),
  teamSyncSync: (auto, allowNoGate) => ipcRenderer.invoke('team-sync:sync', auto, allowNoGate),
  teamSyncSetAuto: (on) => ipcRenderer.invoke('team-sync:set-auto', on),
  teamSyncFocus: (folder, workItem) => ipcRenderer.invoke('team-sync:focus', folder, workItem ?? null),
  teamSyncDismiss: (eventId) => ipcRenderer.invoke('team-sync:dismiss', eventId),
  teamSyncServe: (folder, devCommand) => ipcRenderer.invoke('team-sync:serve', folder, devCommand),
  teamSyncUsePeer: (folder, peerCode) => ipcRenderer.invoke('team-sync:use-peer', folder, peerCode),
  teamSyncPull: (folder) => ipcRenderer.invoke('team-sync:pull', folder),
  teamWatchGetState: () => ipcRenderer.invoke('team-watch:state'),
  teamWatchStart: (content, allowed, minutes) => ipcRenderer.invoke('team-watch:start', content, allowed, minutes),
  teamWatchPublish: (content) => ipcRenderer.invoke('team-watch:publish', content),
  teamWatchRevoke: (code) => ipcRenderer.invoke('team-watch:revoke', code),
  teamWatchStop: () => ipcRenderer.invoke('team-watch:stop'),
  teamWatchWatch: (code) => ipcRenderer.invoke('team-watch:watch', code),
  teamWatchLeave: () => ipcRenderer.invoke('team-watch:leave'),
  onTeamWatchState: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, state: TeamWatchState): void => callback(state)
    ipcRenderer.on('team-watch:state', listener)
    return () => ipcRenderer.removeListener('team-watch:state', listener)
  },
  onTeamSyncState: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, state: TeamSyncState): void => callback(state)
    ipcRenderer.on('team-sync:state', listener)
    return () => ipcRenderer.removeListener('team-sync:state', listener)
  },
  terminalStart: (input) => ipcRenderer.invoke('terminal:start', input),
  terminalWrite: (sessionId, data) => ipcRenderer.invoke('terminal:write', sessionId, data),
  terminalSendLine: (sessionId, text) => ipcRenderer.invoke('terminal:send-line', sessionId, text),
  terminalResize: (sessionId, cols, rows) => ipcRenderer.invoke('terminal:resize', sessionId, cols, rows),
  terminalStop: (sessionId) => ipcRenderer.invoke('terminal:stop', sessionId),
  terminalHistory: (sessionId) => ipcRenderer.invoke('terminal:history', sessionId),
  terminalList: () => ipcRenderer.invoke('terminal:list'),
  cliUsage: () => ipcRenderer.invoke('cli:usage'),
  onTerminalEvent: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, event: TerminalEvent): void => callback(event)
    ipcRenderer.on('terminal:event', listener)
    return () => ipcRenderer.removeListener('terminal:event', listener)
  },
  remoteState: () => ipcRenderer.invoke('remote:state'),
  remoteSetEnabled: (enabled) => ipcRenderer.invoke('remote:set-enabled', enabled),
  remoteStartPairing: () => ipcRenderer.invoke('remote:start-pairing'),
  remoteCancelPairing: () => ipcRenderer.invoke('remote:cancel-pairing'),
  remoteRevoke: (deviceId) => ipcRenderer.invoke('remote:revoke', deviceId),
  remoteSetTunnel: (on) => ipcRenderer.invoke('remote:set-tunnel', on),
  remoteConfigureRelay: (input) => ipcRenderer.invoke('remote:configure-relay', input),
  remoteRegenerateToken: () => ipcRenderer.invoke('remote:regenerate-token'),
  backgroundState: () => ipcRenderer.invoke('app:background-state'),
  setOpenAtLogin: (on) => ipcRenderer.invoke('app:set-open-at-login', on),
  onRemoteState: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, state: RemoteHostState): void => callback(state)
    ipcRenderer.on('remote:state', listener)
    return () => ipcRenderer.removeListener('remote:state', listener)
  },
  onRemotePaired: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, deviceName: string): void => callback(deviceName)
    ipcRenderer.on('remote:paired', listener)
    return () => ipcRenderer.removeListener('remote:paired', listener)
  },
  remotePublish: (snapshot) => ipcRenderer.send('remote:publish', snapshot),
  remoteStartResult: (ref, conversationId, error) => ipcRenderer.send('remote:start-result', ref, conversationId, error),
  remotePromptRejected: (conversationId, message) =>
    ipcRenderer.send('remote:prompt-rejected', conversationId, message),
  onRemoteCommand: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, command: RemoteRendererCommand): void => callback(command)
    ipcRenderer.on('remote:command', listener)
    return () => ipcRenderer.removeListener('remote:command', listener)
  },
  remoteClientState: () => ipcRenderer.invoke('remote-client:state'),
  remoteClientPair: (link) => ipcRenderer.invoke('remote-client:pair', link),
  remoteClientSetRelay: (url) => ipcRenderer.invoke('remote-client:set-relay', url),
  remoteClientCancelPairing: () => ipcRenderer.invoke('remote-client:cancel-pairing'),
  remoteClientConnect: (hostId) => ipcRenderer.invoke('remote-client:connect', hostId),
  remoteClientDisconnect: () => ipcRenderer.invoke('remote-client:disconnect'),
  remoteClientRetry: () => ipcRenderer.invoke('remote-client:retry'),
  remoteClientForget: (hostId) => ipcRenderer.invoke('remote-client:forget', hostId),
  remoteClientSend: (request) => ipcRenderer.invoke('remote-client:send', request),
  onRemoteClientState: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, state: RemoteClientState): void => callback(state)
    ipcRenderer.on('remote-client:state', listener)
    return () => ipcRenderer.removeListener('remote-client:state', listener)
  },
  onRemoteClientEvent: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, event: RemoteClientEvent): void => callback(event)
    ipcRenderer.on('remote-client:event', listener)
    return () => ipcRenderer.removeListener('remote-client:event', listener)
  },
  miniAppsList: () => ipcRenderer.invoke('miniapps:list'),
  miniAppsCall: (id, method, args, folder) => ipcRenderer.invoke('miniapps:call', id, method, args, folder),
  miniAppsCreateTemplate: () => ipcRenderer.invoke('miniapps:create-template'),
  miniAppsCreateFromHtml: (input) => ipcRenderer.invoke('miniapps:create-from-html', input),
  miniAppsRemove: (id) => ipcRenderer.invoke('miniapps:remove', id),
  miniAppsReveal: (id) => ipcRenderer.invoke('miniapps:reveal', id),
  miniAppsExport: (id) => ipcRenderer.invoke('miniapps:export', id),
  miniAppsImportFile: () => ipcRenderer.invoke('miniapps:import-file'),
  miniAppsImportFolder: () => ipcRenderer.invoke('miniapps:import-folder'),
  miniAppsImportUrl: (url) => ipcRenderer.invoke('miniapps:import-url', url),
  miniAppsInstall: (token, replace) => ipcRenderer.invoke('miniapps:install', token, replace),
  miniAppsCancelImport: (token) => ipcRenderer.invoke('miniapps:cancel-import', token),
  updateStatus: () => ipcRenderer.invoke('update:status'),
  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  openUpdatePage: () => ipcRenderer.invoke('update:open-page'),
  onUpdateStatus: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, status: UpdateStatus): void => callback(status)
    ipcRenderer.on('update:status', listener)
    return () => ipcRenderer.removeListener('update:status', listener)
  }
}

contextBridge.exposeInMainWorld('api', api)
