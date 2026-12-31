import {
  PDFArray,
  PDFBool,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFObject,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString
} from 'pdf-lib'

// Browser / WebView AES-256 PDF encryption (ISO 32000-2, V=5 / R=6) using Web Crypto API.
// Produces standard AES-256 encrypted PDFs identical in format to src/main/pdfCrypto.ts.

const MAX_PASSWORD_BYTES = 127
const PERMISSIONS_P = -4
const EMPTY = new Uint8Array(0)
const ZERO_IV = new Uint8Array(16)
const ENCODER = new TextEncoder()

function concat(...parts: Uint8Array[]): Uint8Array {
  let total = 0
  for (const part of parts) total += part.byteLength
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.byteLength
  }
  return out
}

function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length)
  crypto.getRandomValues(out)
  return out
}

function asBufferSource(bytes: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(copy).set(bytes)
  return copy
}

function passwordBytes(password: string): Uint8Array {
  return ENCODER.encode(password.normalize('NFKC')).subarray(0, MAX_PASSWORD_BYTES)
}

async function digest(algorithm: 'SHA-256' | 'SHA-384' | 'SHA-512', ...parts: Uint8Array[]): Promise<Uint8Array> {
  const buf = await crypto.subtle.digest(algorithm, asBufferSource(concat(...parts)))
  return new Uint8Array(buf)
}

async function importAesKey(rawKey: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', asBufferSource(rawKey), { name: 'AES-CBC' }, false, ['encrypt'])
}

// Web Crypto AES-CBC always appends a PKCS#7 padding block; for exact 16-byte-multiple inputs,
// taking the first data.byteLength bytes is identical to AES-CBC without padding.
async function aesCbcNoPadding(rawKey: Uint8Array, iv: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const key = await importAesKey(rawKey)
  const enc = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv: asBufferSource(iv) }, key, asBufferSource(data)))
  return enc.subarray(0, data.byteLength)
}

/** ISO 32000-2 Algorithm 2.B hardened password hash (revision 6). */
async function hashPassword(password: Uint8Array, salt: Uint8Array, userValue: Uint8Array): Promise<Uint8Array> {
  let k = await digest('SHA-256', password, salt, userValue)
  for (let round = 0; ; round += 1) {
    const block = concat(password, k, userValue)
    const k1 = new Uint8Array(block.byteLength * 64)
    for (let i = 0; i < 64; i += 1) k1.set(block, i * block.byteLength)
    const e = await aesCbcNoPadding(k.subarray(0, 16), k.subarray(16, 32), k1)
    let sum = 0
    for (let i = 0; i < 16; i += 1) sum += e[i]
    const alg = (['SHA-256', 'SHA-384', 'SHA-512'] as const)[sum % 3]
    k = await digest(alg, e)
    if (round >= 63 && e[e.byteLength - 1] <= round - 31) break
  }
  return k.subarray(0, 32)
}

async function passwordEntry(
  password: Uint8Array,
  fileKey: Uint8Array,
  userValue: Uint8Array
): Promise<{ value: Uint8Array; wrappedKey: Uint8Array }> {
  const validationSalt = randomBytes(8)
  const keySalt = randomBytes(8)
  const value = concat(await hashPassword(password, validationSalt, userValue), validationSalt, keySalt)
  const wrappedKey = await aesCbcNoPadding(await hashPassword(password, keySalt, userValue), ZERO_IV, fileKey)
  return { value, wrappedKey }
}

async function permissionsEntry(fileKey: Uint8Array): Promise<Uint8Array> {
  const perms = randomBytes(16)
  const view = new DataView(perms.buffer, perms.byteOffset, perms.byteLength)
  view.setInt32(0, PERMISSIONS_P, true)
  perms.fill(0xff, 4, 8)
  perms[8] = 0x54 // 'T'
  perms[9] = 0x61 // 'a'
  perms[10] = 0x64 // 'd'
  perms[11] = 0x62 // 'b'
  return aesCbcNoPadding(fileKey, ZERO_IV, perms)
}

async function encryptData(fileCryptoKey: CryptoKey, data: Uint8Array): Promise<Uint8Array> {
  const iv = randomBytes(16)
  const enc = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-CBC', iv: asBufferSource(iv) }, fileCryptoKey, asBufferSource(data))
  )
  return concat(iv, enc)
}

