/**
 * Starts the existing NSIS Setup exe with a visible wizard.
 * `start` detaches it from Electron's job so quitting DocuEdit does not kill the installer.
 * The Setup exe receives no arguments — never `/S`.
 */
export function installerLaunch(exePath: string): { command: string; args: string[]; verbatim: true } {
  if (!exePath || exePath.includes('\0') || exePath.includes('"')) {
    throw new Error('installer path')
  }
  const args = ['/d', '/c', `start "" "${exePath}"`]
  if (args.some((arg) => arg === '/S' || arg === '-S' || arg.split(/\s+/).includes('/S'))) {
    throw new Error('silent install is not allowed')
  }
  return {
    command: process.env.ComSpec || 'cmd.exe',
    args,
    // Node would escape the quotes as \" which cmd does not understand, and the installer would never start.
    verbatim: true
  }
}
