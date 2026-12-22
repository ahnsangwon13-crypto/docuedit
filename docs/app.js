const FALLBACK_MANIFEST = {
  version: '4.0.2',
  url: 'https://github.com/ahnsangwon13-crypto/docuedit/releases/download/v4.0.2/DocuEdit.Setup.4.0.2.exe',
  sha256: '63c88767d3c44a26c84825f55854ca458609bf79aa61d90ccee3302ea7adfa76',
  history: [
    {
      version: '4.0.2',
      date: '2026-12-22',
      notes: [
        '체크/기호 스탬프(✓·○·✕)·형광펜·도형에 컬러 피커를 추가하고, 배치된 개체 선택 시 상단 바에서 색상을 즉시 변경할 수 있게 했습니다.'
      ]
    },
    {
      version: '4.0.0',
      date: '2026-12-22',
      notes: [
        'Excel·PowerPoint·한글(HWPX/HWP) 로컬 열기 및 PDF 합치기 지원',
        'PDF 목표 용량 선택(2/5/10/20MB)·비밀번호 암호화/해제·분할 저장, 스캔 보정(그림자 제거·원근 펴기), 워터마크·페이지 번호 추가',
        '기호 스탬프(✓·○·✕)·형광펜·도형 주석, 확장 개인정보 자동 가리기(OCR 완전 차단), 연속 스크롤·PDF 목차·라이트 테마·영어 UI 추가'
      ]
    },
    {
      version: '3.4.0',
      date: '2026-12-21',
      notes: [
        'Word(.docx·.doc) 100% 로컬 열기·합치기 및 Word(.docx) 변환 저장(가린 개인정보 제외)을 추가했습니다.',
        '업데이트 완료 후 알림이 반복되던 2차 인스턴스 번들 롤백 버그를 고쳤습니다.'
      ]
    },
    {
      version: '3.3.0',
      date: '2026-12-17',
      notes: [
        '확대 시 좌우 잘림 오류 및 복사 후 창 전환 시 스크롤 초기화 버그를 고쳤습니다.',
        '커서 기준 확대, 휠 페이지 이동, 텍스트 서식 바 상단 도킹, 사이드바 접기·푸터 고정, 서명 모달 체커보드·펜 설정을 추가했습니다.'
      ]
    },
    {
      version: '3.2.0',
      date: '2026-12-16',
      notes: [
        '크롬 스타일 A4 실시간 인쇄 미리보기 모달을 추가했습니다.'
      ]
    }
  ]
}

