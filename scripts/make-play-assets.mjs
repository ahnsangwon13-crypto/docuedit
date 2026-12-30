// Renders 5 Google Play phone screenshots (1080x1920) + 1 Feature Graphic (1024x500)
// using headless Edge for crisp Korean typography and real DocuEdit Mobile 1.3.0 UI captures.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { connect, sleep } from './fontmatch-test/cdp.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, 'resources', 'play-store-screenshots')
mkdirSync(outDir, { recursive: true })

const uiDir = join(tmpdir(), 'docuedit-mobile-ui')

const imgData = (file) => `data:image/png;base64,${readFileSync(file).toString('base64')}`
const iconSvg = readFileSync(join(root, 'resources', 'icon.svg'), 'utf8')
const iconData = `data:image/svg+xml;base64,${Buffer.from(iconSvg, 'utf8').toString('base64')}`

const shots = {
  editMenu: imgData(join(uiDir, '2-edit-menu.png')),
  masked: imgData(join(uiDir, '4-masked.png')),
  corners: imgData(join(uiDir, '31-corners.png')),
  corrected: imgData(join(uiDir, '34-corrected.png')),
  signed: imgData(join(uiDir, '21-recoloured.png')),
  save: imgData(join(uiDir, '8-save.png'))
}

const BASE_CSS = `
  @import url('https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css');
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 100%; height: 100%; overflow: hidden;
    font-family: "Pretendard Variable", "Pretendard", "Malgun Gothic", "Apple SD Gothic Neo", sans-serif;
    word-break: keep-all;
    -webkit-font-smoothing: antialiased;
  }
  .slide {
    width: 1080px; height: 1920px; position: relative; overflow: hidden;
    display: flex; flex-direction: column; align-items: center;
    padding: 72px 64px 48px;
  }
  .bg-light {
    background: radial-gradient(circle at 82% 8%, #dbeafe 0%, rgba(219,234,254,0) 42%),
                radial-gradient(circle at 12% 88%, #e0f2fe 0%, rgba(224,242,254,0) 46%),
                linear-gradient(180deg, #f8fbff 0%, #eef4fc 100%);
    color: #191f28;
  }
  .bg-blue {
    background: radial-gradient(circle at 86% 12%, #60a5fa 0%, rgba(96,165,250,0) 45%),
                radial-gradient(circle at 10% 85%, #1d4ed8 0%, rgba(29,78,216,0) 50%),
                linear-gradient(160deg, #3182f6 0%, #1b64da 100%);
    color: #ffffff;
  }
  .bg-slate {
    background: radial-gradient(circle at 85% 10%, #2563eb33 0%, transparent 45%),
                radial-gradient(circle at 15% 85%, #38bdf822 0%, transparent 48%),
                linear-gradient(180deg, #111827 0%, #1e293b 100%);
    color: #ffffff;
  }
  .top-pill {
    display: inline-flex; align-items: center; gap: 12px;
    padding: 13px 26px; border-radius: 999px;
    font-size: 27px; font-weight: 700; letter-spacing: -0.02em;
    margin-bottom: 26px;
  }
  .bg-light .top-pill { background: #e8f3ff; color: #1b64da; border: 1px solid #bfdbfe; }
  .bg-blue .top-pill { background: rgba(255,255,255,0.18); color: #ffffff; border: 1px solid rgba(255,255,255,0.28); }
  .bg-slate .top-pill { background: rgba(49,130,246,0.2); color: #93c5fd; border: 1px solid rgba(96,165,250,0.35); }
  .pill-dot { width: 11px; height: 11px; border-radius: 50%; background: currentColor; }
  .title {
    text-align: center; font-size: 72px; font-weight: 800; line-height: 1.2;
    letter-spacing: -0.035em; margin-bottom: 20px;
  }
  .title .accent { color: #3182f6; }
  .bg-blue .title .accent { color: #dbeafe; }
  .bg-slate .title .accent { color: #60a5fa; }
  .sub {
    text-align: center; font-size: 31px; font-weight: 500; line-height: 1.46;
    letter-spacing: -0.02em; max-width: 900px; margin-bottom: 28px;
  }
  .bg-light .sub { color: #4e5968; }
  .bg-blue .sub { color: rgba(255,255,255,0.88); }
  .bg-slate .sub { color: #cbd5e1; }
  .chips {
    display: flex; flex-wrap: wrap; justify-content: center; gap: 12px;
    margin-bottom: 34px;
  }
  .chip {
    padding: 11px 22px; border-radius: 14px; font-size: 25px; font-weight: 700;
    letter-spacing: -0.015em;
  }
  .bg-light .chip { background: #ffffff; color: #191f28; border: 1px solid #dbe4f0; box-shadow: 0 4px 14px rgba(15,23,42,0.05); }
  .bg-blue .chip { background: rgba(255,255,255,0.16); color: #ffffff; border: 1px solid rgba(255,255,255,0.28); }
  .bg-slate .chip { background: rgba(255,255,255,0.09); color: #f8fafc; border: 1px solid rgba(255,255,255,0.16); }

  /* Full-height visible smartphone frame (536px wide -> ~1160px tall, fits 100% cleanly!) */
  .stage {
    position: relative; width: 100%; flex: 1;
    display: flex; justify-content: center; align-items: center;
  }
  .phone {
    position: relative; width: 536px;
    padding: 15px; border-radius: 54px;
    background: #14171f;
    box-shadow: 0 34px 80px rgba(15, 23, 42, 0.34), 0 8px 24px rgba(15, 23, 42, 0.16), inset 0 0 0 2px rgba(255,255,255,0.15);
  }
  .phone-screen {
    position: relative; border-radius: 41px; overflow: hidden;
    background: #ffffff;
  }
  .phone-screen img { display: block; width: 100%; height: auto; }
  .camera-hole {
    position: absolute; top: 12px; left: 50%; transform: translateX(-50%);
    width: 15px; height: 15px; border-radius: 50%; background: #0b0d12; z-index: 5;
  }

  /* Compact floating callout cards positioned at outer flanks so document stays readable */
  .float-card {
    position: absolute; z-index: 10;
    background: #ffffff; color: #191f28;
    border-radius: 22px; padding: 16px 22px;
    box-shadow: 0 18px 44px rgba(15,23,42,0.22), 0 2px 6px rgba(15,23,42,0.08);
    border: 1px solid rgba(226,232,240,0.9);
    display: flex; align-items: center; gap: 14px;
  }
  .float-icon {
    width: 46px; height: 46px; border-radius: 14px; flex: none;
    display: grid; place-items: center; font-size: 22px; font-weight: 800;
  }
  .float-text strong { display: block; font-size: 22px; font-weight: 800; letter-spacing: -0.02em; line-height: 1.25; }
  .float-text span { display: block; font-size: 18px; font-weight: 500; color: #4e5968; margin-top: 2px; }

  /* Dual phones for scan before/after */
  .dual-stage {
    position: relative; width: 100%; flex: 1;
    display: flex; justify-content: center; align-items: center;
  }
  .phone.small { width: 452px; padding: 13px; border-radius: 48px; }
  .phone.small .phone-screen { border-radius: 36px; }
  .phone.before {
    position: absolute; left: 10px; top: 96px;
    transform: rotate(-3.5deg); opacity: 0.96;
  }
  .phone.after {
    position: absolute; right: 10px; top: 24px; z-index: 4;
    transform: rotate(2deg);
    box-shadow: 0 42px 96px rgba(15, 23, 42, 0.36), inset 0 0 0 2px rgba(255,255,255,0.2);
  }
  .tag-badge {
    position: absolute; top: -22px; left: 28px; z-index: 8;
    padding: 9px 20px; border-radius: 999px; font-size: 23px; font-weight: 800;
    box-shadow: 0 10px 24px rgba(15,23,42,0.18);
  }
  .tag-before { background: #334155; color: #f8fafc; }
  .tag-after { background: #3182f6; color: #ffffff; }
  .arrow-pill {
    position: absolute; left: 50%; top: 440px; transform: translate(-50%, -50%);
    z-index: 12; width: 88px; height: 88px; border-radius: 50%;
    background: #3182f6; color: #fff; display: grid; place-items: center;
    box-shadow: 0 16px 36px rgba(49,130,246,0.45), 0 0 0 8px #eef4fc;
  }

  /* Swatch row */
  .swatches {
    display: flex; gap: 14px; align-items: center;
    background: rgba(255,255,255,0.12); padding: 14px 24px; border-radius: 999px;
    border: 1px solid rgba(255,255,255,0.22); margin-bottom: 24px;
  }
  .sw { width: 34px; height: 34px; border-radius: 50%; border: 2px solid rgba(255,255,255,0.35); }
  .sw.rainbow { background: conic-gradient(#ef4444, #f59e0b, #10b981, #3b82f6, #8b5cf6, #ec4899, #ef4444); }

  /* Feature Graphic 1024x500 */
  .feature {
    width: 1024px; height: 500px; position: relative; overflow: hidden;
    background: radial-gradient(circle at 75% 20%, #60a5fa 0%, rgba(96,165,250,0) 48%),
                linear-gradient(130deg, #1b64da 0%, #3182f6 52%, #1d4ed8 100%);
    color: #ffffff; display: flex; align-items: center; padding: 0 60px;
  }
  .fg-left { width: 540px; z-index: 4; }
  .fg-brand { display: flex; align-items: center; gap: 16px; margin-bottom: 22px; }
  .fg-brand img { width: 64px; height: 64px; border-radius: 16px; box-shadow: 0 10px 26px rgba(15,23,42,0.28); }
  .fg-wordmark { font-size: 40px; font-weight: 800; letter-spacing: -0.03em; }
  .fg-title { font-size: 48px; font-weight: 800; line-height: 1.24; letter-spacing: -0.035em; margin-bottom: 18px; }
  .fg-sub { font-size: 21px; font-weight: 500; color: rgba(255,255,255,0.88); line-height: 1.48; margin-bottom: 24px; }
  .fg-pills { display: flex; flex-wrap: wrap; gap: 8px; }
  .fg-pill {
    padding: 7px 14px; border-radius: 10px; font-size: 16px; font-weight: 700;
    background: rgba(255,255,255,0.18); border: 1px solid rgba(255,255,255,0.28);
  }
  .fg-right { position: absolute; right: 26px; top: 36px; width: 410px; height: 500px; }
  .fg-phone {
    position: absolute; width: 230px; padding: 9px; border-radius: 30px;
    background: #14171f; box-shadow: 0 24px 60px rgba(10, 20, 48, 0.45);
  }
  .fg-phone img { display: block; width: 100%; border-radius: 22px; }
  .fg-phone.p1 { right: 155px; top: 34px; transform: rotate(-7deg); z-index: 2; }
  .fg-phone.p2 { right: 12px; top: 4px; transform: rotate(5deg); z-index: 3; }
`

