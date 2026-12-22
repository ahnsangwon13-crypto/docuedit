import { createHash, randomBytes } from 'crypto'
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

export const MAX_ENCRYPT_PDF_BYTES = 100 * 1024 * 1024
export const MAX_PASSWORD_LENGTH = 128

// PDF 1.7 Standard Security Handler padding string (ISO 32000-1 Table 28 / Algorithm 2)
const PDF_PADDING = Uint8Array.from([
  0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41,
  0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08,
  0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80,
  0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a
])

// Standard Security Handler V=2, R=3, 128-bit RC4
// P = -4 (0xFFFFFFFC): print, copy, modify, annotations, form fill, accessibility allowed
const KEY_LENGTH_BYTES = 16
const PERMISSIONS_P = -4

function md5(...parts: Uint8Array[]): Uint8Array {
  const hash = createHash('md5')
  for (const part of parts) {
    hash.update(part)
  }
  return new Uint8Array(hash.digest())
}

// Pure-JS RC4 (KSA + PRGA) — avoids OpenSSL 3.x ERR_OSSL_EVP_UNSUPPORTED for legacy RC4
function rc4(key: Uint8Array, data: Uint8Array): Uint8Array {
  const s = new Uint8Array(256)
  for (let i = 0; i < 256; i++) s[i] = i

  let j = 0
  const keyLen = key.length
  for (let i = 0; i < 256; i++) {
    j = (j + s[i] + key[i % keyLen]) & 0xff
    const tmp = s[i]
    s[i] = s[j]
    s[j] = tmp
  }

  const out = new Uint8Array(data.length)
  let i = 0
  j = 0
  for (let k = 0; k < data.length; k++) {
    i = (i + 1) & 0xff
    j = (j + s[i]) & 0xff
    const tmp = s[i]
    s[i] = s[j]
    s[j] = tmp
    out[k] = data[k] ^ s[(s[i] + s[j]) & 0xff]
  }
  return out
}

function passwordToBytes(password: string): Uint8Array {
  // PDF R=3 uses single-byte encoding (PDFDocEncoding / Latin-1 for ASCII; UTF-8 fallback for multi-byte)
  let asciiOrLatin1 = true
  for (let i = 0; i < password.length; i++) {
    if (password.charCodeAt(i) > 0xff) {
      asciiOrLatin1 = false
      break
    }
  }
  return asciiOrLatin1
    ? Uint8Array.from(Buffer.from(password, 'latin1'))
    : Uint8Array.from(Buffer.from(password, 'utf8'))
}

function padPassword(password: string): Uint8Array {
  const raw = passwordToBytes(password)
  const out = new Uint8Array(32)
  const copyLen = Math.min(raw.length, 32)
  out.set(raw.subarray(0, copyLen), 0)
  if (copyLen < 32) {
    out.set(PDF_PADDING.subarray(0, 32 - copyLen), copyLen)
  }
  return out
}

function toHex(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('hex')
}

function xorKey(key: Uint8Array, value: number): Uint8Array {
  const derived = new Uint8Array(key.length)
  for (let i = 0; i < key.length; i++) {
    derived[i] = key[i] ^ value
  }
  return derived
}

// PDF 1.7 Algorithm 3: Computing the encryption dictionary's O (owner password) value (R=3)
function computeOValue(userPassword: string, ownerPassword: string): Uint8Array {
  const paddedOwner = padPassword(ownerPassword || userPassword)
  let key = md5(paddedOwner)
  for (let i = 0; i < 50; i++) {
    key = md5(key.subarray(0, KEY_LENGTH_BYTES))
  }
  const rc4Key = key.subarray(0, KEY_LENGTH_BYTES)

  let o = rc4(rc4Key, padPassword(userPassword))
  for (let i = 1; i <= 19; i++) {
    o = rc4(xorKey(rc4Key, i), o)
  }
  return o
}

// PDF 1.7 Algorithm 2: Computing an encryption key (R=3, EncryptMetadata=true)
function computeFileEncryptionKey(
  userPassword: string,
  oValue: Uint8Array,
  permissions: number,
  fileId: Uint8Array
): Uint8Array {
  const paddedUser = padPassword(userPassword)
  const pBuf = Buffer.alloc(4)
  pBuf.writeInt32LE(permissions, 0)
  const pBytes = new Uint8Array(pBuf.buffer, pBuf.byteOffset, pBuf.byteLength)

  let hash = md5(paddedUser, oValue, pBytes, fileId)
  for (let i = 0; i < 50; i++) {
    hash = md5(hash.subarray(0, KEY_LENGTH_BYTES))
  }
  return hash.subarray(0, KEY_LENGTH_BYTES)
}

// PDF 1.7 Algorithm 5: Computing the encryption dictionary's U (user password) value (R=3)
function computeUValue(fileKey: Uint8Array, fileId: Uint8Array): Uint8Array {
  let u = rc4(fileKey, md5(PDF_PADDING, fileId))
  for (let i = 1; i <= 19; i++) {
    u = rc4(xorKey(fileKey, i), u)
  }
  const out = new Uint8Array(32)
  out.set(u, 0)
  return out
}

