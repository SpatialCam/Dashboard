// 빌드 전 검사: 보안 규칙(HANDOFF 6절)에서 금지한 API·패턴이 src/ 와 index.html 에 없는지 확인한다.
// 의존성 없는 단순 텍스트 검사 — 리뷰를 대신하지는 않지만, 실수로 들어간 금지 API 를 빌드에서 막는다.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = new URL('..', import.meta.url).pathname;

const RULES = [
  { re: /dangerouslySetInnerHTML/, why: 'XSS (6.3)' },
  { re: /\.(innerHTML|outerHTML)\b/, why: 'XSS (6.3)' },
  { re: /insertAdjacentHTML/, why: 'XSS (6.3)' },
  { re: /\beval\s*\(/, why: 'XSS (6.3)' },
  { re: /new\s+Function\s*\(/, why: 'XSS (6.3)' },
  { re: /set(Timeout|Interval)\s*\(\s*['"`]/, why: 'string timer (6.3)' },
  { re: /\b(localStorage|sessionStorage|indexedDB)\b/, why: 'JS storage (6.1)' },
  { re: /document\.cookie\s*=(?!=)/, why: 'writing cookies from JS (6.1)' },
  { re: /access_token/, why: 'login body token must be ignored (6.1)' },
  { re: /serviceWorker/, why: 'no service worker (1)' },
  { re: /setAttribute\(\s*['"]style['"]/, why: 'CSP style (6.4)' },
  { re: /\sstyle=\{/, why: 'prefer class-based CSS (6.4)' },
  { re: /https?:\/\/(?!www\.w3\.org\/2000\/svg)/, why: 'no hard-coded absolute URLs / CDNs (6.4, 6.8)' },
];

const HTML_RULES = [
  { re: /<script(?![^>]*\bsrc=)[^>]*>/i, why: 'inline <script> (6.4)' },
  { re: /\sstyle\s*=/i, why: 'style attribute (6.4)' },
  { re: /<style[\s>]/i, why: '<style> tag (6.4)' },
  { re: /https?:\/\//i, why: 'external resource (6.4)' },
];

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.(ts|tsx|css)$/.test(name)) out.push(path);
  }
  return out;
}

const problems = [];

function scan(path, rules) {
  const lines = readFileSync(path, 'utf8').split('\n');
  lines.forEach((line, i) => {
    for (const { re, why } of rules) {
      if (re.test(line)) problems.push(`${relative(root, path)}:${i + 1}  ${why}\n    ${line.trim()}`);
    }
  });
}

for (const file of walk(join(root, 'src'))) scan(file, RULES);
scan(join(root, 'index.html'), HTML_RULES);

if (problems.length) {
  console.error(`check-forbidden: ${problems.length} problem(s)\n` + problems.join('\n'));
  process.exit(1);
}
console.log('check-forbidden: ok');
