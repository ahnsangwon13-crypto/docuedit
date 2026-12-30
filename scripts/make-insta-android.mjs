// Renders 5 Instagram 4:5 (1080x1350) carousel promo cards for DocuEdit Android (1.3.0)
// using headless Edge and real mobile 1.3.0 UI captures.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { connect, sleep } from './fontmatch-test/cdp.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, 'resources', 'instagram-android')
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

const CSS = `
  @import url('https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css');
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 1080px; height: 1350px; overflow: hidden;
    font-family: "Pretendard Variable", "Pretendard", "Malgun Gothic", "Apple SD Gothic Neo", sans-serif;
    word-break: keep-all;
    -webkit-font-smoothing: antialiased;
  }
  .card {
    width: 1080px; height: 1350px; position: relative; overflow: hidden;
    display: flex; flex-direction: column; padding: 64px 68px 56px;
  }
  .bg-blue {
    background: radial-gradient(circle at 86% 14%, #60a5fa 0%, rgba(96,165,250,0) 46%),
                radial-gradient(circle at 12% 90%, #1d4ed8 0%, rgba(29,78,216,0) 52%),
                linear-gradient(155deg, #3182f6 0%, #1b64da 100%);
    color: #ffffff;
  }
  .bg-light {
    background: radial-gradient(circle at 88% 8%, #dbeafe 0%, rgba(219,234,254,0) 44%),
                linear-gradient(180deg, #f8fbff 0%, #eef4fc 100%);
    color: #191f28;
  }
  .bg-dark {
    background: radial-gradient(circle at 85% 12%, rgba(49,130,246,0.28) 0%, transparent 48%),
                linear-gradient(175deg, #0f172a 0%, #1e293b 100%);
    color: #ffffff;
  }

  /* Header row */
  .head {
    display: flex; align-items: center; justify-content: space-between;
    margin-bottom: 34px; z-index: 5;
  }
  .brand { display: inline-flex; align-items: center; gap: 12px; }
  .brand img { width: 42px; height: 42px; border-radius: 11px; box-shadow: 0 6px 16px rgba(15,23,42,0.18); }
  .brand span { font-size: 27px; font-weight: 800; letter-spacing: -0.03em; }
  .bg-light .brand .em { color: #3182f6; }
  .bg-blue .brand .em { color: #dbeafe; }
  .bg-dark .brand .em { color: #60a5fa; }
  .page-pill {
    padding: 9px 20px; border-radius: 999px; font-size: 21px; font-weight: 700;
    letter-spacing: -0.01em;
  }
  .bg-blue .page-pill { background: rgba(255,255,255,0.18); border: 1px solid rgba(255,255,255,0.3); color: #fff; }
  .bg-light .page-pill { background: #e8f3ff; border: 1px solid #bfdbfe; color: #1b64da; }
  .bg-dark .page-pill { background: rgba(255,255,255,0.1); border: 1px solid rgba(255,255,255,0.18); color: #cbd5e1; }

  .h1 {
    font-size: 62px; font-weight: 800; line-height: 1.22; letter-spacing: -0.035em;
    margin-bottom: 18px; z-index: 5;
  }
  .h1 .accent { color: #3182f6; }
  .bg-blue .h1 .accent { color: #dbeafe; }
  .bg-dark .h1 .accent { color: #60a5fa; }
  .sub {
    font-size: 28px; font-weight: 500; line-height: 1.48; letter-spacing: -0.02em;
    margin-bottom: 28px; z-index: 5;
  }
  .bg-light .sub { color: #4e5968; }
  .bg-blue .sub { color: rgba(255,255,255,0.9); }
  .bg-dark .sub { color: #cbd5e1; }

  .chips { display: flex; flex-wrap: wrap; gap: 10px; margin-bottom: 28px; z-index: 5; }
  .chip {
    padding: 9px 18px; border-radius: 12px; font-size: 22px; font-weight: 700;
  }
  .bg-light .chip { background: #fff; border: 1px solid #dbe4f0; color: #191f28; box-shadow: 0 3px 10px rgba(15,23,42,0.04); }
  .bg-blue .chip { background: rgba(255,255,255,0.16); border: 1px solid rgba(255,255,255,0.28); color: #fff; }
  .bg-dark .chip { background: rgba(255,255,255,0.1); border: 1px solid rgba(255,255,255,0.18); color: #f8fafc; }

  /* Phone frames */
  .phone {
    padding: 12px; border-radius: 42px; background: #14171f;
    box-shadow: 0 28px 66px rgba(15,23,42,0.34), inset 0 0 0 1.5px rgba(255,255,255,0.16);
  }
  .phone img { display: block; width: 100%; height: auto; border-radius: 32px; }

  /* Card 1 cover layout */
  .cover-badge {
    display: inline-flex; align-items: center; gap: 10px; align-self: flex-start;
    padding: 12px 22px; border-radius: 16px; margin-bottom: 24px;
    background: rgba(255,255,255,0.18); border: 1px solid rgba(255,255,255,0.3);
    font-size: 24px; font-weight: 700;
  }
  .cover-stage {
    position: relative; flex: 1; display: flex; justify-content: center; align-items: flex-start;
    margin-top: 8px;
  }
  .cover-phone {
    width: 470px; transform: translateY(10px);
  }
  .cover-float {
    position: absolute; background: #ffffff; color: #191f28;
    border-radius: 22px; padding: 16px 22px; z-index: 8;
    box-shadow: 0 18px 42px rgba(15,23,42,0.26);
    display: flex; align-items: center; gap: 12px;
  }
  .cover-float strong { display: block; font-size: 21px; font-weight: 800; }
  .cover-float span { display: block; font-size: 17px; color: #4e5968; margin-top: 2px; }
  .cover-footer {
    position: absolute; left: 68px; right: 68px; bottom: 38px; z-index: 12;
    display: flex; justify-content: space-between; align-items: center;
  }
  .swipe-pill {
    padding: 12px 24px; border-radius: 999px;
    background: rgba(15,23,42,0.78); backdrop-filter: blur(8px);
    color: #fff; font-size: 21px; font-weight: 700;
    border: 1px solid rgba(255,255,255,0.2);
  }

  /* Card 2 split layout */
  .split {
    display: grid; grid-template-columns: 1fr 358px; gap: 36px;
    align-items: center; flex: 1;
  }
  .feature-list { display: flex; flex-direction: column; gap: 16px; }
  .f-item {
    background: #ffffff; border: 1px solid #dbe4f0; border-radius: 24px;
    padding: 22px 24px; box-shadow: 0 8px 24px rgba(15,23,42,0.05);
  }
  .f-item .k {
    display: inline-block; font-size: 18px; font-weight: 800; color: #3182f6;
    background: #e8f3ff; padding: 5px 12px; border-radius: 8px; margin-bottom: 10px;
  }
  .f-item strong { display: block; font-size: 26px; font-weight: 800; letter-spacing: -0.025em; margin-bottom: 6px; color: #191f28; }
  .f-item p { font-size: 20.5px; line-height: 1.45; color: #4e5968; }

  /* Card 3 scan before/after */
  .ba-wrap {
    position: relative; flex: 1; display: flex; justify-content: center; gap: 68px; align-items: center;
    padding: 12px 0 0;
  }
  .ba-col { position: relative; width: 356px; }
  .ba-tag {
    position: absolute; top: -18px; left: 24px; z-index: 8;
    padding: 8px 18px; border-radius: 999px; font-size: 21px; font-weight: 800;
    box-shadow: 0 8px 20px rgba(15,23,42,0.18);
  }
  .ba-arrow {
    position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%);
    z-index: 10; width: 76px; height: 76px; border-radius: 50%;
    background: #3182f6; color: #fff; display: grid; place-items: center;
    box-shadow: 0 14px 32px rgba(49,130,246,0.45), 0 0 0 8px #eef4fc;
  }
  .stat-bar {
    margin-top: 18px; padding: 17px 26px; border-radius: 20px;
    background: #ffffff; border: 1px solid #dbe4f0;
    display: flex; justify-content: space-between; align-items: center;
    font-size: 21px; font-weight: 700; color: #191f28;
  }
  .stat-bar .hi { color: #1b64da; font-weight: 800; }

  /* Card 4 dual dark phones */
  .dark-dual {
    flex: 1; display: grid; grid-template-columns: 1fr 1fr; gap: 32px;
    align-items: center; margin-top: 0;
  }
  .dark-col { display: flex; flex-direction: column; align-items: center; gap: 14px; }
  .dark-label {
    padding: 8px 20px; border-radius: 999px; font-size: 20px; font-weight: 700;
    background: rgba(255,255,255,0.12); border: 1px solid rgba(255,255,255,0.2); color: #e2e8f0;
  }
  .dark-phone { width: 348px; }
  .sw-row {
    display: flex; gap: 10px; align-items: center; align-self: flex-start;
    padding: 10px 18px; border-radius: 999px;
    background: rgba(255,255,255,0.1); border: 1px solid rgba(255,255,255,0.18);
    margin-bottom: 16px;
  }
  .sw { width: 26px; height: 26px; border-radius: 50%; border: 2px solid rgba(255,255,255,0.35); }

  /* Card 5 CTA */
  .cta-center {
    flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center;
    text-align: center;
  }
  .cta-icon {
    width: 136px; height: 136px; border-radius: 34px; margin-bottom: 28px;
    box-shadow: 0 24px 60px rgba(15,23,42,0.3);
  }
  .cta-grid {
    width: 100%; display: grid; grid-template-columns: 1fr 1fr; gap: 18px;
    margin: 26px 0 38px;
  }
  .cta-tile {
    background: rgba(255,255,255,0.14); border: 1px solid rgba(255,255,255,0.26);
    border-radius: 22px; padding: 24px 26px; text-align: left;
  }
  .cta-tile strong { display: block; font-size: 26px; font-weight: 800; margin-bottom: 6px; }
  .cta-tile span { display: block; font-size: 20px; color: rgba(255,255,255,0.86); }
  .cta-btn {
    padding: 22px 52px; border-radius: 999px; background: #ffffff; color: #1b64da;
    font-size: 30px; font-weight: 800; letter-spacing: -0.025em;
    box-shadow: 0 20px 48px rgba(15,23,42,0.28); margin-bottom: 18px;
  }
  .cta-note { font-size: 22px; font-weight: 600; color: #dbeafe; }
`