const PAGES = [
  {
    name: '01-all-in-one.png',
    width: 1080,
    height: 1920,
    html: `
      <div class="slide bg-blue">
        <div class="top-pill"><span class="pill-dot"></span>Android · 100% 기기 내 오프라인 처리</div>
        <h1 class="title">휴대폰에서 끝내는<br/>모든 서류 편집</h1>
        <p class="sub">PDF부터 워드·엑셀·PPT·한글(HWP)·사진까지<br/>서버 전송 없이 한곳에서 열고 합치세요.</p>
        <div class="chips">
          <span class="chip">PDF</span>
          <span class="chip">Word</span>
          <span class="chip">Excel</span>
          <span class="chip">PPT</span>
          <span class="chip">한글 HWP</span>
          <span class="chip">사진</span>
        </div>
        <div class="stage">
          <div class="phone">
            <div class="phone-screen"><div class="camera-hole"></div><img src="${shots.editMenu}" /></div>
          </div>
          <div class="float-card" style="left: -12px; top: 88px;">
            <div class="float-icon" style="background:#e8f3ff;color:#1b64da;">🔒</div>
            <div class="float-text"><strong>인터넷 권한 없음</strong><span>외부 서버 전송 0%</span></div>
          </div>
          <div class="float-card" style="right: -12px; bottom: 260px;">
            <div class="float-icon" style="background:#ecfdf5;color:#059669;">✓</div>
            <div class="float-text"><strong>8가지 문서 지원</strong><span>DOC·XLS·HWP 포함</span></div>
          </div>
        </div>
      </div>`
  },
  {
    name: '02-pii-masking.png',
    width: 1080,
    height: 1920,
    html: `
      <div class="slide bg-light">
        <div class="top-pill"><span class="pill-dot"></span>개인정보 자동 가리기</div>
        <h1 class="title">주민번호 뒷자리,<br/><span class="accent">한 번에 자동 가리기</span></h1>
        <p class="sub">주민번호·전화·계좌를 자동으로 찾아 가리고,<br/>저장한 PDF에서 원본 글자까지 완전히 제거합니다.</p>
        <div class="chips">
          <span class="chip">자동 인식 마스킹</span>
          <span class="chip">검정 · 흰색 선택</span>
          <span class="chip">복사 · 검색 완전 차단</span>
        </div>
        <div class="stage">
          <div class="phone">
            <div class="phone-screen"><div class="camera-hole"></div><img src="${shots.masked}" /></div>
          </div>
          <div class="float-card" style="right: -12px; bottom: 320px;">
            <div class="float-icon" style="background:#111827;color:#ffffff;">■</div>
            <div class="float-text"><strong>선만 그어도 깔끔하게</strong><span>글자 줄에 자동 맞춤</span></div>
          </div>
        </div>
      </div>`
  },
  {
    name: '03-scan-enhance.png',
    width: 1080,
    height: 1920,
    html: `
      <div class="slide bg-light">
        <div class="top-pill"><span class="pill-dot"></span>스마트폰 스캔 보정</div>
        <h1 class="title">비뚤게 찍은 사진도<br/><span class="accent">스캐너처럼 반듯하게</span></h1>
        <p class="sub">종이 4모서리를 자동으로 찾아 펴고,<br/>어두운 그림자를 지워 하얀 문서로 바꿉니다.</p>
        <div class="chips">
          <span class="chip">4모서리 자동 인식</span>
          <span class="chip">그림자 제거</span>
          <span class="chip">깨끗하게 · 흑백</span>
        </div>
        <div class="dual-stage">
          <div class="phone small before">
            <span class="tag-badge tag-before">보정 전</span>
            <div class="phone-screen"><img src="${shots.corners}" /></div>
          </div>
          <div class="arrow-pill">
            <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 5l7 7-7 7"/></svg>
          </div>
          <div class="phone small after">
            <span class="tag-badge tag-after">깨끗하게 보정</span>
            <div class="phone-screen"><img src="${shots.corrected}" /></div>
          </div>
        </div>
      </div>`
  },
  {
    name: '04-text-signature.png',
    width: 1080,
    height: 1920,
    html: `
      <div class="slide bg-slate">
        <div class="top-pill"><span class="pill-dot"></span>텍스트 입력 · 투명 서명</div>
        <h1 class="title">투명 서명과 텍스트를<br/><span class="accent">원하는 색으로 자유롭게</span></h1>
        <p class="sub">배경 없는 깔끔한 손글씨 서명과 컬러 텍스트를<br/>손가락으로 끌어 원하는 위치에 딱 맞추세요.</p>
        <div class="swatches">
          <span class="sw" style="background:#111827"></span>
          <span class="sw" style="background:#ef4444"></span>
          <span class="sw" style="background:#f97316"></span>
          <span class="sw" style="background:#10b981"></span>
          <span class="sw" style="background:#3182f6"></span>
          <span class="sw" style="background:#8b5cf6"></span>
          <span class="sw" style="background:#ffffff"></span>
          <span class="sw rainbow"></span>
        </div>
        <div class="stage">
          <div class="phone">
            <div class="phone-screen"><div class="camera-hole"></div><img src="${shots.signed}" /></div>
          </div>
          <div class="float-card" style="left: -12px; bottom: 260px;">
            <div class="float-icon" style="background:#e8f3ff;color:#1b64da;">✎</div>
            <div class="float-text"><strong>투명 배경 서명</strong><span>기기 내 보관 · 즉시 재사용</span></div>
          </div>
        </div>
      </div>`
  },
  {
    name: '05-compress-share.png',
    width: 1080,
    height: 1920,
    html: `
      <div class="slide bg-light">
        <div class="top-pill"><span class="pill-dot"></span>PDF 용량 맞춤 · 즉시 공유</div>
        <h1 class="title">첨부 용량에 딱 맞춰<br/><span class="accent">카톡·메일로 바로 전송</span></h1>
        <p class="sub">2 · 5 · 10 · 20MB 목표 용량을 고르면 자동으로 줄이고,<br/>페이지 순서 정리 후 바로 공유할 수 있습니다.</p>
        <div class="chips">
          <span class="chip">2 · 5 · 10 · 20MB</span>
          <span class="chip">드래그 순서 변경</span>
          <span class="chip">회원가입 없음 · 무료</span>
        </div>
        <div class="stage">
          <div class="phone">
            <div class="phone-screen"><div class="camera-hole"></div><img src="${shots.save}" /></div>
          </div>
          <div class="float-card" style="left: -12px; top: 96px;">
            <div class="float-icon" style="background:#e8f3ff;color:#1b64da;">⚡</div>
            <div class="float-text"><strong>제출 제한 통과</strong><span>원하는 MB 이하 자동 압축</span></div>
          </div>
        </div>
      </div>`
  },
  {
    name: 'feature-graphic-1024x500.png',
    width: 1024,
    height: 500,
    html: `
      <div class="feature">
        <div class="fg-left">
          <div class="fg-brand">
            <img src="${iconData}" alt="DocuEdit" />
            <span class="fg-wordmark">DocuEdit</span>
          </div>
          <h1 class="fg-title">휴대폰에서 끝내는<br/>오프라인 서류 편집기</h1>
          <p class="fg-sub">인터넷 권한 0% · 개인정보 자동 가리기 · 스캔 보정 · 서명 · 용량 줄이기</p>
          <div class="fg-pills">
            <span class="fg-pill">PDF</span>
            <span class="fg-pill">Word</span>
            <span class="fg-pill">Excel</span>
            <span class="fg-pill">PPT</span>
            <span class="fg-pill">한글 HWP</span>
            <span class="fg-pill">사진</span>
          </div>
        </div>
        <div class="fg-right">
          <div class="fg-phone p1"><img src="${shots.masked}" /></div>
          <div class="fg-phone p2"><img src="${shots.editMenu}" /></div>
        </div>
      </div>`
  }
]

