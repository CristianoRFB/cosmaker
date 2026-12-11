/** CI-only Chromium preparation. Use lockfile browser, never bypass test execution. */
import { spawnSync } from 'node:child_process';
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';

function install(args) {
  const result=spawnSync(process.execPath,['node_modules/@playwright/test/cli.js','install',...args,'chromium'],{stdio:'inherit'});
  if(result.error)throw result.error;
  if(result.status!==0)throw Error('Playwright browser installation failed: '+(result.status??result.signal));
}

async function smoke() {
  const browser=await chromium.launch({headless:true,timeout:30000});
  try {
    const page=await browser.newPage();
    await page.setContent('<main><h1>Chromium CI smoke</h1></main>');
    assert.equal(await page.getByRole('heading').textContent(),'Chromium CI smoke');
  } finally { await browser.close(); }
}

install([]);
try {
  await smoke();
} catch {
  console.log('Lockfile Chromium launch check failed; installing official OS dependencies once.');
  install(['--with-deps']);
  await smoke();
}
console.log('CHROMIUM_INSTALL_AND_DOM_SMOKE_PASS');
