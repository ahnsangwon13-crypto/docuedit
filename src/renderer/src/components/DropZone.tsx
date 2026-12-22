import { useAppInfo } from '../lib/appInfo'
import { openedToFiles } from '../lib/files'
import { useT } from '../lib/i18n'
import { useStore } from '../store'

export function DropZone() {
  const appInfo = useAppInfo()
  const t = useT()

  async function openFiles(): Promise<void> {
    const files = openedToFiles(await window.api.openFiles())
    await useStore.getState().addFiles(files)
  }

  return (
    <div className="empty">
      <h1>{t('drop.title')}</h1>
      <button type="button" onClick={() => void openFiles()}>
        {t('drop.openBtn')}
      </button>
      {appInfo ? <span className="empty-version">v{appInfo.version}</span> : null}
    </div>
  )
}
