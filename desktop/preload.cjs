const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('council', {
  call: (operation, data = {}) => ipcRenderer.invoke('council:request', operation, data),
  dropFiles: (projectId, files) => {
    const paths = Array.from(files).slice(0, 30).map(file => webUtils.getPathForFile(file)).filter(Boolean);
    return ipcRenderer.invoke('council:drop-files', projectId, paths);
  },
  dropChatFiles: (chatId, files) => {
    const paths = Array.from(files).slice(0,30).map(file => webUtils.getPathForFile(file)).filter(Boolean);
    return ipcRenderer.invoke('council:chat-drop-files', chatId, paths);
  },
  windowControl: (action) => ipcRenderer.invoke('window:control', action),
  subscribe: (listener) => {
    const forward = (_event, value) => listener(value);
    ipcRenderer.on('council:event', forward);
    return () => ipcRenderer.removeListener('council:event', forward);
  },
});
