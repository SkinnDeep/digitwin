import { expect, test } from '@playwright/test';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

test('6-station workcell runs 8-hour shift at fast-forward in <2s and exports valid CSV', async ({ page }) => {
  await page.goto('./');
  await expect(page.getByTestId('kpi-oee')).toBeVisible();
  const t0 = Date.now();
  await page.getByRole('button', { name: /run 8h shift/i }).click();
  await expect(page.getByTestId('kpi-throughput')).not.toHaveText('0', { timeout: 2000 });
  expect(Date.now() - t0).toBeLessThan(2000);

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /export csv/i }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.csv$/);
});

test('loads the STEP worker WASM from the built site', async ({ page }) => {
  const require = createRequire(import.meta.url);
  const fixture = resolve(require.resolve('occt-import-js/package.json'), '../test/testfiles/simple-basic-cube/cube.stp');
  await page.goto('./');
  await page.getByLabel('STEP Upload').setInputFiles(fixture);
  await expect(page.getByRole('status').filter({ hasText: /Loaded \d+ validated mesh/ })).toBeVisible();
});

test('scans the showcase Soft-PLC binding and displays the command value', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('tab', { name: 'PLC / I/O' }).click();
  await page.getByRole('button', { name: 'Connect Driver' }).click();
  const runCommand = page.getByRole('row').filter({ hasText: 'ConvInfeed.RunCmd' });
  await expect(runCommand.getByRole('cell', { name: 'true', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Disconnect' }).click();
  await expect(runCommand.getByRole('cell', { name: '—', exact: true })).toBeVisible();
});
