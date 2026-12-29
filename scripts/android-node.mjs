// Puts Node and its libraries into the Android project (not committed; about 90 MB per processor type).
// node scripts/android-node.mjs [--with-x86]     x86 is only for the emulator.
// The files come from Termux packages unpacked to %LOCALAPPDATA%/docuedit-android/termux/<arch>;
// scripts/fetch-android-node.py downloads them and checks their hashes.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const from = join(process.env.LOCALAPPDATA, 'docuedit-android', 'termux')
const to = resolve(import.meta.dirname, '../mobile/android/app/src/main/jniLibs')
const FILES = {
  node: 'libnode.so',
  'libz.so.1.4': 'libz.1.so',
  'libsqlite3.so.3.55.0': 'libsqlite3.so',
  'libicudata.so.79.1': 'libicudata.79.so',
  'libicui18n.so.79.1': 'libicui18n.79.so',
  'libicuuc.so.79.1': 'libicuuc.79.so',
  'libc++_shared.so': 'libc++_shared.so',
  'libcares.so': 'libcares.so',
  'libcrypto.so.4': 'libcrypto.4.so',
  'libssl.so.4': 'libssl.4.so'
}
// Android installs only files named lib*.so. The new names have the same length, so they can be swapped in place.
const NAMES = ['libz.so.1', 'libicudata.so.79', 'libicui18n.so.79', 'libicuuc.so.79', 'libcrypto.so.4', 'libssl.so.4']

rmSync(to, { recursive: true, force: true })
for (const [arch, abi] of [['aarch64', 'arm64-v8a'], ...(process.argv.includes('--with-x86') ? [['x86_64', 'x86_64']] : [])]) {
  mkdirSync(join(to, abi), { recursive: true })
  for (const [file, name] of Object.entries(FILES)) {
    const bytes = readFileSync(join(from, arch, file))
    for (const old of NAMES) {
      const renamed = old.replace(/\.so(\.\d+)$/, '$1.so')
      const [a, b] = [`\0${old}\0`, `\0${renamed}\0`].map((s) => Buffer.from(s, 'latin1'))
      for (let at = bytes.indexOf(a); at >= 0; at = bytes.indexOf(a, at + 1)) b.copy(bytes, at)
    }
    writeFileSync(join(to, abi, name), bytes)
  }
}
// Old 32-bit phones cannot run the engine, but without any library for them the whole app would refuse to install.
mkdirSync(join(to, 'armeabi-v7a'), { recursive: true })
writeFileSync(join(to, 'armeabi-v7a', 'libunused.so'), readFileSync(join(from, 'arm', 'libz.so.1.4')))
console.log('Android Node ready')
