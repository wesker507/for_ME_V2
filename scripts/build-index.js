'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { buildIndexFromTree } = require('../lib/core');

const REPO_API = 'https://api.github.com/repos/Conan-Arabic/Subtitles';
const HEADERS = {
  'Accept': 'application/vnd.github+json',
  'User-Agent': 'conan-arabic-stremio-subtitles/2.0.0',
  'X-GitHub-Api-Version': '2022-11-28'
};

async function getJson(url) {
  const response = await fetch(url, {
    headers: HEADERS,
    signal: AbortSignal.timeout(20000)
  });
  if (!response.ok) throw new Error(`GitHub API ${response.status}: ${url}`);
  return response.json();
}

async function main() {
  // ربط فهرس الملفات بنفس إصدار المستودع لضمان ثبات الروابط.
  const commit = await getJson(`${REPO_API}/commits/main`);
  const commitSha = commit?.sha;
  const treeSha = commit?.commit?.tree?.sha;
  if (!/^[a-f0-9]{40}$/i.test(commitSha || '') || !/^[a-f0-9]{40}$/i.test(treeSha || '')) {
    throw new Error('Invalid commit/tree SHA returned by GitHub');
  }
  const output = path.join(__dirname, '..', 'data', 'index.json');
  try {
    const previous = JSON.parse(await fs.readFile(output, 'utf8'));
    if (previous.source === 'github' && previous.ref === commitSha && Object.values(previous.entries || {}).filter(rows => Array.isArray(rows) && rows.some(row => row.kind !== 'ai')).length >= 200 && previous.entries['271']?.some(row => row.kind !== 'ai')) {
      console.log(`Index is already current: ${commitSha}`);
      return;
    }
  } catch {
    // غياب الملف السابق متوقع في النشر الأول.
  }
  const tree = await getJson(`${REPO_API}/git/trees/${treeSha}?recursive=1`);
  if (tree?.truncated || !Array.isArray(tree?.tree)) {
    throw new Error('GitHub tree is truncated or invalid; retaining previous deployment');
  }
  const index = buildIndexFromTree(tree.tree, commitSha);
  const count = Object.keys(index.entries).length;
  const humanCount = Object.values(index.entries).filter(rows => rows.some(row => row.kind !== 'ai')).length;
  if (count < 200 || humanCount < 200 || !index.entries['271']?.some(row => row.kind !== 'ai')) {
    throw new Error(`Incomplete index: ${count} episodes, episode 271 present: ${!!index.entries['271']}`);
  }
  const temporary = `${output}.tmp`;
  await fs.writeFile(temporary, `${JSON.stringify(index)}\n`, 'utf8');
  await fs.rename(temporary, output);
  console.log(`Indexed ${count} episodes (${humanCount} with non-AI folder entries) from commit ${commitSha}`);
}

main().catch(error => {
  console.error('Index build failed:', error.message);
  process.exitCode = 1;
});
