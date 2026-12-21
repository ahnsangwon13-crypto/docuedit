const FALLBACK_MANIFEST = {
  version: '3.4.0',
  url: 'https://github.com/ahnsangwon13-crypto/docuedit/releases/download/v3.4.0/DocuEdit.Setup.3.4.0.exe',
  sha256: '887ccc511d230eb0b59eee84112013b89cb4dc53f7bcc616e629216cdaeb61cf',
  history: [
    {
      version: '3.4.0',
      date: '2026-12-21',
      notes: [
        'Word(.docx·.doc) 문서를 내 PC에서 100% 로컬로 열어 PDF와 동일하게 편집·병합·서명할 수 있습니다.',
        '편집 중인 문서(전체 또는 현재 페이지)를 Word(.docx)로 내보내는 기능을 추가했습니다(마스킹된 개인정보 자동 제외).',
        '업데이트 완료 후에도 새 버전 알림이 반복해서 뜨던 문제를 고쳤습니다.'
      ]
    },
    {
      version: '3.3.0',
      date: '2026-12-17',
      notes: [
        '확대 시 좌우 잘림 오류 및 복사 후 창 전환 시 맨 위로 스크롤되던 문제를 고쳤습니다.',
        '커서 기준 확대·축소, 휠 페이지 이동, 텍스트 서식 바 상단 도킹, 사이드바 접기/펼치기 및 "+ 페이지 추가" 하단 고정을 적용했습니다.',
        '서명 모달(펜 굵기·색상·투명 체커보드·빈 서명 방지), 순서바꾸기 아이콘, PageUp/PageDown·Ctrl+W·Ctrl+Tab 단축키를 정비했습니다.'
      ]
    },
    {
      version: '3.2.0',
      date: '2026-12-16',
      notes: [
        '크롬 스타일 인쇄 미리보기 모달(실시간 A4 미리보기, 프린터·범위·방향·여백·컬러/흑백·양면·매수 설정 및 시스템 인쇄 창)을 추가했습니다.'
      ]
    },
    {
      version: '3.1.0',
      date: '2026-12-15',
      notes: [
        '수정한 PDF 페이지도 원본 벡터를 유지한 채 저장합니다.',
        '영역 지정 다시 읽기 → 바로 수정 연동, 방향키 1px/10px 미세 이동, 글상자 Ctrl+C/V 복제를 추가했습니다.',
        '서명 보관함 리사이즈·용량 안내, 툴바 정리, 임시 파일 정리 및 SHA-256·샌드박스 보안을 강화했습니다.'
      ]
    },
    {
      version: '3.0.0',
      date: '2026-12-15',
      notes: [
        '개인정보 마스킹·주민번호 자동 가리기, 서명 보관함·배경 투명화, 자르기, Redo, 텍스트 서식, 선택 페이지 추출, 모두 바꾸기, 자동 복구를 추가했습니다.'
      ]
    }
  ]
}

const TABS = {
  edit: {
    kicker: '01 · 글자 수정 · OCR',
    title: '원래 글꼴과 크기 그대로, 티 안 나게 수정하세요.',
    desc: '스캔본의 글자를 자동으로 인식해 드래그만으로 복사할 수 있습니다. 오타나 변경 사항이 있으면 클릭 한 번으로 원래 글꼴·굵기·색상에 맞춰 바로 고치고, 텍스트 서식 바는 상단에 깔끔하게 도킹됩니다.',
    points: [
      '등본·스캔본·워터마크 문서도 정확하게 읽는 로컬 한글 OCR',
      'PC에 설치된 한글 글꼴 자동 매칭 및 찾기 → 모두 바꾸기',
      '영역 지정 다시 읽기 결과에서 바로 수정하기 연동'
    ],
    img: './assets/shot-editor.png',
    alt: '글자 수정 및 상단 도킹 서식 바 화면'
  },
  merge: {
    kicker: '02 · 서류 합치기 · Word 호환',
    title: '흩어진 사진, PDF, Word 문서를 한 번에 정리합니다.',
    desc: 'JPG, PNG, PDF는 물론 Word(.docx·.doc) 문서까지 끌어다 놓으면 바로 열리고 하나의 PDF로 합쳐집니다. 작업한 문서는 편집 가능한 Word(.docx)로도 내보낼 수 있습니다.',
    points: [
      'Word(.docx·.doc) 로컬 열기 및 편집 가능한 Word(.docx) 내보내기',
      'Ctrl·Shift로 여러 장을 묶어 한 번에 이동·회전·삭제·PDF 추출',
      '이메일·업로드 용량에 맞춰 20MB 이하로 자동 최적화'
    ],
    img: './assets/shot-overview.png',
    alt: '순서바꾸기 전체 페이지 보기 화면'
  },
  sign: {
    kicker: '03 · 서명 보관함 · 개인정보 가리기',
    title: '자주 쓰는 도장과 서명, 주민번호 가리기까지.',
    desc: '서명을 직접 그리거나 도장 사진을 불러오면 흰 배경을 자동으로 투명하게 처리해 보관함에 저장합니다. 주민등록번호 뒷자리는 현재 페이지 또는 전체 페이지에서 한 번에 가릴 수 있습니다.',
    points: [
      '펜 굵기·색상 선택 및 투명 배경 체커보드 미리보기',
      '붙인 서명 크기 조절과 Ctrl+C / Ctrl+V 복제',
      '주민등록번호 뒷자리 자동 가리기 및 자유 마스킹'
    ],
    img: './assets/shot-signature.png',
    alt: '서명 및 도장 넣기 모달 화면'
  },
  print: {
    kicker: '04 · 인쇄 미리보기',
    title: '종이에 어떻게 앉는지 확인하고 바로 출력하세요.',
    desc: 'Ctrl+P를 누르면 크롬 스타일의 A4 인쇄 미리보기 창이 열립니다. 프린터 선택부터 페이지 범위, 방향, 여백, 흑백, 양면 설정까지 실시간 미리보기로 확인한 뒤 출력합니다.',
    points: [
      'Windows에 등록된 사내 인트라넷·네트워크 프린터 지원',
      '전체 / 현재 페이지 / 직접 지정(예: 1-3, 5) 범위 출력',
      '드라이버 세부 옵션용 시스템 인쇄 창도 바로 호출'
    ],
    img: './assets/shot-print.png',
    alt: '크롬 스타일 A4 인쇄 미리보기 화면'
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
