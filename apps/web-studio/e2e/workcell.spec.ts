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
  await page.getByLabel(/STEP.*Upload/i).setInputFiles(fixture);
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

test('reset clears KPIs and fast-forward continues cleanly without reverting', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: /run 8h shift/i }).click();
  await expect(page.getByTestId('kpi-throughput')).not.toHaveText('0', { timeout: 2000 });

  await page.getByRole('button', { name: /^reset$/i }).click();
  await expect(page.getByTestId('kpi-throughput')).toHaveText('0');

  await page.getByRole('button', { name: /run 8h shift/i }).click();
  await expect(page.getByTestId('kpi-throughput')).not.toHaveText('0', { timeout: 2000 });
});

test('template switching, object library authoring, property inspector edit, and split view work cleanly', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto('./');
  await page.getByLabel('Template Model').selectOption('parallel-cnc');
  await expect(page.locator('.dt-subtitle')).toHaveText('Parallel CNC Job Shop');

  await page.getByRole('tab', { name: 'Split 3D + 2D' }).click();
  await expect(page.getByRole('region', { name: 'Process flow editor' })).toBeVisible();

  await page.getByRole('button', { name: /\+ Processor/i }).click();
  await page.getByRole('tab', { name: 'Properties' }).click();
  const nameInput = page.getByLabel('Station Name');
  await expect(nameInput).toBeVisible();
  await nameInput.fill('CNC Mill 4');

  await page.getByRole('tab', { name: 'Dashboards' }).click();
  await page.getByRole('button', { name: /run 8h shift/i }).click();
  await expect(page.getByTestId('kpi-throughput')).not.toHaveText('0', { timeout: 2000 });
  expect(pageErrors).toEqual([]);
});

test('AGV warehouse template runs 8h shift with mobile transporters, storage rack, and live event trace', async ({ page }) => {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  await page.goto('./');
  await page.getByLabel('Template Model').selectOption('agv-warehouse');
  await expect(page.locator('.dt-subtitle')).toHaveText('Warehouse & AGV Fulfillment Center');

  await page.getByRole('button', { name: /run 8h shift/i }).click();
  await expect(page.getByTestId('kpi-throughput')).not.toHaveText('0', { timeout: 4000 });
  await expect(page.getByLabel('Simulation Clock')).toContainText('08:00:00');

  await page.getByRole('tab', { name: 'Trace' }).click();
  const traceRegion = page.getByRole('region', { name: 'Simulation Event Trace' });
  await expect(traceRegion).toBeVisible();
  await expect(traceRegion.getByRole('row').nth(1)).toBeVisible();

  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test('Cross-Dock A* Sortation Hub runs 8h shift with heatmap, financials, SKU breakdown, advisor, and HTML report export', async ({ page }) => {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  await page.goto('./');
  await page.getByLabel('Template Model').selectOption('ecommerce-sortation');
  await expect(page.locator('.dt-subtitle')).toHaveText('Cross-Dock & A* AGV Sortation Hub');

  await page.getByRole('button', { name: 'Heatmap' }).click();
  await expect(page.getByLabel('Heatmap Legend')).toBeVisible();

  await page.getByRole('button', { name: /run 8h shift/i }).click();
  await expect(page.getByTestId('kpi-throughput')).not.toHaveText('0', { timeout: 5000 });

  await expect(page.getByTestId('kpi-net-profit')).toBeVisible();
  await expect(page.getByText('SKU-EXPRESS')).toBeVisible();
  await expect(page.getByText(/Bottleneck Advisor/i)).toBeVisible();

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /export report/i }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.html$/);

  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test('FlexScript QA & Kanban Pull Line runs scripted table lookups, conditional rework, and 2D Process Flow cleanly', async ({ page }) => {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  await page.goto('./');
  await page.getByLabel('Template Model').selectOption('smart-qa-kanban');
  await expect(page.locator('.dt-subtitle')).toHaveText('FlexScript QA & Kanban Pull Line');

  await page.getByRole('tab', { name: '2D Process Flow' }).click();
  const flowRegion = page.getByRole('region', { name: 'Process flow editor' });
  await expect(flowRegion).toBeVisible();
  await expect(flowRegion.getByText('Stamp Order Labels')).toBeVisible();
  await expect(flowRegion.getByText('Rework Script')).toBeVisible();
  await expect(flowRegion.getByText('True', { exact: true })).toBeVisible();
  await expect(flowRegion.getByText('False', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: /run 8h shift/i }).click();
  await expect(page.getByTestId('kpi-throughput')).not.toHaveText('0', { timeout: 5000 });

  await page.getByRole('tab', { name: 'Scripts & Tables' }).click();
  await expect(page.getByText('SkuSpecTable')).toBeVisible();

  await page.getByRole('tab', { name: 'Parameters' }).click();
  await expect(page.getByTestId('live-param-TotalReworked')).not.toHaveText('0');
  await expect(page.getByTestId('live-param-InspectedCount')).not.toHaveText('0');

  await page.getByRole('tab', { name: 'Script Console' }).click();
  await expect(page.getByText(/Reworking #/).first()).toBeVisible();

  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});
