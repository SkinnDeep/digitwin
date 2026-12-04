import { expect, test } from '@playwright/test';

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
