import { createCipheriv, createHash, randomBytes } from 'crypto'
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

// AES-256 encryption with the PDF 2.0 Standard Security Handler (ISO 32000-2, V=5 / R=6).
// Opens in Acrobat X and later, Chrome, Edge, and macOS Preview.

export const MAX_ENCRYPT_PDF_BYTES = 100 * 1024 * 1024
export const MAX_PASSWORD_LENGTH = 128

/** The standard reads at most this many UTF-8 bytes of a password. */
const MAX_PASSWORD_BYTES = 127
// P = -4 (0xFFFFFFFC): print, copy, modify, annotations, form fill, accessibility allowed
const PERMISSIONS_P = -4
const EMPTY = Buffer.alloc(0)

/** NFKC so Hangul typed on a Mac (decomposed) and on Windows (composed) gives the same password. */
function passwordBytes(password: string): Buffer {
  return Buffer.from(password.normalize('NFKC'), 'utf8').subarray(0, MAX_PASSWORD_BYTES)
}

function aesCbcNoPadding(key: Buffer, iv: Buffer, data: Buffer): Buffer {
  const cipher = createCipheriv(key.length === 16 ? 'aes-128-cbc' : 'aes-256-cbc', key, iv)
  cipher.setAutoPadding(false)
  return Buffer.concat([cipher.update(data), cipher.final()])
}

/** ISO 32000-2 Algorithm 2.B: the hardened password hash of revision 6. */
function hashPassword(password: Buffer, salt: Buffer, userValue: Buffer): Buffer {
  let k = createHash('sha256').update(password).update(salt).update(userValue).digest()
  for (let round = 0; ; round += 1) {
    const block = Buffer.concat([password, k, userValue])
    const k1 = Buffer.concat(Array.from({ length: 64 }, () => block))
    const e = aesCbcNoPadding(k.subarray(0, 16), k.subarray(16, 32), k1)
    // 256 mod 3 is 1, so the 16-byte big-endian number mod 3 is the byte sum mod 3.
    let sum = 0
    for (let i = 0; i < 16; i += 1) sum += e[i]
    k = createHash(['sha256', 'sha384', 'sha512'][sum % 3]).update(e).digest()
    if (round >= 63 && e[e.length - 1] <= round - 31) break
  }
  return k.subarray(0, 32)
}

/** Algorithms 8 and 9: the 48-byte check value (hash, two salts) and the wrapped file key. */
function passwordEntry(password: Buffer, fileKey: Buffer, userValue: Buffer): { value: Buffer; wrappedKey: Buffer } {
  const validationSalt = randomBytes(8)
  const keySalt = randomBytes(8)
  return {
    value: Buffer.concat([hashPassword(password, validationSalt, userValue), validationSalt, keySalt]),
    wrappedKey: aesCbcNoPadding(hashPassword(password, keySalt, userValue), Buffer.alloc(16), fileKey)
  }
}

/** Algorithm 10: permissions, encrypted so they cannot be edited unnoticed. */
function permissionsEntry(fileKey: Buffer): Buffer {
  const perms = randomBytes(16)
  perms.writeInt32LE(PERMISSIONS_P, 0)
  perms.fill(0xff, 4, 8)
  perms.write('Tadb', 8, 'latin1')
  // One block with a zero IV is the same as the ECB mode the standard asks for.
  return aesCbcNoPadding(fileKey, Buffer.alloc(16), perms)
}

function encryptData(fileKey: Buffer, data: Uint8Array): Buffer {
  const iv = randomBytes(16)
  const cipher = createCipheriv('aes-256-cbc', fileKey, iv)
  return Buffer.concat([iv, cipher.update(data), cipher.final()])
}

function hex(bytes: Buffer): PDFHexString {
  return PDFHexString.of(bytes.toString('hex'))
}

function encryptObjectTree(obj: PDFObject, fileKey: Buffer, visited: WeakSet<PDFObject>): PDFObject {
  if (obj instanceof PDFRef) return obj

  if (obj instanceof PDFString || obj instanceof PDFHexString) {
    return hex(encryptData(fileKey, obj.asBytes()))
  }

  if (visited.has(obj)) return obj
  visited.add(obj)

  if (obj instanceof PDFArray) {
    const len = obj.size()
    for (let i = 0; i < len; i++) {
      const item = obj.get(i)
      if (!item || item instanceof PDFRef) continue
      const next = encryptObjectTree(item, fileKey, visited)
      if (next !== item) obj.set(i, next)
    }
    return obj
  }

  if (obj instanceof PDFDict) {
    for (const [key, value] of obj.entries()) {
      if (!value || value instanceof PDFRef) continue
      const next = encryptObjectTree(value, fileKey, visited)
      if (next !== value) obj.set(key, next)
    }
    return obj
  }

  if (obj instanceof PDFStream) {
    const rawContents = obj.getContents()
    encryptObjectTree(obj.dict, fileKey, visited)
    const encrypted = encryptData(fileKey, rawContents)
    obj.dict.set(PDFName.of('Length'), PDFNumber.of(encrypted.length))
    return PDFRawStream.of(obj.dict, encrypted)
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

  const fileKey = randomBytes(32)
  const user = passwordEntry(passwordBytes(userPassword), fileKey, EMPTY)
  const owner = passwordEntry(passwordBytes(effectiveOwner), fileKey, user.value)

  // PDF 1.7 readers announce AES-256 support through this extension.
  doc.catalog.set(
    PDFName.of('Extensions'),
    doc.context.obj({ ADBE: { BaseVersion: PDFName.of('1.7'), ExtensionLevel: 8 } })
  )

  // Encrypt every indirect object currently in the document BEFORE registering /Encrypt
  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    const next = encryptObjectTree(obj, fileKey, new WeakSet<PDFObject>())
    if (next !== obj) doc.context.assign(ref, next)
  }

  // Register unencrypted /Encrypt dictionary and /ID array in trailer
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
    Perms: hex(permissionsEntry(fileKey)),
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