const TABS = {
  edit: {
    kicker: '01 · OCR 수정 · 주석 · 워터마크',
    title: '원래 글꼴 그대로 고치고, 주석과 워터마크까지 한 번에.',
    desc: '스캔본 글자를 자동 인식해 드래그만으로 복사하고, 클릭 한 번으로 PC에 설치된 원래 글꼴·크기·색상에 맞춰 수정합니다. 체크/기호 스탬프(✓·○·✕), 형광펜, 화살표·도형에 원하는 컬러코드 색상을 고르고, 워터마크와 페이지 번호도 일괄 적용할 수 있습니다.',
    points: [
      'PC 설치 한글 글꼴 자동 매칭 & 찾기 → 모두 바꾸기',
      '기호 스탬프(✓·○·✕)·형광펜·도형 컬러 피커 자유 색상 선택',
      '대각선·타일 워터마크 & 자동 페이지 번호 일괄 삽입'
    ],
    img: './assets/shot-annotated.png',
    alt: '주석, 워터마크, 페이지 번호 적용 편집 화면'
  },
  merge: {
    kicker: '02 · 오피스·한글 합치기 · 암호 · 분할',
    title: 'PDF, Word, Excel, PPT, 한글(HWPX)을 한곳에서 합치고 관리합니다.',
    desc: '다양한 오피스·한글·이미지 문서를 내 PC에서 로컬로 열어 하나의 PDF로 합치거나 편집 가능한 Word(.docx)로 내보냅니다. 2·5·10·20MB 목표 용량 압축, 비밀번호 암호화/해제, 1쪽·N쪽·범위 분할 저장까지 한 번에 해결합니다.',
    points: [
      'PDF·Word·Excel·PowerPoint·한글(HWPX/HWP)·JPG·PNG 로컬 통합',
      '원본 유지 / 20MB / 10MB / 5MB / 2MB 목표 용량 맞춤 압축',
      'PDF 비밀번호 설정·암호 해제 저장 & 1쪽/N쪽/범위 분할 저장'
    ],
    img: './assets/shot-pdf-save.png',
    alt: 'PDF 용량 선택, 비밀번호 설정, 분할 저장 모달 화면'
  },
  scan: {
    kicker: '03 · 스마트폰 스캔 보정 · 원근 펴기',
    title: '휴대폰으로 비뚤게 찍은 서류도 스캐너처럼 깨끗하게.',
    desc: '어둡고 그림자 진 스마트폰 촬영 사진을 클릭 한 번으로 하얀 종이처럼 맑게 보정합니다. 4개 모서리를 끌어 비뚤어진 원근을 반듯하게 펴고, 선명한 흑백 문서로 바꾼 뒤 글자 인식(OCR) 정확도까지 높일 수 있습니다.',
    points: [
      '로컬 조명 보정으로 회색 그림자 제거 ("문서 깔끔하게")',
      '4모서리 드래그 원근 펴기 & 밝기·대비·선명한 흑백 필터',
      '보정 적용 시 원클릭 실행 취소 및 자동 OCR 재인식 지원'
    ],
    img: './assets/shot-scan.png',
    alt: '스마트폰 사진 스캔 보정 및 4모서리 원근 펴기 화면'
  },
  sign: {
    kicker: '04 · 서명 보관함 · 개인정보 자동 가리기',
    title: '민감한 개인정보는 원클릭으로 가리고, 복사·검색까지 완전 차단.',
    desc: '주민등록번호 뒷자리뿐 아니라 전화번호, 계좌번호, 사업자등록번호, 이메일을 원하는 항목만 골라 한 번에 가립니다. 가려진 글자는 인식 텍스트에서도 제거되어 복사·검색·Word 내보내기 시 유출되지 않습니다. 자주 쓰는 서명·직인은 흰 배경을 투명하게 보관함에 저장해 꺼내 씁니다.',
    points: [
      '주민번호·전화·계좌·사업자·이메일 원클릭 자동 마스킹',
      '가려진 영역의 OCR 텍스트 자동 제거로 복사·검색 유출 원천 차단',
      '펜 굵기·색상 선택, 투명 체커보드 미리보기 및 서명 보관함'
    ],
    img: './assets/shot-signature.png',
    alt: '서명 보관함 모달과 주민번호 자동 가리기 화면'
  },
  print: {
    kicker: '05 · 크롬 스타일 A4 인쇄 미리보기',
    title: '종이에 어떻게 앉는지 확인하고 바로 출력하세요.',
    desc: 'Ctrl+P를 누르면 A4 실시간 인쇄 미리보기 창이 열립니다. 프린터 선택부터 페이지 범위, 방향, 여백, 흑백, 양면 설정까지 미리 보면서 바로 출력합니다.',
    points: [
      'Windows에 등록된 사내 인트라넷·네트워크 프린터 지원',
      '전체 / 현재 페이지 / 직접 지정(예: 1-3, 5) 범위 출력',
      '드라이버 세부 옵션용 시스템 인쇄 창도 바로 호출'
    ],
    img: './assets/shot-print.png',
    alt: '크롬 스타일 A4 인쇄 미리보기 화면'
  },
  view: {
    kicker: '06 · 연속 스크롤 · 라이트 테마 · 한/영 지원',
    title: '긴 문서는 연속 스크롤과 목차로, 원하는 테마와 언어로.',
    desc: '수십 쪽짜리 계약서·매뉴얼도 크롬처럼 연속 스크롤과 PDF 내장 목차(북마크)로 빠르게 탐색합니다. 작업 환경에 맞춰 다크/라이트 테마와 한국어/English 인터페이스를 즉시 전환할 수 있습니다.',
    points: [
      '단일 페이지 / 연속 스크롤 보기 전환 & PDF 목차(북마크) 탭',
      '눈이 편한 다크 테마 & 밝은 사무실용 라이트 테마 즉시 전환',
      '한국어 / English 다국어 UI 및 커서 기준 확대·축소'
    ],
    img: './assets/shot-light-en.png',
    alt: '라이트 테마, 영어 UI, 연속 스크롤 보기 화면'
  }
}

