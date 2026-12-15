import { ipcMain } from 'electron'
import { currentAppVersion } from './bundle'

export const APP_NAME = 'DocuEdit'
export const APP_AUTHOR = 'Sang-won Ahn'
// package.json "author.name" and electron-builder.yml "copyright" feed the exe/installer
// properties; keep their name and year identical to the values here.
export const APP_COPYRIGHT = `Copyright © 2026 ${APP_AUTHOR}. All rights reserved.`

export interface AppInfo {
  name: string
  version: string
  author: string
  copyright: string
  electron: string
  chrome: string
}

export function getAppInfo(): AppInfo {
  return {
    name: APP_NAME,
    version: currentAppVersion(),
    author: APP_AUTHOR,
    copyright: APP_COPYRIGHT,
    electron: process.versions.electron,
    chrome: process.versions.chrome
  }
}

export function registerAppInfoIpc(): void {
  ipcMain.handle('app:getInfo', () => getAppInfo())
}
