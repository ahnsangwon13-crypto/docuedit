// Renders a 1080x1920 30fps 18-second Instagram Reels promo video for DocuEdit Android.
// Deterministic frame-by-frame capture via headless Edge CDP piped directly to ffmpeg (H.264 + AAC).
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { connect, sleep } from './fontmatch-test/cdp.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, 'resources', 'instagram-reels')
mkdirSync(outDir, { recursive: true })
const outMp4 = join(outDir, 'docuedit-android-reels.mp4')
const audioWav = join(tmpdir(), 'docuedit-reels-audio.wav')

const ffmpeg = join(tmpdir(), 'docuedit-py', 'Lib', 'site-packages', 'imageio_ffmpeg', 'binaries', 'ffmpeg-win-x86_64-v9.0.2.exe')
if (!existsSync(ffmpeg)) throw new Error('ffmpeg not found: ' + ffmpeg)
if (!existsSync(audioWav)) throw new Error('audio not found: ' + audioWav)

const uiDir = join(tmpdir(), 'docuedit-mobile-ui')
const imgData = (file) => `data:image/png;base64,${readFileSync(file).toString('base64')}`
const iconSvg = readFileSync(join(root, 'resources', 'icon.svg'), 'utf8')
const iconData = `data:image/svg+xml;base64,${Buffer.from(iconSvg, 'utf8').toString('base64')}`

const shots = {
  home: imgData(join(uiDir, '1-home.png')),
  editMenu: imgData(join(uiDir, '2-edit-menu.png')),
  masked: imgData(join(uiDir, '4-masked.png')),
  corners: imgData(join(uiDir, '31-corners.png')),
  corrected: imgData(join(uiDir, '34-corrected.png')),
  signed: imgData(join(uiDir, '21-recoloured.png')),
  save: imgData(join(uiDir, '8-save.png'))
}

const FPS = 30
const DURATION = 18.0
const TOTAL_FRAMES = Math.round(FPS * DURATION)

