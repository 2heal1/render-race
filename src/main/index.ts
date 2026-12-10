import { app, BrowserWindow, ipcMain, nativeTheme } from 'electron'
import { join } from 'path'
import type { StartRacePayload } from '../shared/types'
import { ControlServer } from './ControlServer'
import { RaceCoordinator } from './RaceCoordinator'

// Keep all side-by-side Chromium viewports painting at full frame rate
// even when the window is unfocused, hidden, or partially occluded on macOS,
// so FCP / LCP and MutationObserver timing stay 100% accurate.
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
app.commandLine.appendSwitch('disable-renderer-backgrounding')

function getArgValue(prefix: string): string | undefined {
  const found = process.argv.find((a) => a.startsWith(prefix))
  return found ? found.slice(prefix.length) : undefined
}

const isHeadless = process.argv.includes('--headless')
const customBridgeFile = getArgValue('--bridge-file=')
const customUserDataDir = getArgValue('--user-data-dir=')

if (customUserDataDir) {
  app.setPath('userData', customUserDataDir)
}

if (isHeadless && process.platform === 'darwin' && app.dock) {
  app.dock.hide()
}

let mainWindow: BrowserWindow | null = null
const coordinator = new RaceCoordinator(() => mainWindow)
const controlServer = new ControlServer({
  coordinator,
  getMainWindow: () => mainWindow,
  headless: isHeadless,
  bridgeFilePath: customBridgeFile
})

function getAdaptiveBg(): string {
  return nativeTheme.shouldUseDarkColors ? '#0f0f12' : '#fafafa'
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    opacity: isHeadless ? 0 : 1,
    focusable: !isHeadless,
    skipTaskbar: isHeadless,
    hasShadow: !isHeadless,
    paintWhenInitiallyHidden: true,
    title: 'Render Race',
    backgroundColor: getAdaptiveBg(),
    titleBarStyle: !isHeadless && process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition:
      !isHeadless && process.platform === 'darwin' ? { x: 16, y: 15 } : undefined,
    vibrancy: !isHeadless && process.platform === 'darwin' ? 'under-window' : undefined,
    visualEffectState: !isHeadless && process.platform === 'darwin' ? 'followWindow' : undefined,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      webviewTag: true,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false
    }
  })

  if (isHeadless) {
    mainWindow.setIgnoreMouseEvents(true)
    mainWindow.on('ready-to-show', () => {
      // Allocate real compositor surface without stealing focus or appearing on screen
      mainWindow?.showInactive()
    })
  } else {
    mainWindow.on('ready-to-show', () => {
      mainWindow?.show()
    })
  }

  mainWindow.webContents.once('did-finish-load', () => {
    void controlServer.start().catch((err) => {
      console.error('[ControlServer] Failed to start:', err)
    })
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })

  nativeTheme.on('updated', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setBackgroundColor(getAdaptiveBg())
    }
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    void mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

function registerIpcHandlers(): void {
  ipcMain.handle(
    'race:register-slot',
    (_event, slotId: string, webContentsId: number, partition: string) => {
      return coordinator.registerSlot(slotId, webContentsId, partition)
    }
  )

  ipcMain.handle('race:unregister-slot', (_event, slotId: string) => {
    coordinator.unregisterSlot(slotId)
  })

  ipcMain.handle('race:start', async (_event, payload: StartRacePayload) => {
    return coordinator.startRace(payload)
  })

  ipcMain.handle('race:stop', async () => {
    await coordinator.stopRace()
  })

  ipcMain.handle('race:clear-caches', async (_event, slotIds: string[]) => {
    await coordinator.clearAllCaches(slotIds)
  })

  ipcMain.handle('race:open-devtools', (_event, slotId: string) => {
    coordinator.openDevTools(slotId)
  })

  ipcMain.handle('race:open-auth-window', async (_event, initialUrl?: string) => {
    await coordinator.openAuthWindow(initialUrl)
  })

  ipcMain.handle(
    'race:sync-auth-cookies',
    async (_event, targetUrl: string, slotIds: string[]) => {
      return coordinator.syncAuthCookies(targetUrl, slotIds)
    }
  )

  ipcMain.handle(
    'race:import-storage-state',
    async (_event, slotIds: string[], filePath?: string) => {
      return coordinator.importStorageState(slotIds, filePath)
    }
  )

  ipcMain.handle('race:list-chrome-profiles', () => {
    return coordinator.listChromeProfiles()
  })

  ipcMain.handle(
    'race:import-chrome-profile',
    async (
      _event,
      profile: string,
      targetUrls: string[],
      slotIds: string[],
      forceRefresh?: boolean
    ) => {
      return coordinator.importChromeProfile(profile, targetUrls, slotIds, forceRefresh)
    }
  )

  ipcMain.handle('race:clear-auth-state', async (_event, slotIds: string[]) => {
    await coordinator.clearAuthState(slotIds)
  })
}

app.whenReady().then(() => {
  registerIpcHandlers()
  createWindow()

  app.on('activate', () => {
    if (!isHeadless && BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on('window-all-closed', () => {
  controlServer.close()
  coordinator.dispose()
  if (isHeadless || process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('before-quit', () => {
  controlServer.close()
  coordinator.dispose()
})
