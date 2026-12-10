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
      <h1>파일을 여기에 놓으세요</h1>
      <button type="button" onClick={() => void openFiles()}>
        서류 열기
      </button>
      {appInfo ? <span className="empty-version">v{appInfo.version}</span> : null}
    </div>
  )
}