const HTML = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<style>
  @import url('https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css');
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 540px; height: 960px; overflow: hidden;
    font-family: "Pretendard Variable", "Pretendard", "Malgun Gothic", sans-serif;
    word-break: keep-all; -webkit-font-smoothing: antialiased;
    background: #0f172a;
  }
  .scene {
    position: absolute; inset: 0;
    display: flex; flex-direction: column; align-items: center;
    padding: 58px 34px 40px; opacity: 0; pointer-events: none;
    overflow: hidden;
  }

  /* Backgrounds */
  .s-dark { background: radial-gradient(circle at 80% 18%, #1e3a8a 0%, transparent 48%), linear-gradient(180deg, #0b1120 0%, #111827 100%); color: #fff; }
  .s-blue { background: radial-gradient(circle at 85% 12%, #60a5fa 0%, transparent 45%), linear-gradient(160deg, #3182f6 0%, #1b64da 100%); color: #fff; }
  .s-light { background: radial-gradient(circle at 85% 10%, #dbeafe 0%, transparent 44%), linear-gradient(180deg, #f8fbff 0%, #edf3fc 100%); color: #191f28; }

  .pill {
    display: inline-flex; align-items: center; gap: 6px;
    padding: 7px 15px; border-radius: 999px; font-size: 14px; font-weight: 700;
    letter-spacing: -0.02em; margin-bottom: 16px;
  }
  .s-blue .pill { background: rgba(255,255,255,0.2); color: #fff; border: 1px solid rgba(255,255,255,0.3); }
  .s-light .pill { background: #e8f3ff; color: #1b64da; border: 1px solid #bfdbfe; }
  .s-dark .pill { background: rgba(239,68,68,0.18); color: #fca5a5; border: 1px solid rgba(248,113,113,0.4); }

  .h1 {
    text-align: center; font-size: 38px; font-weight: 800; line-height: 1.22;
    letter-spacing: -0.035em; margin-bottom: 12px;
  }
  .h1 .accent { color: #3182f6; }
  .s-blue .h1 .accent { color: #dbeafe; }
  .s-dark .h1 .accent { color: #60a5fa; }
  .sub {
    text-align: center; font-size: 16px; font-weight: 500; line-height: 1.48;
    opacity: 0.86; margin-bottom: 18px;
  }
  .chips { display: flex; flex-wrap: wrap; justify-content: center; gap: 7px; margin-bottom: 16px; }
  .chip {
    padding: 6px 12px; border-radius: 10px; font-size: 13.5px; font-weight: 700;
    background: rgba(255,255,255,0.18); border: 1px solid rgba(255,255,255,0.28); color: #fff;
  }
  .s-light .chip { background: #fff; color: #191f28; border: 1px solid #dbe4f0; box-shadow: 0 2px 8px rgba(15,23,42,0.06); }

  /* Phone frame */
  .phone-wrap {
    position: relative; width: 274px; margin-top: auto; margin-bottom: 10px;
    padding: 8px; border-radius: 30px; background: #14171f;
    box-shadow: 0 20px 50px rgba(15,23,42,0.34), inset 0 0 0 1px rgba(255,255,255,0.16);
  }
  .phone-screen {
    position: relative; width: 258px; height: 558px;
    border-radius: 23px; overflow: hidden; background: #fff;
  }
  .phone-screen img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; display: block; }

  /* Hook scene */
  #s1 { justify-content: center; padding-top: 0; }
  .hook-kicker { font-size: 20px; font-weight: 700; color: #93c5fd; margin-bottom: 16px; letter-spacing: -0.02em; }
  .hook-big { font-size: 46px; font-weight: 800; line-height: 1.24; text-align: center; letter-spacing: -0.035em; margin-bottom: 24px; }
  .warn-box {
    padding: 13px 22px; border-radius: 16px; font-size: 17px; font-weight: 700;
    background: rgba(239,68,68,0.18); border: 1px solid rgba(248,113,113,0.45); color: #fecaca;
    position: relative;
  }
  .strike-line {
    position: absolute; left: 10px; right: 10px; top: 50%; height: 3px;
    background: #ef4444; transform-origin: left center; transform: scaleX(0);
  }

  /* Scan laser & wipe bar */
  .laser {
    position: absolute; left: 0; right: 0; height: 4px;
    background: #3182f6; box-shadow: 0 0 16px 4px rgba(49,130,246,0.65);
    z-index: 6; opacity: 0;
  }
  .wipe-after {
    position: absolute; inset: 0; overflow: hidden; z-index: 4;
  }
  .wipe-line {
    position: absolute; top: 0; bottom: 0; width: 3px;
    background: #3182f6; box-shadow: 0 0 14px 3px rgba(49,130,246,0.7); z-index: 6;
  }
  .wipe-badge {
    position: absolute; top: 14px; padding: 5px 11px; border-radius: 999px;
    font-size: 11px; font-weight: 800; z-index: 7;
    box-shadow: 0 4px 12px rgba(15,23,42,0.2);
  }
  .float-toast {
    position: absolute; bottom: 26px; left: 50%; transform: translateX(-50%);
    padding: 11px 20px; border-radius: 999px; font-size: 14.5px; font-weight: 800;
    background: #191f28; color: #fff; white-space: nowrap; z-index: 12;
    box-shadow: 0 12px 28px rgba(15,23,42,0.32);
  }

  /* Swatches */
  .sw-row {
    display: flex; gap: 8px; padding: 8px 14px; border-radius: 999px;
    background: rgba(255,255,255,0.12); border: 1px solid rgba(255,255,255,0.22); margin-bottom: 12px;
  }
  .sw { width: 18px; height: 18px; border-radius: 50%; border: 1.5px solid rgba(255,255,255,0.4); }

  /* End card */
  #s6 { justify-content: center; padding-top: 0; }
  .end-icon { width: 108px; height: 108px; border-radius: 26px; margin-bottom: 20px; box-shadow: 0 22px 54px rgba(15,23,42,0.32); }
  .end-word { font-size: 48px; font-weight: 800; letter-spacing: -0.035em; margin-bottom: 12px; }
  .end-sub { font-size: 19px; font-weight: 600; color: rgba(255,255,255,0.9); text-align: center; line-height: 1.5; margin-bottom: 30px; }
  .end-cta {
    padding: 16px 34px; border-radius: 999px; background: #ffffff; color: #1b64da;
    font-size: 19px; font-weight: 800; letter-spacing: -0.02em;
    box-shadow: 0 16px 36px rgba(15,23,42,0.26); margin-bottom: 18px;
  }
  .end-url { font-size: 16px; font-weight: 700; color: #dbeafe; letter-spacing: 0.01em; }

  /* Progress bar along top */
  .progress {
    position: absolute; top: 14px; left: 20px; right: 20px; height: 3px;
    background: rgba(148,163,184,0.28); border-radius: 99px; overflow: hidden; z-index: 30;
  }
  .progress-fill { height: 100%; width: 0%; background: #3182f6; border-radius: 99px; }
</style>
</head>
<body>
  <div class="progress"><div class="progress-fill" id="prog"></div></div>

  <!-- Scene 1: Hook (0.0 - 2.8s) -->
  <section class="scene s-dark" id="s1">
    <div class="hook-kicker" id="s1k">등본 · 신분증 · 계약서</div>
    <div class="hook-big" id="s1t">아직도 웹사이트에<br/><span class="accent">올려서 편집하세요?</span></div>
    <div class="warn-box" id="s1w">
      개인정보 외부 서버 업로드 위험
      <div class="strike-line" id="s1x"></div>
    </div>
  </section>

  <!-- Scene 2: Hero Reveal (2.8 - 6.0s) -->
  <section class="scene s-blue" id="s2">
    <div class="pill">🔒 인터넷 권한 0% · 100% 오프라인</div>
    <h1 class="h1" id="s2t">휴대폰 안에서 끝내는<br/><span class="accent">모든 서류 편집</span></h1>
    <div class="chips" id="s2c">
      <span class="chip">PDF</span><span class="chip">Word</span><span class="chip">Excel</span>
      <span class="chip">PPT</span><span class="chip">한글 HWP</span><span class="chip">사진</span>
    </div>
    <div class="phone-wrap" id="s2p">
      <div class="phone-screen"><img src="${shots.editMenu}" /></div>
    </div>
  </section>

  <!-- Scene 3: Auto PII Masking (6.0 - 9.4s) -->
  <section class="scene s-light" id="s3">
    <div class="pill">개인정보 자동 가리기</div>
    <h1 class="h1" id="s3t">주민번호 뒷자리,<br/><span class="accent">원클릭 자동 가리기</span></h1>
    <p class="sub">저장한 PDF에서 원본 글자까지 완전 제거</p>
    <div class="phone-wrap" id="s3p">
      <div class="phone-screen">
        <img src="${shots.editMenu}" />
        <img src="${shots.masked}" id="s3after" style="opacity:0;" />
        <div class="laser" id="s3laser"></div>
      </div>
    </div>
    <div class="float-toast" id="s3toast" style="opacity:0;">✓ 검정·흰색 선택 · 복사·검색 완전 차단</div>
  </section>

  <!-- Scene 4: Scan Enhance Wipe (9.4 - 12.8s) -->
  <section class="scene s-light" id="s4">
    <div class="pill">스마트폰 스캔 보정</div>
    <h1 class="h1" id="s4t">비뚤게 찍은 사진도<br/><span class="accent">스캐너처럼 반듯하게</span></h1>
    <p class="sub">4모서리 자동 인식 · 그림자 제거 '깨끗하게'</p>
    <div class="phone-wrap" id="s4p">
      <div class="phone-screen">
        <img src="${shots.corners}" />
        <div class="wipe-after" id="s4wipe" style="clip-path: inset(0 100% 0 0);">
          <img src="${shots.corrected}" />
        </div>
        <div class="wipe-line" id="s4line" style="left:0%;"></div>
        <span class="wipe-badge" style="left:12px;background:#334155;color:#fff;">보정 전</span>
        <span class="wipe-badge" style="right:12px;background:#3182f6;color:#fff;">깨끗하게</span>
      </div>
    </div>
  </section>

  <!-- Scene 5: Signature + Colours + Size Limit Share (12.8 - 15.6s) -->
  <section class="scene s-dark" id="s5">
    <div class="pill" style="background:rgba(49,130,246,0.25);color:#93c5fd;border-color:rgba(96,165,250,0.45);" id="s5pill">서명 · 텍스트 · 용량 맞춤 전송</div>
    <h1 class="h1" id="s5t">투명 서명·컬러 텍스트<br/><span class="accent">2MB 압축 바로 전송</span></h1>
    <div class="sw-row" id="s5sw">
      <span class="sw" style="background:#111827"></span>
      <span class="sw" style="background:#ef4444"></span>
      <span class="sw" style="background:#f97316"></span>
      <span class="sw" style="background:#10b981"></span>
      <span class="sw" style="background:#3182f6"></span>
      <span class="sw" style="background:#8b5cf6"></span>
      <span class="sw" style="background:conic-gradient(#ef4444,#f59e0b,#10b981,#3b82f6,#8b5cf6,#ef4444)"></span>
    </div>
    <div class="phone-wrap" id="s5p">
      <div class="phone-screen">
        <img src="${shots.signed}" />
        <img src="${shots.save}" id="s5b" style="opacity:0;" />
      </div>
    </div>
  </section>

  <!-- Scene 6: End Card CTA (15.6 - 18.0s) -->
  <section class="scene s-blue" id="s6">
    <img class="end-icon" id="s6i" src="${iconData}" />
    <div class="end-word" id="s6w">DocuEdit</div>
    <div class="end-sub" id="s6s">무료 · 회원가입 없음 · 인터넷 권한 없음<br/>내 휴대폰 안에서 가장 깔끔한 서류 편집</div>
    <div class="end-cta" id="s6c">Android · Windows 무료 사용</div>
    <div class="end-url" id="s6u">docuedit.kr</div>
  </section>

  <script>
    const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
    const prog = (t, a, b) => clamp((t - a) / (b - a));
    const easeOut = (x) => 1 - Math.pow(1 - x, 3);
    const easeIO = (x) => x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
    const spring = (x) => {
      if (x <= 0) return 0;
      if (x >= 1) return 1;
      return 1 - Math.exp(-6.5 * x) * Math.cos(8 * x);
    };
    const el = (id) => document.getElementById(id);
    const sceneOp = (t, a, b) => {
      const fi = prog(t, a, a + 0.24);
      const fo = 1 - prog(t, b - 0.22, b);
      return Math.min(fi, b >= 18 ? 1 : fo);
    };

    window.renderAt = (t) => {
      el('prog').style.width = (clamp(t / 18.0) * 100).toFixed(2) + '%';

      // Scene 1: 0.0 - 2.8
      const o1 = t < 2.9 ? sceneOp(t, -0.2, 2.85) : 0;
      el('s1').style.opacity = o1;
      if (o1 > 0) {
        const k = easeOut(prog(t, 0.05, 0.55));
        const h = easeOut(prog(t, 0.3, 0.9));
        const w = spring(prog(t, 0.95, 1.55));
        el('s1k').style.opacity = k;
        el('s1k').style.transform = \`translateY(\${(1 - k) * 20}px)\`;
        el('s1t').style.opacity = h;
        el('s1t').style.transform = \`translateY(\${(1 - h) * 26}px)\`;
        el('s1w').style.opacity = clamp(prog(t, 0.95, 1.25));
        el('s1w').style.transform = \`scale(\${0.86 + 0.14 * w})\`;
        el('s1x').style.transform = \`scaleX(\${easeOut(prog(t, 1.85, 2.35))})\`;
      }

      // Scene 2: 2.8 - 6.0
      const o2 = t >= 2.65 && t < 6.1 ? sceneOp(t, 2.7, 6.05) : 0;
      el('s2').style.opacity = o2;
      if (o2 > 0) {
        const lt = t - 2.8;
        const p = easeOut(prog(lt, 0.15, 0.9));
        const drift = prog(lt, 0.8, 3.2) * 10;
        el('s2p').style.transform = \`translateY(\${(1 - p) * 90 - drift}px) scale(\${0.94 + 0.06 * p})\`;
        const chips = el('s2c').children;
        for (let i = 0; i < chips.length; i++) {
          const cp = spring(prog(lt, 0.15 + i * 0.09, 0.65 + i * 0.09));
          chips[i].style.opacity = clamp(prog(lt, 0.15 + i * 0.09, 0.35 + i * 0.09));
          chips[i].style.transform = \`translateY(\${(1 - cp) * 14}px)\`;
        }
      }

      // Scene 3: 6.0 - 9.4 (Laser scan -> Masked)
      const o3 = t >= 5.85 && t < 9.5 ? sceneOp(t, 5.9, 9.45) : 0;
      el('s3').style.opacity = o3;
      if (o3 > 0) {
        const lt = t - 6.0;
        const p = easeOut(prog(lt, 0.0, 0.65));
        el('s3p').style.transform = \`translateY(\${(1 - p) * 70}px)\`;
        const scan = prog(lt, 0.55, 1.55);
        const laser = el('s3laser');
        laser.style.opacity = scan > 0 && scan < 1 ? 1 : 0;
        laser.style.top = (scan * 100) + '%';
        el('s3after').style.opacity = prog(lt, 1.25, 1.65);
        const tp = spring(prog(lt, 1.65, 2.25));
        el('s3toast').style.opacity = clamp(prog(lt, 1.65, 1.9));
        el('s3toast').style.transform = \`translate(-50%, \${(1 - tp) * 24}px)\`;
      }

      // Scene 4: 9.4 - 12.8 (Scan Enhance Before -> After wipe)
      const o4 = t >= 9.25 && t < 12.9 ? sceneOp(t, 9.3, 12.85) : 0;
      el('s4').style.opacity = o4;
      if (o4 > 0) {
        const lt = t - 9.4;
        const p = easeOut(prog(lt, 0.0, 0.6));
        el('s4p').style.transform = \`translateY(\${(1 - p) * 70}px)\`;
        const w = easeIO(prog(lt, 0.65, 2.35));
        const pct = (w * 100).toFixed(2);
        el('s4wipe').style.clipPath = \`inset(0 \${(100 - w * 100).toFixed(2)}% 0 0)\`;
        el('s4line').style.left = pct + '%';
        el('s4line').style.opacity = w > 0.01 && w < 0.99 ? 1 : 0;
      }

      // Scene 5: 12.8 - 15.6 (Signature/Colours -> Save 2MB)
      const o5 = t >= 12.65 && t < 15.7 ? sceneOp(t, 12.7, 15.65) : 0;
      el('s5').style.opacity = o5;
      if (o5 > 0) {
        const lt = t - 12.8;
        const p = easeOut(prog(lt, 0.0, 0.55));
        el('s5p').style.transform = \`translateY(\${(1 - p) * 65}px)\`;
        const flip = easeIO(prog(lt, 1.2, 1.65));
        el('s5b').style.opacity = flip;
        const sws = el('s5sw').children;
        for (let i = 0; i < sws.length; i++) {
          const sp = spring(prog(lt, 0.1 + i * 0.06, 0.5 + i * 0.06));
          sws[i].style.transform = \`scale(\${0.4 + 0.6 * sp})\`;
        }
      }

      // Scene 6: 15.6 - 18.0 (End card)
      const o6 = t >= 15.45 ? sceneOp(t, 15.5, 18.5) : 0;
      el('s6').style.opacity = o6;
      if (o6 > 0) {
        const lt = t - 15.6;
        const ic = spring(prog(lt, 0.0, 0.65));
        const wd = easeOut(prog(lt, 0.2, 0.7));
        const ct = spring(prog(lt, 0.55, 1.15));
        el('s6i').style.transform = \`scale(\${0.65 + 0.35 * ic})\`;
        el('s6w').style.opacity = wd;
        el('s6w').style.transform = \`translateY(\${(1 - wd) * 18}px)\`;
        el('s6s').style.opacity = easeOut(prog(lt, 0.35, 0.85));
        el('s6c').style.opacity = clamp(prog(lt, 0.55, 0.8));
        el('s6c').style.transform = \`scale(\${0.85 + 0.15 * ct})\`;
        el('s6u').style.opacity = easeOut(prog(lt, 0.75, 1.15));
      }
      return true;
    };
  </script>
</body>
</html>`

const server = createServer((_req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.end(HTML)
}).listen(5195)

const edge = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find(existsSync)
const browser = spawn(
  edge,
  ['--headless=new', '--disable-gpu', '--remote-debugging-port=9395', '--no-first-run', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'de-reels-'))}`, 'http://127.0.0.1:5195/index.html'],
  { stdio: 'ignore' }
)

const enc = spawn(
  ffmpeg,
  [
    '-y',
    '-f', 'image2pipe',
    '-vcodec', 'mjpeg',
    '-framerate', String(FPS),
    '-i', 'pipe:0',
    '-i', audioWav,
    '-c:v', 'libx264',
    '-preset', 'medium',
    '-crf', '18',
    '-vf', 'scale=in_range=full:out_range=tv,format=yuv420p',
    '-color_range', 'tv',
    '-colorspace', 'bt709',
    '-color_primaries', 'bt709',
    '-color_trc', 'bt709',
    '-c:a', 'aac',
    '-b:a', '192k',
    '-shortest',
    '-movflags', '+faststart',
    outMp4
  ],
  { stdio: ['pipe', 'ignore', 'pipe'] }
)

let ffErr = ''
enc.stderr.on('data', (d) => { ffErr += d.toString() })

try {
  const cdp = await connect(9395)
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 540,
    height: 960,
    deviceScaleFactor: 2,
    mobile: false
  })
  await sleep(900)
  await cdp.evaluate('document.fonts ? document.fonts.ready.then(() => true) : true')

  const t0 = Date.now()
  for (let f = 0; f < TOTAL_FRAMES; f += 1) {
    const sec = f / FPS
    await cdp.evaluate(`window.renderAt(${sec.toFixed(4)})`)
    const shot = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 94 })
    const buf = Buffer.from(shot.result.data, 'base64')
    if (!enc.stdin.write(buf)) {
      await new Promise((ok) => enc.stdin.once('drain', ok))
    }
    if ((f + 1) % 90 === 0 || f === TOTAL_FRAMES - 1) {
      console.log(`Rendered ${f + 1}/${TOTAL_FRAMES} frames (${((Date.now() - t0) / 1000).toFixed(1)}s)`)
    }
  }
  enc.stdin.end()
  const code = await new Promise((ok) => enc.on('close', ok))
  if (code !== 0) throw new Error(`ffmpeg failed (${code}): ${ffErr.slice(-500)}`)
  console.log('Reels MP4 ready:', outMp4, `${(statSync(outMp4).size / (1024 * 1024)).toFixed(2)} MB`)
} finally {
  browser.kill()
  server.close()
}
process.exit(0)