const server = createServer((req, res) => {
  const idx = Number(new URL(req.url || '/', 'http://127.0.0.1').searchParams.get('i') ?? 0)
  const page = PAGES[idx] ?? PAGES[0]
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.end(`<!doctype html><html lang="ko"><head><meta charset="utf-8"><style>${BASE_CSS}</style></head><body>${page.html}</body></html>`)
}).listen(5194)

const edge = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find(existsSync)
const child = spawn(
  edge,
  ['--headless=new', '--disable-gpu', '--remote-debugging-port=9394', '--no-first-run', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'de-play-'))}`, 'http://127.0.0.1:5194/index.html?i=0'],
  { stdio: 'ignore' }
)

try {
  const cdp = await connect(9394)
  await cdp.send('Page.enable')
  for (let i = 0; i < PAGES.length; i += 1) {
    const p = PAGES[i]
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: p.width,
      height: p.height,
      deviceScaleFactor: 1,
      mobile: false
    })
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:5194/index.html?i=${i}` })
    await sleep(800)
    await cdp.evaluate('document.fonts ? document.fonts.ready.then(() => true) : true')
    await sleep(200)
    const dest = join(outDir, p.name)
    await cdp.screenshot(dest)
    console.log('Wrote', dest, `${p.width}x${p.height}`)
  }
} finally {
  child.kill()
  server.close()
}
process.exit(0)
