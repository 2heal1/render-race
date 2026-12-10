import type { RenderRaceApi } from '../shared/types'

declare global {
  interface Window {
    renderRace: RenderRaceApi
  }
}

export {}
