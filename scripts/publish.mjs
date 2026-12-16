#!/usr/bin/env node
/**
 * تزامن ونشر تطبيقات سلوى.
 *
 * الفكرة: الأرقام اللي بتظهر في الصفحة (الإصدار والحجم والتاريخ) مش مكتوبة بالإيد.
 * السكربت بيقراها من الملفات الفعلية وبيكتبها بين علامتين في index.html:
 *   <!-- meta:samsung --> ... <!-- /meta:samsung -->
 *   <!-- meta:android --> ... <!-- /meta:android -->
 * وبيحدّث samsung-version.json من config.xml اللي جوه SalwaMovies.wgt نفسه،
 * فالصفحة والتلفزيون والملفات كلهم بيقولوا نفس الكلام.
 *
 * الاستخدام:
 *   node scripts/publish.mjs                 # تزامن: يكتب samsung-version.json ويحدّث سطر الإصدار
 *   node scripts/publish.mjs --verify        # فحص فقط، بيرجع بكود خطأ لو فيه أي اختلاف
 *   node scripts/publish.mjs --upload --apk-version 89
 *                                            # يرفع الـAPK كـSalwaMovies-89.apk على release أندرويد
 *                                            # (محتاج GitHub CLI متثبت ومسجّل: gh auth login)
 *
 * المتطلبات: Node 18 أو أحدث (بيستخدم fetch). مفيش أي مكتبات خارجية.
 */
import { readFileSync, writeFileSync, statSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WGT = 'SalwaMovies.wgt';
const APK = 'SalwaMovies.apk';
const VERSION_FILE = 'samsung-version.json';
const PAGE = 'index.html';
const RELEASE = {
  owner: 'ahmedmahdy223310-source',
  // التطبيق بيدوّر على release في salwa-movies-install الأول، وبعدين في salwa-iptv-pro-download.
  // الإصدارات من 1.3 وطالع كلها في salwa-movies-install، فالسكربت بيقرا ويكتب هناك.
  repo: 'salwa-movies-install',
  tag: 'salwa-movies-latest',
};
const MB = 1048576;

const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const opt = (f) => (args.indexOf(f) >= 0 ? args[args.indexOf(f) + 1] : undefined);
const mode = has('--verify') ? 'verify' : has('--upload') ? 'upload' : 'sync';

const say = (...a) => console.log(...a);
const warn = (...a) => console.warn('تحذير:', ...a);

/* ---------------------------- قراءة ملفات الحزم ---------------------------- */

// بيقرا ملف واحد من جوه ZIP من غير أي مكتبة خارجية (store أو deflate).
function zipEntry(buf, wanted) {
  let eocd = -1;
  const stop = Math.max(0, buf.length - 66000);
  for (let i = buf.length - 22; i >= stop; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('ZIP: مش لاقي نهاية الفهرس');
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) throw new Error('ZIP: فهرس تالف');
    const method = buf.readUInt16LE(off + 10);
    const compSize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    const name = buf.toString('utf8', off + 46, off + 46 + nameLen);
    if (name === wanted) {
      const lNameLen = buf.readUInt16LE(localOff + 26);
      const lExtraLen = buf.readUInt16LE(localOff + 28);
      const start = localOff + 30 + lNameLen + lExtraLen;
      const data = buf.subarray(start, start + compSize);
      return method === 0 ? data : inflateRawSync(data);
    }
    off += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error(`ZIP: ${wanted} مش موجود`);
}

// إصدار حزمة سامسونج من config.xml جواها، مش من أي رقم مكتوب بالإيد.
function wgtVersion() {
  const xml = zipEntry(readFileSync(join(ROOT, WGT)), 'config.xml').toString('utf8');
  const attr = xml.match(/<widget[^>]*\sversion="([^"]+)"/);
  const child = xml.match(/<version>\s*([^<\s]+)\s*<\/version>/);
  const v = (attr?.[1] ?? child?.[1] ?? '').trim();
  if (!/^\d+\.\d+\.\d+$/.test(v)) throw new Error(`رقم الإصدار في config.xml جوه ${WGT} مش صالح: "${v}"`);
  return v;
}

function sha256(rel) {
  return 'sha256:' + createHash('sha256').update(readFileSync(join(ROOT, rel))).digest('hex');
}

