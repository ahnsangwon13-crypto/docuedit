import { useSyncExternalStore } from 'react'
import type { AppLang, ThemeMode, ViewMode } from '../types'

const THEME_KEY = 'docuedit.theme'
const LANG_KEY = 'docuedit.lang'
const VIEW_MODE_KEY = 'docuedit.viewMode'

interface PrefsState {
  theme: ThemeMode
  lang: AppLang
  viewMode: ViewMode
}

function readTheme(): ThemeMode {
  try {
    return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
}

function readLang(): AppLang {
  try {
    return localStorage.getItem(LANG_KEY) === 'en' ? 'en' : 'ko'
  } catch {
    return 'ko'
  }
}

function readViewMode(): ViewMode {
  try {
    return localStorage.getItem(VIEW_MODE_KEY) === 'continuous' ? 'continuous' : 'single'
  } catch {
    return 'single'
  }
}

let state: PrefsState = {
  theme: readTheme(),
  lang: readLang(),
  viewMode: readViewMode()
}

const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function syncDom(next: PrefsState): void {
  if (typeof document === 'undefined') return
  document.documentElement.dataset.theme = next.theme
  document.documentElement.style.colorScheme = next.theme
  document.documentElement.lang = next.lang
}

export function initPrefs(): void {
  state = {
    theme: readTheme(),
    lang: readLang(),
    viewMode: readViewMode()
  }
  syncDom(state)
  emit()
}

export function getTheme(): ThemeMode {
  return state.theme
}

export function setTheme(theme: ThemeMode): void {
  if (state.theme === theme) {
    syncDom(state)
    return
  }
  state = { ...state, theme }
  try {
    localStorage.setItem(THEME_KEY, theme)
  } catch {
    /* storage unavailable */
  }
  syncDom(state)
  emit()
}

export function useTheme(): ThemeMode {
  return useSyncExternalStore(
    subscribe,
    () => state.theme,
    () => state.theme
  )
}

export function getLang(): AppLang {
  return state.lang
}

export function setLang(lang: AppLang): void {
  if (state.lang === lang) {
    syncDom(state)
    return
  }
  state = { ...state, lang }
  try {
    localStorage.setItem(LANG_KEY, lang)
  } catch {
    /* storage unavailable */
  }
  syncDom(state)
  emit()
}

export function useLang(): AppLang {
  return useSyncExternalStore(
    subscribe,
    () => state.lang,
    () => state.lang
  )
}

export function getViewMode(): ViewMode {
  return state.viewMode
}

export function setViewMode(viewMode: ViewMode): void {
  if (state.viewMode === viewMode) return
  state = { ...state, viewMode }
  try {
    localStorage.setItem(VIEW_MODE_KEY, viewMode)
  } catch {
    /* storage unavailable */
  }
  emit()
}

export function useViewMode(): ViewMode {
  return useSyncExternalStore(
    subscribe,
    () => state.viewMode,
    () => state.viewMode
  )
}