// PDF 1.7 Algorithm 1: Per-object encryption key
function computeObjectKey(fileKey: Uint8Array, objectNumber: number, generationNumber: number): Uint8Array {
  const suffix = Uint8Array.from([
    objectNumber & 0xff,
    (objectNumber >> 8) & 0xff,
    (objectNumber >> 16) & 0xff,
    generationNumber & 0xff,
    (generationNumber >> 8) & 0xff
  ])
  const digest = md5(fileKey, suffix)
  const keyLen = Math.min(fileKey.length + 5, 16)
  return digest.subarray(0, keyLen)
}

function encryptObjectTree(obj: PDFObject, objKey: Uint8Array, visited: WeakSet<PDFObject>): PDFObject {
  if (obj instanceof PDFRef) return obj

  if (obj instanceof PDFString || obj instanceof PDFHexString) {
    const encrypted = rc4(objKey, obj.asBytes())
    return PDFHexString.of(toHex(encrypted))
  }

  if (visited.has(obj)) return obj
  visited.add(obj)

  if (obj instanceof PDFArray) {
    const len = obj.size()
    for (let i = 0; i < len; i++) {
      const item = obj.get(i)
      if (!item || item instanceof PDFRef) continue
      const next = encryptObjectTree(item, objKey, visited)
      if (next !== item) {
        obj.set(i, next)
      }
    }
    return obj
  }

  if (obj instanceof PDFDict) {
    for (const [key, value] of obj.entries()) {
      if (!value || value instanceof PDFRef) continue
      const next = encryptObjectTree(value, objKey, visited)
      if (next !== value) {
        obj.set(key, next)
      }
    }
    return obj
  }

  if (obj instanceof PDFStream) {
    const rawContents = obj.getContents()
    encryptObjectTree(obj.dict, objKey, visited)
    const encryptedContents = rc4(objKey, rawContents)
    obj.dict.set(PDFName.of('Length'), PDFNumber.of(encryptedContents.length))
    return PDFRawStream.of(obj.dict, encryptedContents)
  }

  return obj
}

export async function encryptPdfBuffer(
  pdfBytes: Uint8Array,
  userPassword: string,
  ownerPassword?: string
): Promise<Uint8Array> {
  if (!pdfBytes || pdfBytes.byteLength === 0) {
    throw new Error('암호화할 PDF 데이터가 비어 있습니다.')
  }
  if (pdfBytes.byteLength > MAX_ENCRYPT_PDF_BYTES) {
    throw new Error('PDF 파일은 최대 100MB까지 암호화할 수 있습니다.')
  }
  if (typeof userPassword !== 'string' || userPassword.length === 0) {
    throw new Error('PDF 비밀번호를 입력해 주세요.')
  }
  if (userPassword.length > MAX_PASSWORD_LENGTH) {
    throw new Error('PDF 비밀번호는 최대 128자까지 입력할 수 있습니다.')
  }

  const effectiveOwner =
    typeof ownerPassword === 'string' && ownerPassword.length > 0
      ? ownerPassword.slice(0, MAX_PASSWORD_LENGTH)
      : userPassword

  const doc = await PDFDocument.load(pdfBytes, { updateMetadata: false })
  await doc.flush()

  const fileId = new Uint8Array(randomBytes(16))
  const oValue = computeOValue(userPassword, effectiveOwner)
  const fileKey = computeFileEncryptionKey(userPassword, oValue, PERMISSIONS_P, fileId)
  const uValue = computeUValue(fileKey, fileId)

  // Encrypt every indirect object currently in the document BEFORE registering /Encrypt
  const indirectObjects = doc.context.enumerateIndirectObjects()
  for (const [ref, obj] of indirectObjects) {
    const objKey = computeObjectKey(fileKey, ref.objectNumber, ref.generationNumber)
    const visited = new WeakSet<PDFObject>()
    const next = encryptObjectTree(obj, objKey, visited)
    if (next !== obj) {
      doc.context.assign(ref, next)
    }
  }

  // Register unencrypted /Encrypt dictionary and /ID array in trailer
  const encryptDict = doc.context.obj({
    Filter: PDFName.of('Standard'),
    V: PDFNumber.of(2),
    R: PDFNumber.of(3),
    Length: PDFNumber.of(KEY_LENGTH_BYTES * 8),
    P: PDFNumber.of(PERMISSIONS_P),
    O: PDFHexString.of(toHex(oValue)),
    U: PDFHexString.of(toHex(uValue)),
    EncryptMetadata: PDFBool.True
  })
  const encryptRef = doc.context.register(encryptDict)
  doc.context.trailerInfo.Encrypt = encryptRef

  const idHex = toHex(fileId)
  doc.context.trailerInfo.ID = doc.context.obj([PDFHexString.of(idHex), PDFHexString.of(idHex)])

  return doc.save({
    useObjectStreams: false,
    addDefaultPage: false,
    updateFieldAppearances: false
  })
}
