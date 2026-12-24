import { useAppInfo } from '../lib/appInfo'
import { openedToFiles } from '../lib/files'
import { useT } from '../lib/i18n'
import { clearRecentFiles, removeRecentFile, useRecentFiles } from '../lib/recentFiles'
import { useStore } from '../store'
import { IconClock } from './icons'

function parentDirOf(filePath: string): string {
  const cleaned = filePath.replace(/[\\/]+$/, '')
  const idx = Math.max(cleaned.lastIndexOf('\\'), cleaned.lastIndexOf('/'))
  return idx > 0 ? cleaned.slice(0, idx) : ''
}

export function DropZone() {
  const appInfo = useAppInfo()
  const t = useT()
  const recentFiles = useRecentFiles()
  const visibleRecent = recentFiles.slice(0, 6)

  async function openFiles(): Promise<void> {
    const files = openedToFiles(await window.api.openFiles())
    await useStore.getState().addFiles(files)
  }

  return (
    <div className="empty">
      <h1>{t('drop.title')}</h1>
      <button type="button" className="empty-open-btn" onClick={() => void openFiles()}>
        {t('drop.openBtn')}
      </button>
      {visibleRecent.length > 0 ? (
        <section className="recent-box" aria-label={t('recent.title')}>
          <div className="recent-head">
            <span className="recent-title">
              <IconClock size={14} />
              <span>{t('recent.title')}</span>
            </span>
            <button
              type="button"
              className="recent-clear-btn"
              onClick={() => clearRecentFiles()}
            >
              {t('recent.clear')}
            </button>
          </div>
          <ul className="recent-list">
            {visibleRecent.map((item) => {
              const dir = parentDirOf(item.path)
              return (
                <li key={item.path} className="recent-item">
                  <button
                    type="button"
                    className="recent-item-btn"
                    title={item.path}
                    onClick={() => void useStore.getState().openRecentFile(item.path)}
                  >
                    <span className="recent-item-name">{item.name}</span>
                    {dir ? <span className="recent-item-dir">{dir}</span> : null}
                  </button>
                  <button
                    type="button"
                    className="recent-item-remove"
                    title={t('recent.remove')}
                    aria-label={t('recent.remove')}
                    onClick={() => removeRecentFile(item.path)}
                  >
                    ×
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      ) : null}
      {appInfo ? <span className="empty-version">v{appInfo.version}</span> : null}
    </div>
  )
}