const header = (num, total) => `
  <div class="head">
    <div class="brand">
      <img src="${iconData}" alt="" />
      <span>Docu<span class="em">Edit</span></span>
    </div>
    <div class="page-pill">Android · ${num} / ${total}</div>
  </div>`

const CARDS = [
  {
    name: '01-cover.png',
    html: `
      <div class="card bg-blue">
        ${header(1, 5)}
        <h1 class="h1">등본·신분증·계약서,<br/>아직도 웹에 올려서<br/><span class="accent">편집하세요?</span></h1>
        <div class="cover-badge">🔒 인터넷 권한 0% · 휴대폰 안에서 100% 오프라인 편집</div>
        <div class="cover-stage">
          <div class="phone cover-phone"><img src="${shots.editMenu}" /></div>
          <div class="cover-float" style="left: 0; top: 96px;">
            <span style="font-size:32px;">📄</span>
            <div><strong>8가지 서류 지원</strong><span>PDF·Word·Excel·PPT·HWP</span></div>
          </div>
          <div class="cover-float" style="right: 0; top: 270px;">
            <span style="font-size:32px;">✨</span>
            <div><strong>회원가입 없음 · 무료</strong><span>설치 즉시 바로 편집</span></div>
          </div>
        </div>
        <div class="cover-footer">
          <span style="font-size:22px;font-weight:700;color:#dbeafe;">docuedit.kr</span>
          <span class="swipe-pill">밀어서 기능 보기 →</span>
        </div>
      </div>`
  },
  {
    name: '02-formats-mask.png',
    html: `
      <div class="card bg-light">
        ${header(2, 5)}
        <h1 class="h1">모든 서류를 한 번에 열고<br/><span class="accent">주민번호 자동 가리기</span></h1>
        <div class="chips">
          <span class="chip">PDF</span><span class="chip">DOCX·DOC</span>
          <span class="chip">XLSX·XLS</span><span class="chip">PPTX·PPT</span>
          <span class="chip">HWPX·HWP</span><span class="chip">사진</span>
        </div>
        <div class="split">
          <div class="feature-list">
            <div class="f-item">
              <span class="k">자동 인식</span>
              <strong>주민번호·전화·계좌 원클릭</strong>
              <p>여러 페이지에 흩어진 개인정보를 한 번에 찾아 깔끔하게 가립니다.</p>
            </div>
            <div class="f-item">
              <span class="k">완전 제거</span>
              <strong>복사·검색 유출 원천 차단</strong>
              <p>단순 덮어쓰기가 아니라 저장된 PDF에서 원본 글자를 완전히 지웁니다.</p>
            </div>
            <div class="f-item">
              <span class="k">검정 · 흰색</span>
              <strong>선만 그어도 줄에 딱 맞춤</strong>
              <p>가릴 글자 위에 선을 그으면 네모나고 반듯하게 자동 정렬됩니다.</p>
            </div>
          </div>
          <div class="phone"><img src="${shots.masked}" /></div>
        </div>
      </div>`
  },
  {
    name: '03-scan-enhance.png',
    html: `
      <div class="card bg-light">
        ${header(3, 5)}
        <h1 class="h1">비뚤고 어두운 서류 사진,<br/><span class="accent">스캐너처럼 반듯하게</span></h1>
        <p class="sub">종이 4모서리를 자동으로 찾아 펴고 그림자를 지워 하얀 문서로 바꿉니다.</p>
        <div class="ba-wrap">
          <div class="ba-col">
            <span class="ba-tag" style="background:#334155;color:#fff;">보정 전</span>
            <div class="phone"><img src="${shots.corners}" /></div>
          </div>
          <div class="ba-arrow">
            <svg width="42" height="42" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 5l7 7-7 7"/></svg>
          </div>
          <div class="ba-col">
            <span class="ba-tag" style="background:#3182f6;color:#fff;">깨끗하게 보정</span>
            <div class="phone"><img src="${shots.corrected}" /></div>
          </div>
        </div>
        <div class="stat-bar">
          <span>4모서리 자동 인식 · 원근 펴기 · 그림자 제거</span>
          <span class="hi">원클릭 되돌리기 지원</span>
        </div>
      </div>`
  },
  {
    name: '04-sign-compress.png',
    html: `
      <div class="card bg-dark">
        ${header(4, 5)}
        <h1 class="h1">투명 서명·컬러 텍스트부터<br/><span class="accent">2MB 압축 바로 전송까지</span></h1>
        <div class="sw-row">
          <span style="font-size:19px;font-weight:700;color:#cbd5e1;margin-right:4px;">11가지 색 + 컬러피커</span>
          <span class="sw" style="background:#111827"></span>
          <span class="sw" style="background:#ef4444"></span>
          <span class="sw" style="background:#f97316"></span>
          <span class="sw" style="background:#10b981"></span>
          <span class="sw" style="background:#3182f6"></span>
          <span class="sw" style="background:#8b5cf6"></span>
          <span class="sw" style="background:conic-gradient(#ef4444,#f59e0b,#10b981,#3b82f6,#8b5cf6,#ef4444)"></span>
        </div>
        <div class="dark-dual">
          <div class="dark-col">
            <span class="dark-label">투명 서명 & 컬러 텍스트</span>
            <div class="phone dark-phone"><img src="${shots.signed}" /></div>
          </div>
          <div class="dark-col">
            <span class="dark-label">2·5·10·20MB 맞춤 전송</span>
            <div class="phone dark-phone"><img src="${shots.save}" /></div>
          </div>
        </div>
      </div>`
  },
  {
    name: '05-cta.png',
    html: `
      <div class="card bg-blue">
        ${header(5, 5)}
        <div class="cta-center">
          <img class="cta-icon" src="${iconData}" alt="DocuEdit" />
          <h1 class="h1" style="margin-bottom:14px;">민감한 서류일수록<br/>내 휴대폰 안에서 안전하게.</h1>
          <p class="sub" style="margin-bottom:10px;">PDF·오피스·한글 합치기, 가리기, 스캔 보정, 서명, 압축까지</p>
          <div class="cta-grid">
            <div class="cta-tile">
              <strong>🔒 인터넷 권한 0%</strong>
              <span>외부 서버 전송 없이 기기 내 처리</span>
            </div>
            <div class="cta-tile">
              <strong>⚡ 회원가입 없음 · 무료</strong>
              <span>광고·로그인 없이 설치 즉시 사용</span>
            </div>
            <div class="cta-tile">
              <strong>📄 8가지 문서 호환</strong>
              <span>PDF·Word·Excel·PPT·HWP·사진</span>
            </div>
            <div class="cta-tile">
              <strong>💻 PC 버전도 무료</strong>
              <span>Microsoft Store · docuedit.kr</span>
            </div>
          </div>
          <div class="cta-btn">DocuEdit 무료로 써보기</div>
          <div class="cta-note">docuedit.kr · Android & Windows</div>
        </div>
      </div>`
  }
]

