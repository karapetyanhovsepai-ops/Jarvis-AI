'use strict';
const { contextBridge, ipcRenderer, webUtils, webFrame } = require('electron');

const invoke = (ch) => (...a) => ipcRenderer.invoke(ch, ...a);
const on = (ch) => (cb) => {
  const fn = (_e, data) => cb(data);
  ipcRenderer.on(ch, fn);
  return () => ipcRenderer.removeListener(ch, fn);
};

contextBridge.exposeInMainWorld('api', {
  getState: invoke('state:get'),
  saveProvider: invoke('provider:save'),
  deleteProvider: invoke('provider:delete'),
  setActive: invoke('provider:setActive'),
  loadModels: invoke('provider:models'),
  checkModel: invoke('provider:check'),
  checkAll: invoke('provider:checkAll'),
  cancelChecks: invoke('provider:cancelChecks'),
  probe: invoke('preset:probe'),
  loginOpenRouter: invoke('auth:openrouter'),
  cancelLogin: invoke('auth:cancel'),
  watchClipboard: invoke('auth:watch'),
  unwatchClipboard: invoke('auth:unwatch'),
  setSettings: invoke('settings:set'),
  pickWorkspace: invoke('workspace:pick'),
  listTools: invoke('tools:list'),
  resetSession: invoke('session:reset'),
  getChat: invoke('chat:get'),
  newChat: invoke('chat:new'),
  deleteChat: invoke('chat:delete'),
  send: invoke('agent:send'),
  stop: invoke('agent:stop'),
  approve: (callId, decision) => ipcRenderer.invoke('agent:approve', { callId, decision }),
  openExternal: invoke('shell:open'),
  openDataFolder: invoke('data:openFolder'),
  exportChat: invoke('chat:export'),
  exportBackup: invoke('data:export'),
  importBackup: invoke('data:import'),
  openLive: invoke('live:open'),
  closeLive: invoke('live:close'),
  toggleLive: invoke('live:toggle'),
  liveExpand: invoke('live:expand'),
  livePin: invoke('live:pin'),
  liveSize: invoke('live:size'), liveDrag: invoke('live:drag'), liveMenu: invoke('live:menu'), liveSubs: invoke('live:subs'),
  onLiveSubtitles: on('live:subtitles'), onLiveCmd: on('live:cmd'), onLiveSettings: on('live:settings'),
  clearChats: invoke('data:clearChats'),
  voiceInfo: invoke('voice:info'),
  transcribe: invoke('voice:transcribe'),
  ttsSpeak: invoke('tts:speak'), copyText: invoke('clipboard:write'), localState: invoke('local:state'), localDownloadUrl: invoke('local:downloadUrl'), localEnableMini: invoke('local:enableMini'), localInstallEngine: invoke('local:installEngine'), localDownload: invoke('local:download'), localAddFile: invoke('local:addFile'), localSelect: invoke('local:select'), localSetEnabled: invoke('local:setEnabled'), localRemove: invoke('local:remove'), localCancel: invoke('local:cancel'), localTest: invoke('local:test'), onLocalProgress: on('local:progress'), healthReset: invoke('health:reset'), tgTest: invoke('tg:test'), tgDiscover: invoke('tg:discover'), tgSendTest: invoke('tg:sendTest'), openSettingsWindow: invoke('settings:open'), closeWindow: invoke('window:close'), onSettingsPush: on('settings:push'), onSettingsGoto: on('settings:goto'), schedList: invoke('sched:list'), schedSave: invoke('sched:save'), schedDelete: invoke('sched:delete'), schedToggle: invoke('sched:toggle'), schedRun: invoke('sched:run'), onSchedUpdate: on('sched:update'), agentCreate: invoke('agent:create'), agentUpdate: invoke('agent:update'), onChatsUpdate: on('chats:update'), detectProvider: invoke('provider:detect'), appVersion: invoke('app:version'), monitorGet: invoke('monitor:get'), monitorRefresh: invoke('monitor:refresh'),
  pinAdd: invoke('pin:add'),
  pinAddPaths: invoke('pin:addPaths'),
  pinRemove: invoke('pin:remove'),
  setZoom: (f) => { try { webFrame.setZoomFactor(Number(f) || 1); } catch { /* не критично */ } },
  pathForFile: (file) => { try { return webUtils.getPathForFile(file); } catch { return ''; } },
  answer: (callId, answer) => ipcRenderer.invoke('agent:answer', { callId, answer }),
  skillsList: invoke('skills:list'), skillsToggle: invoke('skills:toggle'), skillsImport: invoke('skills:import'), skillsCreate: invoke('skills:create'), skillsRemove: invoke('skills:remove'), skillsOpen: invoke('skills:open'), skillsGhFind: invoke('skills:ghFind'), skillsImportZip: invoke('skills:importZip'), skillsGhInstall: invoke('skills:ghInstall'),
  repoInspect: invoke('repo:inspect'), repoSaveExt: invoke('repo:saveExt'), repoRemoveExt: invoke('repo:removeExt'),
  memoryList: invoke('memory:list'), memorySave: invoke('memory:save'), memoryDelete: invoke('memory:delete'), memoryClear: invoke('memory:clear'), memoryOpen: invoke('memory:open'),
  mcpState: invoke('mcp:state'), mcpSave: invoke('mcp:save'), mcpRemove: invoke('mcp:remove'), mcpToggle: invoke('mcp:toggle'), mcpRestart: invoke('mcp:restart'), mcpImport: invoke('mcp:import'),
  diagRun: invoke('diag:run'), diagOpenLogs: invoke('diag:openLogs'), diagErrors: invoke('diag:errors'),
  cloudStatus: invoke('cloud:status'), cloudSchema: invoke('cloud:schema'), cloudConfig: invoke('cloud:config'), cloudSignUp: invoke('cloud:signUp'), cloudSignIn: invoke('cloud:signIn'), cloudSignOut: invoke('cloud:signOut'), cloudPush: invoke('cloud:push'), cloudPull: invoke('cloud:pull'),
  onQuestion: on('question:ask'), onQuestionClose: on('question:close'), onMcpUpdate: on('mcp:update'), onSettingsChanged: on('settings:changed'),
  onAgentEvent: on('agent:event'),
  onCheckUpdate: on('check:update'),
  onClipboardKey: on('clipboard:key')
});