// تاريخ آخر تغيير للملف: من git لو متاح، وإلا تاريخ تعديل الملف.
function lastUpdated(rel) {
  try {
    const out = execFileSync('git', ['log', '-1', '--format=%ad', '--date=short', '--', rel], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(out)) return out;
  } catch { /* مش ريبو git */ }
  return statSync(join(ROOT, rel)).mtime.toISOString().slice(0, 10);
}

/* ------------------------------- تنسيق الأرقام ------------------------------ */

const AR_DATE = new Intl.DateTimeFormat('ar-EG-u-ca-gregory-nu-latn', {
  day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
});
const formatDate = (iso) => AR_DATE.format(new Date(`${iso}T00:00:00Z`));
const formatSize = (bytes) => `${(bytes / MB).toFixed(1)} ميجابايت`;

/* -------------------------- إصدار أندرويد من الـrelease ------------------------- */

async function fetchRelease() {
  const url = `https://api.github.com/repos/${RELEASE.owner}/${RELEASE.repo}/releases/tags/${RELEASE.tag}`;
  const headers = { accept: 'application/vnd.github+json', 'user-agent': 'salwa-publish' };
  if (process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`GitHub API ${res.status} ${res.statusText}`);
  return res.json();
}

// التطبيق بيقرا أعلى رقم في أسماء الملفات: SalwaMovies-88.apk = 0.88
function pickApkAsset(release) {
  const apks = (release.assets ?? [])
    .map((asset) => ({ asset, n: Number((asset.name.match(/^SalwaMovies-(\d+)\.apk$/) ?? [])[1]) }))
    .filter((x) => Number.isInteger(x.n))
    .sort((a, b) => b.n - a.n);
  return apks[0];
}

// رقم الإصدار اللي بيتكتب على الصفحة: من اسم زي SalwaMovies-1.5.apk لو موجود،
// وإلا من رقم البناء زي الأول (88 => 0.88).
const buildVersion = (n, release) => {
  const named = (release?.assets ?? [])
    .map((asset) => (asset.name.match(/^SalwaMovies-(\d+\.\d+)\.apk$/) ?? [])[1])
    .filter(Boolean);
  if (named.length) return named.sort((a, b) => Number(b) - Number(a))[0];
  return n < 100 ? `0.${n}` : (n / 100).toFixed(2);
};

async function androidInfo() {
  const size = statSync(join(ROOT, APK)).size;
  const digest = sha256(APK);
  const updated = lastUpdated(APK);
  let release = null;
  try {
    release = await fetchRelease();
  } catch (err) {
    warn(`معرفتش أتأكد من release أندرويد (${err.message}). هستخدم الرقم اللي في الصفحة زي ما هو.`);
    return { version: null, size, digest, updated, release: null };
  }
  const top = pickApkAsset(release);
  if (!top) throw new Error('مفيش أي ملف SalwaMovies-<رقم>.apk في release أندرويد.');
  if (top.asset.digest && top.asset.digest !== digest) {
    throw new Error(
      `${APK} اللي في الريبو مش هو آخر بناء في release أندرويد.\n` +
      `  في الريبو:      ${digest}\n` +
      `  آخر release:    ${top.asset.digest} (${top.asset.name})\n` +
      'انسخ الـAPK الصح في الريبو، أو ارفعه بـ--upload --apk-version <رقم>.'
    );
  }
  return {
    version: buildVersion(top.n, release),
    size,
    digest,
    updated,
    release: { name: top.asset.name, number: top.n, updatedAt: (top.asset.updated_at ?? '').slice(0, 10) },
  };
}

/* --------------------------------- الصفحة --------------------------------- */

const metaLine = (label, info) =>
  '<p class="meta">' +
  `<span>${label}</span><span>الإصدار ${info.version}</span><span>${formatSize(info.size)}</span>` +
  `<span>آخر تحديث ${formatDate(info.updated)}</span></p>`;

function stampBlock(page, key, html) {
  const re = new RegExp(`<!-- meta:${key} -->[\\s\\S]*?<!-- /meta:${key} -->`);
  if (!re.test(page)) throw new Error(`علامات meta:${key} مش موجودة في ${PAGE}`);
  return page.replace(re, `<!-- meta:${key} -->${html}<!-- /meta:${key} -->`);
}