function applyManifest(data) {
  const version = data.version || FALLBACK_MANIFEST.version
  const url = data.url || FALLBACK_MANIFEST.url
  const sha256 = data.sha256 || FALLBACK_MANIFEST.sha256
  const fileName = decodeURIComponent(url.split('/').pop() || `DocuEdit.Setup.${version}.exe`)

  document.querySelectorAll('.js-version').forEach((el) => {
    el.textContent = `v${version}`
  })
  document.querySelectorAll('.js-download').forEach((el) => {
    el.setAttribute('href', url)
  })
  document.querySelectorAll('.js-filename').forEach((el) => {
    el.textContent = fileName
  })
  const hashEl = document.querySelector('.js-sha256')
  if (hashEl && sha256) hashEl.textContent = sha256

  const list = document.querySelector('.js-history')
  const history = Array.isArray(data.history) && data.history.length ? data.history.slice(0, 5) : FALLBACK_MANIFEST.history
  if (list) {
    list.innerHTML = ''
    for (const item of history) {
      const li = document.createElement('li')
      li.className = 'release-item'

      const meta = document.createElement('div')
      meta.className = 'release-meta'
      const ver = document.createElement('span')
      ver.className = 'release-ver'
      ver.textContent = `v${item.version}`
      const date = document.createElement('span')
      date.className = 'release-date'
      date.textContent = item.date || ''
      meta.append(ver, date)

      const notes = document.createElement('ul')
      notes.className = 'release-notes'
      for (const note of item.notes || []) {
        const n = document.createElement('li')
        n.textContent = note
        notes.append(n)
      }

      li.append(meta, notes)
      list.append(li)
    }
  }
}

function setupTabs() {
  const buttons = document.querySelectorAll('.tab-btn')
  const kicker = document.querySelector('.js-tab-kicker')
  const title = document.querySelector('.js-tab-title')
  const desc = document.querySelector('.js-tab-desc')
  const points = document.querySelector('.js-tab-points')
  const img = document.querySelector('.js-tab-img')

  buttons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.getAttribute('data-tab')
      const data = TABS[key]
      if (!data) return
      buttons.forEach((b) => {
        const active = b === btn
        b.classList.toggle('active', active)
        b.setAttribute('aria-selected', String(active))
      })
      if (kicker) kicker.textContent = data.kicker
      if (title) title.textContent = data.title
      if (desc) desc.textContent = data.desc
      if (points) {
        points.innerHTML = ''
        for (const text of data.points) {
          const li = document.createElement('li')
          li.textContent = text
          points.append(li)
        }
      }
      if (img) {
        img.setAttribute('src', data.img)
        img.setAttribute('alt', data.alt)
      }
    })
  })
}

function setupHashCopy() {
  const btn = document.querySelector('.js-copy-hash')
  const hashEl = document.querySelector('.js-sha256')
  if (!btn || !hashEl) return
  btn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(hashEl.textContent.trim())
      btn.textContent = '복사됨'
      window.setTimeout(() => {
        btn.textContent = '복사'
      }, 1600)
    } catch {
      /* ignore */
    }
  })
}

async function fetchLatestRelease() {
  let base = FALLBACK_MANIFEST
  try {
    const localRes = await fetch('./release.json', { cache: 'no-cache' })
    if (localRes.ok) {
      const localData = await localRes.json()
      base = { ...FALLBACK_MANIFEST, ...localData }
      if (typeof base.sizeBytes === 'number') {
        const mb = Math.round(base.sizeBytes / (1024 * 1024))
        document.querySelectorAll('.js-size').forEach((el) => {
          el.textContent = `${mb} MB`
        })
      }
      applyManifest(base)
    }
  } catch {
    /* keep fallback */
  }
  try {
    const res = await fetch('https://api.github.com/repos/ahnsangwon13-crypto/docuedit/releases/latest', {
      headers: { Accept: 'application/vnd.github+json' }
    })
    if (!res.ok) return
    const rel = await res.json()
    const tag = typeof rel.tag_name === 'string' ? rel.tag_name.replace(/^v/i, '') : ''
    const assets = Array.isArray(rel.assets) ? rel.assets : []
    const exe = assets.find((a) => /\.exe$/i.test(a.name || ''))
    if (exe && typeof exe.size === 'number') {
      const mb = Math.round(exe.size / (1024 * 1024))
      document.querySelectorAll('.js-size').forEach((el) => {
        el.textContent = `${mb} MB`
      })
    }
    if (tag && exe?.browser_download_url) {
      applyManifest({
        ...base,
        version: tag,
        url: exe.browser_download_url
      })
    }
  } catch {
    /* keep base */
  }
}

applyManifest(FALLBACK_MANIFEST)
setupTabs()
setupHashCopy()
void fetchLatestRelease()
