import { useAppInfo } from '../lib/appInfo'
import { openedToFiles } from '../lib/files'
import { useStore } from '../store'

export function DropZone() {
  const appInfo = useAppInfo()

  async function openFiles(): Promise<void> {
    const files = openedToFiles(await window.api.openFiles())
    await useStore.getState().addFiles(files)
  }

  return (
    <div className="empty">
      <svg width="56" height="56" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M7 3h7l5 5v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z" stroke="#8ab4f8" strokeWidth="1.6" />
        <path d="M14 3v5h5" stroke="#8ab4f8" strokeWidth="1.6" />
        <path d="M8 13h8M8 17h5" stroke="#9aa0a6" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
      <h1>파일을 여기에 놓으세요</h1>
      <button type="button" onClick={() => void openFiles()}>
        서류 열기
      </button>
      {appInfo ? <span className="empty-version">v{appInfo.version}</span> : null}
    </div>
  )
}