const server = createServer((req, res) => {
  const idx = Number(new URL(req.url || '/', 'http://127.0.0.1').searchParams.get('i') ?? 0)
  const card = CARDS[idx] ?? CARDS[0]
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.end(`<!doctype html><html lang="ko"><head><meta charset="utf-8"><style>${CSS}</style></head><body>${card.html}</body></html>`)
}).listen(5196)

const edge = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find(existsSync)
const child = spawn(
  edge,
  ['--headless=new', '--disable-gpu', '--remote-debugging-port=9396', '--no-first-run', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'de-ig-'))}`, 'http://127.0.0.1:5196/index.html?i=0'],
  { stdio: 'ignore' }
)

try {
  const cdp = await connect(9396)
  await cdp.send('Page.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1080,
    height: 1350,
    deviceScaleFactor: 1,
    mobile: false
  })
  for (let i = 0; i < CARDS.length; i += 1) {
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:5196/index.html?i=${i}` })
    await sleep(750)
    await cdp.evaluate('document.fonts ? document.fonts.ready.then(() => true) : true')
    await sleep(200)
    const dest = join(outDir, CARDS[i].name)
    await cdp.screenshot(dest)
    console.log('Wrote', dest)
  }
} finally {
  child.kill()
  server.close()
}
process.exit(0)
