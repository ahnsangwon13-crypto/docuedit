import { correctPlaceToken, correctPlaceWords, isKnownPlace } from '../src/renderer/src/lib/placeNames.ts'
import { joinWords } from '../src/renderer/src/lib/ocrSelect.ts'
import type { OcrWord } from '../src/renderer/src/types.ts'

const cases: Array<[string, string]> = [
  ['광명뢰4길', '광명로14길'],
  ['대전뢰4길', '대전로14길'],
  ['광명료4길', '광명로14길'],
  ['광주팡역시', '광주광역시'],
  ['광주통힙.특별시', '광주통합특별시'],
  ['의료원', '의료원'],
  ['자료', '자료'],
  ['진료', '진료'],
  ['문화원뢰4번길', '문화원로14번길'],
  ['도마뢰4길', '도마로14길'],
  ['송리로14변길', '송리로14번길'],
  ['광주광역시', '광주광역시'],
  ['대전로', '대전로'],
  ['안녕하세요', '안녕하세요'],
  ['당시', '당시'],
  ['바로', '바로'],
  ['도시', '도시'],
  ['대전뢰99길', '대전로199길'],
  ['회사', '회사'],
  ['힙합', '힙합'],
  ['사송로', '사송로'],
  ['사직로', '사직로'],
  ['경상남도', '경상남도'],
  ['양산시', '양산시'],
  ['동면', '동면'],
  ['삼선로', '삼선로'],
  ['4이동', '401동'],
  ['12이호', '1201호'],
  ['401동', '401동'],
  ['김 소희', '김소희'],
  ['서해구', '서해구'],
  ['검단구', '검단구'],
  ['제물포구', '제물포구'],
  ['영종구', '영종구'],
  ['만세구', '만세구'],
  ['효행구', '효행구'],
  ['병점구', '병점구'],
  ['동탄구', '동탄구'],
  ['인천황역시', '인천광역시'],
  ['청라구', '청라구'],
  ['서하구', '서하구']
]

function word(text: string, x: number, width = 40): OcrWord {
  return { text, x, y: 10, width, height: 20, line: 0 }
}

let failed = 0

const corrected = correctPlaceWords([word('김', 0, 22), word('소희', 28, 48), word('4', 120, 16), word('이', 140, 18), word('동', 160, 20)])
const joined = joinWords(corrected)
if (joined !== '김소희 401동') {
  failed += 1
  console.log(`FAIL script join -> ${joined} (expected 김소희 401동)`)
} else {
  console.log('ok script join -> 김소희 401동')
}

const unit = corrected.find((item) => item.text === '401동')
if (unit?.raw !== '4이동') {
  failed += 1
  console.log(`FAIL raw kept for 401동 -> ${unit?.raw} (expected 4이동)`)
} else {
  console.log('ok raw kept for 401동 -> 4이동')
}
const untouched = correctPlaceWords([word('사송로', 0, 60), word('안녕하세요', 80, 90)])
if (untouched.some((item) => item.raw !== undefined) || untouched.map((item) => item.text).join(' ') !== '사송로 안녕하세요') {
  failed += 1
  console.log('FAIL unchanged words must not carry raw text')
} else {
  console.log('ok unchanged words carry no raw text')
}
const incheonSeohae = joinWords(correctPlaceWords([word('인천광역시', 0, 90), word('서해구', 100, 60)]))
if (incheonSeohae !== '인천광역시 서해구') {
  failed += 1
  console.log(`FAIL incheon 서해구 -> ${incheonSeohae} (expected 인천광역시 서해구)`)
} else {
  console.log('ok incheon 서해구 -> 인천광역시 서해구')
}
const incheonSameCity = joinWords(correctPlaceWords([word('인천광역시', 0, 90), word('서하구', 100, 60)]))
if (incheonSameCity !== '인천광역시 서해구') {
  failed += 1
  console.log(`FAIL incheon same-city fix -> ${incheonSameCity} (expected 인천광역시 서해구)`)
} else {
  console.log('ok incheon same-city fix -> 인천광역시 서해구')
}
const incheonNoBusan = joinWords(correctPlaceWords([word('인천광역시', 0, 90), word('금청구', 100, 60)]))
if (incheonNoBusan !== '인천광역시 금청구') {
  failed += 1
  console.log(`FAIL cross-city guard -> ${incheonNoBusan} (expected 인천광역시 금청구)`)
} else {
  console.log('ok cross-city guard -> 인천광역시 금청구')
}
const busanSaha = joinWords(correctPlaceWords([word('부산광역시', 0, 90), word('서하구', 100, 60)]))
if (busanSaha !== '부산광역시 사하구') {
  failed += 1
  console.log(`FAIL same-city fix -> ${busanSaha} (expected 부산광역시 사하구)`)
} else {
  console.log('ok same-city fix -> 부산광역시 사하구')
}
for (const [input, expected] of cases) {
  const actual = correctPlaceToken(input)
  const ok = actual === expected
  if (!ok) failed += 1
  console.log(`${ok ? 'ok' : 'FAIL'} ${input} -> ${actual} (expected ${expected})`)
}

if (!isKnownPlace('광주광역시') || !isKnownPlace('대전로14길') || !isKnownPlace('대전로')) {
  failed += 1
  console.log('FAIL gazetteer missing a required name')
}

if (failed > 0) {
  console.error(`${failed} failed`)
  process.exit(1)
}
console.log('place-name tests passed')
