export interface ElectronWebviewElement extends HTMLElement {
  src: string
  partition: string
  getWebContentsId: () => number
  reload: () => void
  stop: () => void
  loadURL: (url: string) => Promise<void>
}
