import { expect } from '@playwright/test';
import { ownedCompany, test } from './support';

test('a new company can browse upcoming lessons without broken players', async ({ page }) => {
  await ownedCompany(page);
  await page.goto('/app');
  await page.getByRole('link', { name: 'Watch training videos' }).click();
  await expect(page.getByText(/Videos are being prepared/)).toBeVisible();
  await expect(page.locator('.training-grid li')).toHaveCount(13);
  await expect(page.locator('video, .training-grid img')).toHaveCount(0);
});

test('playlists, search and captioned lessons on mobile', async ({ page }) => {
  const { base } = await ownedCompany(page);
  await page.setViewportSize({ width: 375, height: 810 });
  const revision = 'a'.repeat(64);
  await page.route(base + '/training', (route) =>
    route.fulfill({ json: { revision, durations: Array(13).fill(125) } }),
  );
  await page.route('**/training/*/*.jpg', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"/>',
    }),
  );
  const videos: string[] = [];
  page.on('request', (r) => {
    if (r.url().endsWith('.mp4')) videos.push(r.url());
  });
  await page.goto('/app/training');
  const cards = page.locator('.training-grid a');
  await expect(cards).toHaveCount(13);
  await expect(page.getByRole('button', { name: /Company rollout.*Suggested/ })).toBeVisible();
  await page.getByRole('button', { name: /Manager essentials/ }).click();
  await expect(cards).toHaveCount(6);
  await page.getByLabel('Search lessons').fill('extensions');
  await expect(cards).toHaveCount(1);
  await expect(cards).toContainText('2:05');
  expect(videos).toEqual([]);
  await cards.click();
  const video = page.locator('video');
  await expect(video).toHaveAttribute('src', base + '/training/' + revision + '/11.mp4');
  await expect(video.locator('track[kind="captions"]')).toHaveAttribute(
    'src',
    base + '/training/' + revision + '/11.vtt',
  );
  await expect(video).toHaveAttribute('preload', 'none');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.getByRole('link', { name: 'Back to lessons' }).click();
  await expect(cards).toHaveCount(1);
  await page.getByLabel('Search lessons').fill('no matches');
  await page.getByRole('button', { name: 'Show all lessons' }).click();
  await expect(cards).toHaveCount(13);
});
