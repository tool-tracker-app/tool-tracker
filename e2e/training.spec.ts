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
    route.fulfill({ json: { revision, durations: Array(13).fill(125), hls: true } }),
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

test('a failed stream retries only the selected lesson and releases the temporary video on exit', async ({ page }) => {
  const { base } = await ownedCompany(page);
  const revision = 'b'.repeat(64);
  const root = base + '/training/' + revision;
  await page.route(base + '/training', (route) =>
    route.fulfill({ json: { revision, durations: Array(13).fill(120) } }),
  );
  await page.route(root + '/01.jpg', (route) => route.fulfill({ status: 204 }));
  // Two seconds of solid blue, VP9 in MP4 so Chromium can decode it on Linux CI.
  let attempts = 0;
  await page.route(root + '/01.mp4', (route) => {
    attempts++;
    expect(route.request().headers().range).toBeUndefined();
    return attempts === 1
      ? route.fulfill({ status: 503 })
      : route.fulfill({ contentType: 'video/mp4', path: 'e2e/fixtures/blue.mp4' });
  });
  await page.goto('/app/training?lesson=1');
  const video = page.locator('video');
  await video.locator('track').dispatchEvent('error');
  await expect(video).toHaveAttribute('src', root + '/01.mp4');
  await video.dispatchEvent('error');
  await expect(page.getByRole('alert')).toContainText('Couldn’t load this lesson');
  expect(attempts).toBe(1);
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(video).toHaveAttribute('src', /^blob:/);
  const url = await video.evaluate((v: HTMLVideoElement) => v.src);
  await video.evaluate(async (v: HTMLVideoElement) => {
    v.muted = true;
    await v.play();
    v.currentTime = 1;
  });
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(1);
  await page.getByRole('link', { name: 'Back to lessons' }).click();
  await expect(video).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(
        (u) =>
          fetch(u).then(
            () => true,
            () => false,
          ),
        url,
      ),
    )
    .toBe(false);
  expect(attempts).toBe(2);
});

test('Safari selects the private playlist and can switch to the same MP4 without losing captions', async ({ page }) => {
  const { base } = await ownedCompany(page);
  const revision = 'a'.repeat(64);
  const url = base + '/training/' + revision + '/01';
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'vendor', { value: 'Apple Computer, Inc.' });
    const supports = HTMLMediaElement.prototype.canPlayType;
    HTMLMediaElement.prototype.canPlayType = function (type) {
      return type === 'application/vnd.apple.mpegurl' ? 'maybe' : supports.call(this, type);
    };
  });
  await page.route(base + '/training', (route) =>
    route.fulfill({ json: { revision, durations: Array(13).fill(120), hls: true } }),
  );
  await page.route(url + '.jpg', (route) => route.fulfill({ status: 204 }));
  await page.goto('/app/training?lesson=1');
  const video = page.locator('video');
  await expect(video).toHaveAttribute('src', url + '.m3u8');
  await expect(video.locator('track')).toHaveAttribute('src', url + '.vtt');
  await page.getByRole('button', { name: 'Switch to MP4' }).click();
  await expect(video).toHaveAttribute('src', url + '.mp4');
  await page.getByRole('button', { name: 'Switch to streaming' }).click();
  await expect(video).toHaveAttribute('src', url + '.m3u8');
  await video.dispatchEvent('error');
  await expect(video).toHaveAttribute('src', url + '.mp4');
  await expect(video.locator('track')).toHaveAttribute('src', url + '.vtt');
});