function stampedPage(page, samsung, android) {
  let out = stampBlock(page, 'samsung', metaLine('سلوى موفيز', samsung));
  out = stampBlock(out, 'android', metaLine('سلوى موفيز', android));
  return out;
}

/* --------------------------------- الرفع ---------------------------------- */

function upload(apkVersion) {
  const n = Number(apkVersion);
  if (!Number.isInteger(n) || n <= 0) throw new Error('--apk-version لازم يكون رقم صحيح، مثال: --apk-version 89');
  const run = (argv) => execFileSync('gh', argv, { cwd: ROOT, stdio: 'inherit' });
  say(`برفع ${APK} كـSalwaMovies-${n}.apk و${WGT} كنسخة ${wgtVersion()}…`);
  run(['release', 'upload', RELEASE.tag,
    `${APK}#SalwaMovies-${n}.apk`,
    `${WGT}#SalwaMovies-${wgtVersion()}.wgt`,
    '--repo', `${RELEASE.owner}/${RELEASE.repo}`, '--clobber']);
  say('تم الرفع.');
}

/* --------------------------------- التشغيل -------------------------------- */

async function main() {
  const samsungVersion = wgtVersion();
  const samsung = {
    version: samsungVersion,
    size: statSync(join(ROOT, WGT)).size,
    updated: lastUpdated(WGT),
  };

  if (mode === 'upload') {
    upload(opt('--apk-version'));
  }

  const android = await androidInfo();

  // لو الشبكة وقعت، استخدم الرقم اللي في الصفحة بدل ما يكتب رقم غلط.
  if (!android.version) {
    const current = readFileSync(join(ROOT, PAGE), 'utf8')
      .match(/<!-- meta:android -->[\s\S]*?الإصدار\s+([\d.]+)/);
    android.version = current?.[1];
    if (!android.version) throw new Error('مش لاقي رقم إصدار أندرويد في الصفحة، ومعرفتش أوصله من GitHub.');
  }

  const pageBefore = readFileSync(join(ROOT, PAGE), 'utf8');
  const pageAfter = stampedPage(pageBefore, samsung, android);
  const versionJson = JSON.stringify({ version: samsungVersion });
  const versionBefore = readFileSync(join(ROOT, VERSION_FILE), 'utf8').trim();

  const pageChanged = pageBefore !== pageAfter;
  const versionChanged = versionBefore !== versionJson;

  say('');
  say('سامسونج  ', `الإصدار ${samsung.version}`, formatSize(samsung.size), 'آخر تحديث', formatDate(samsung.updated));
  say('أندرويد  ', `الإصدار ${android.version}`, formatSize(android.size), 'آخر تحديث', formatDate(android.updated),
    android.release ? `(${android.release.name})` : '(الـrelease ما اتفحصش)');
  say('');

  if (mode === 'verify') {
    if (pageChanged) {
      say('✗ الصفحة مش متزامنة مع الملفات. شغّل: node scripts/publish.mjs');
      say(pageAfter.split('\n').filter((l) => l.includes('class="meta"')).join('\n'));
      process.exitCode = 1;
    } else {
      say('✓ الصفحة متزامنة مع الملفات.');
    }
    if (versionChanged) {
      say(`✗ ${VERSION_FILE} فيه ${versionBefore} والمفروض ${versionJson}.`);
      process.exitCode = 1;
    } else {
      say(`✓ ${VERSION_FILE} مطابق لإصدار الحزمة.`);
    }
    return;
  }

  if (versionChanged) {
    writeFileSync(join(ROOT, VERSION_FILE), versionJson);
    say(`✓ ${VERSION_FILE} ← ${versionJson}`);
  } else {
    say(`= ${VERSION_FILE} زي ما هو`);
  }
  if (pageChanged) {
    writeFileSync(join(ROOT, PAGE), pageAfter);
    say(`✓ ${PAGE} اتحدّث`);
  } else {
    say(`= ${PAGE} زي ما هو`);
  }
  if (!versionChanged && !pageChanged) say('كل حاجة متزامنة، مفيش حاجة اتغيرت.');
}

main().catch((err) => {
  console.error('خطأ:', err.message);
  process.exitCode = 1;
});
