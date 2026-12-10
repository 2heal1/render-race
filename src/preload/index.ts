import { contextBridge, ipcRenderer } from 'electron'
import type {
  ExternalConfigPayload,
  LiveNetworkSample,
  RaceStateEvent,
  RenderRaceApi,
  SlotMetrics,
  StartRacePayload
} from '../shared/types'

const api: RenderRaceApi = {
  registerSlot: (slotId, webContentsId, partition) =>
    ipcRenderer.invoke('race:register-slot', slotId, webContentsId, partition),

  unregisterSlot: (slotId) => ipcRenderer.invoke('race:unregister-slot', slotId),

  startRace: (payload: StartRacePayload) => ipcRenderer.invoke('race:start', payload),

  stopRace: () => ipcRenderer.invoke('race:stop'),

  clearAllCaches: (slotIds: string[]) => ipcRenderer.invoke('race:clear-caches', slotIds),

  openDevTools: (slotId: string) => ipcRenderer.invoke('race:open-devtools', slotId),

  openAuthWindow: (initialUrl?: string) => ipcRenderer.invoke('race:open-auth-window', initialUrl),

  syncAuthCookies: (targetUrl: string, slotIds: string[]) =>
    ipcRenderer.invoke('race:sync-auth-cookies', targetUrl, slotIds),

  importStorageState: (slotIds: string[], filePath?: string) =>
    ipcRenderer.invoke('race:import-storage-state', slotIds, filePath),

  listChromeProfiles: () => ipcRenderer.invoke('race:list-chrome-profiles'),

  importChromeProfile: (
    profile: string,
    targetUrls: string[],
    slotIds: string[],
    forceRefresh?: boolean
  ) => ipcRenderer.invoke('race:import-chrome-profile', profile, targetUrls, slotIds, forceRefresh),

  clearAuthState: (slotIds: string[]) => ipcRenderer.invoke('race:clear-auth-state', slotIds),

  onSlotMetrics: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, data: SlotMetrics) => cb(data)
    ipcRenderer.on('race:slot-metrics', listener)
    return () => ipcRenderer.removeListener('race:slot-metrics', listener)
  },

  onNetworkSample: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, data: LiveNetworkSample) => cb(data)
    ipcRenderer.on('race:network-sample', listener)
    return () => ipcRenderer.removeListener('race:network-sample', listener)
  },

  onRaceState: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, data: RaceStateEvent) => cb(data)
    ipcRenderer.on('race:state', listener)
    return () => ipcRenderer.removeListener('race:state', listener)
  },

  onApplyExternalConfig: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, data: ExternalConfigPayload) => cb(data)
    ipcRenderer.on('race:apply-external-config', listener)
    return () => ipcRenderer.removeListener('race:apply-external-config', listener)
  }
}

contextBridge.exposeInMainWorld('renderRace', api)
