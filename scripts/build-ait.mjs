// 앱인토스(Apps in Toss) 배포용 웹 번들 디렉토리(dist-ait/)를 생성한다.
// 1) @apps-in-toss/web-framework를 단일 브라우저 ESM(dist-ait/vendor/apps-in-toss.js)으로 번들한다.
// 2) 토스 WebView 검수 기준에 맞게 dist-ait/index.html 핀치줌을 비활성화하고 PWA manifest 링크를 제거한다.
// 3) maplibre-gl-worker.mjs 내 globalThis.eval() 폴백을 제거해 토스 보안/번들 심사를 통과시킨다.

import { cpSync, rmSync, existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'dist-ait');
const ENTRIES = ['index.html', 'styles', 'src', 'icons', 'vendor'];

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

for (const entry of ENTRIES) {
  const from = path.join(root, entry);
  if (!existsSync(from)) {
    console.error(`없는 항목: ${entry}`);
    process.exit(1);
  }
  cpSync(from, path.join(out, entry), {
    recursive: true,
    filter: (src) => !/README\.md$/i.test(src),
  });
}

await build({
  entryPoints: ['@apps-in-toss/web-framework'],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['es2020'],
  minify: true,
  outfile: path.join(out, 'vendor', 'apps-in-toss.js'),
});

const indexPath = path.join(out, 'index.html');
let html = readFileSync(indexPath, 'utf8');
html = html.replace(
  /<meta\s+name="viewport"\s+content="[^"]*"\s*\/?>/,
  '<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover" />'
);
html = html.replace(/<link\s+rel="manifest"\s+href="manifest\.webmanifest"\s*\/?>\r?\n?/i, '');
html = html.replace(/worker-src 'self' blob:;/, "worker-src 'self' blob:; child-src 'self' blob:;");
writeFileSync(indexPath, html, 'utf8');

const mlWorkerPath = path.join(out, 'vendor', 'maplibre-gl-worker.mjs');
let mlWorker = readFileSync(mlWorkerPath, 'utf8');
const evalFallback =
  'if(/^[ \\t]*(import|export)\\s/m.test(n)){let e=URL.createObjectURL(new Blob([n],{type:`text/javascript`}));try{await import(e)}finally{URL.revokeObjectURL(e)}return}globalThis.eval(n)';
const safeBlobLoad =
  '{let u=URL.createObjectURL(new Blob([n],{type:`text/javascript`}));try{await import(u)}finally{URL.revokeObjectURL(u)}return}';
if (!mlWorker.includes(evalFallback)) {
  console.error('maplibre-gl-worker.mjs 에서 eval 폴백 패턴을 찾지 못했습니다');
  process.exit(1);
}
mlWorker = mlWorker.replace(evalFallback, safeBlobLoad);
writeFileSync(mlWorkerPath, mlWorker, 'utf8');
execFileSync(process.execPath, ['--check', mlWorkerPath], { stdio: 'inherit' });

// 전체 JS/MJS 번들 내 eval() 잔존 검사
function walk(dir) {
  const res = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) res.push(...walk(full));
    else if (/\.(m?js)$/i.test(name)) res.push(full);
  }
  return res;
}
for (const jsFile of walk(out)) {
  const code = readFileSync(jsFile, 'utf8');
  if (/\beval\s*\(/.test(code)) {
    console.error(`eval() 호출 발견: ${jsFile}`);
    process.exit(1);
  }
}

console.log('dist-ait/ 생성 완료 (@apps-in-toss/web-framework 번들, eval 0건 검증)');