function hex(bytes: Uint8Array): PDFHexString {
  let out = ''
  for (let i = 0; i < bytes.byteLength; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0')
  }
  return PDFHexString.of(out)
}

async function encryptObjectTree(
  obj: PDFObject,
  fileCryptoKey: CryptoKey,
  visited: WeakSet<PDFObject>
): Promise<PDFObject> {
  if (obj instanceof PDFRef) return obj

  if (obj instanceof PDFString || obj instanceof PDFHexString) {
    return hex(await encryptData(fileCryptoKey, obj.asBytes()))
  }

  if (visited.has(obj)) return obj
  visited.add(obj)

  if (obj instanceof PDFArray) {
    const len = obj.size()
    for (let i = 0; i < len; i += 1) {
      const item = obj.get(i)
      if (!item || item instanceof PDFRef) continue
      const next = await encryptObjectTree(item, fileCryptoKey, visited)
      if (next !== item) obj.set(i, next)
    }
    return obj
  }

  if (obj instanceof PDFDict) {
    for (const [key, value] of obj.entries()) {
      if (!value || value instanceof PDFRef) continue
      const next = await encryptObjectTree(value, fileCryptoKey, visited)
      if (next !== value) obj.set(key, next)
    }
    return obj
  }

  if (obj instanceof PDFStream) {
    const rawContents = obj.getContents()
    await encryptObjectTree(obj.dict, fileCryptoKey, visited)
    const encrypted = await encryptData(fileCryptoKey, rawContents)
    obj.dict.set(PDFName.of('Length'), PDFNumber.of(encrypted.byteLength))
    return PDFRawStream.of(obj.dict, encrypted)
  }

  return obj
}

export async function encryptPdfBufferBrowser(
  pdfBytes: Uint8Array,
  userPassword: string,
  ownerPassword?: string
): Promise<Uint8Array> {
  if (!crypto?.subtle) {
    throw new Error('이 환경에서는 PDF 암호화를 지원하지 않습니다.')
  }
  if (!pdfBytes || pdfBytes.byteLength === 0) {
    throw new Error('암호화할 PDF 데이터가 비어 있습니다.')
  }
  if (!userPassword) {
    throw new Error('PDF 비밀번호를 입력해 주세요.')
  }

  const effectiveOwner = ownerPassword && ownerPassword.length > 0 ? ownerPassword : userPassword
  const doc = await PDFDocument.load(pdfBytes, { updateMetadata: false })
  await doc.flush()

  const fileKey = randomBytes(32)
  const fileCryptoKey = await importAesKey(fileKey)
  const user = await passwordEntry(passwordBytes(userPassword), fileKey, EMPTY)
  const owner = await passwordEntry(passwordBytes(effectiveOwner), fileKey, user.value)

  doc.catalog.set(
    PDFName.of('Extensions'),
    doc.context.obj({ ADBE: { BaseVersion: PDFName.of('1.7'), ExtensionLevel: 8 } })
  )

  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    const next = await encryptObjectTree(obj, fileCryptoKey, new WeakSet<PDFObject>())
    if (next !== obj) doc.context.assign(ref, next)
  }

  const encryptDict = doc.context.obj({
    Filter: PDFName.of('Standard'),
    V: PDFNumber.of(5),
    R: PDFNumber.of(6),
    Length: PDFNumber.of(256),
    CF: { StdCF: { CFM: PDFName.of('AESV3'), AuthEvent: PDFName.of('DocOpen'), Length: 32 } },
    StmF: PDFName.of('StdCF'),
    StrF: PDFName.of('StdCF'),
    P: PDFNumber.of(PERMISSIONS_P),
    O: hex(owner.value),
    U: hex(user.value),
    OE: hex(owner.wrappedKey),
    UE: hex(user.wrappedKey),
    Perms: hex(await permissionsEntry(fileKey)),
    EncryptMetadata: PDFBool.True
  })
  doc.context.trailerInfo.Encrypt = doc.context.register(encryptDict)

  const id = randomBytes(16)
  doc.context.trailerInfo.ID = doc.context.obj([hex(id), hex(id)])

  return doc.save({
    useObjectStreams: false,
    addDefaultPage: false,
    updateFieldAppearances: false
  })
}
