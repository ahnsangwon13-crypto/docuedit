// Prints the made-up document the tests use: node mobile/test/make-sample.mjs <out.pdf>
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const out = resolve(process.argv[2])
mkdirSync(dirname(out), { recursive: true })
const dir = mkdtempSync(join(tmpdir(), 'de-sample-'))
const row = (a, b, c) => `<tr><th>${a}</th><td>${b}</td><td>${c}</td></tr>`
writeFileSync(
  join(dir, 'sample.html'),
  `<!doctype html><meta charset="utf-8"><style>@page{size:A4;margin:22mm}body{font:15px/1.9 "Malgun Gothic"}h1{text-align:center;letter-spacing:.5em;margin:0 0 28px}table{width:100%;border-collapse:collapse;margin:18px 0}th,td{border:1px solid #889;padding:9px 12px;text-align:left}th{background:#eef2f8;width:22%}.f{margin-top:40px;text-align:center}</style>
  <h1>세대원 확인서</h1><p>아래와 같이 세대 구성을 확인합니다. (예시 문서)</p>
  <table><tr><th>관계</th><th>성명</th><th>주민등록번호</th></tr>${row('본인', '홍길동', '850315-1234567')}${row('배우자', '김예시', '870922-2345678')}${row('자녀', '홍보기', '150704-3456789')}</table>
  <p>주소: 서울특별시 중구 세종대로 110</p><p>연락처: 010-1234-5678</p><p>제출 목적: 임대차 계약 서류 제출</p><p class="f">2026년 12월 28일</p>`
)
const edge = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find(existsSync)
spawnSync(edge, ['--headless', '--disable-gpu', '--no-pdf-header-footer', `--user-data-dir=${join(dir, 'edge')}`, `--print-to-pdf=${out}`, pathToFileURL(join(dir, 'sample.html')).href], { timeout: 60_000 })
if (!existsSync(out)) throw new Error('Edge did not print the sample')
