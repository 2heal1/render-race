import { app, BrowserWindow, ipcMain, nativeTheme } from 'electron'
import { join } from 'path'
import type { StartRacePayload } from '../shared/types'
import { RaceCoordinator } from './RaceCoordinator'

// Keep all side-by-side Chromium viewports painting at full frame rate
// even when the window is unfocused or partially occluded on macOS,
// so FCP / LCP and MutationObserver timing stay 100% accurate.
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
app.commandLine.appendSwitch('disable-renderer-backgrounding')

let mainWindow: BrowserWindow | null = null
const coordinator = new RaceCoordinator(() => mainWindow)

function getAdaptiveBg(): string {
  return nativeTheme.shouldUseDarkColors ? '#0f0f12' : '#fafafa'
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1460,
    height: 920,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    title: 'Render Race',
    backgroundColor: getAdaptiveBg(),
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: process.platform === 'darwin' ? { x: 16, y: 15 } : undefined,
    vibrancy: process.platform === 'darwin' ? 'under-window' : undefined,
    visualEffectState: process.platform === 'darwin' ? 'followWindow' : undefined,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      webviewTag: true,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow?.show()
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
}

app.whenReady().then(() => {
  registerIpcHandlers()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on('window-all-closed', () => {
  coordinator.dispose()
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('before-quit', () => {
  coordinator.dispose()
})
