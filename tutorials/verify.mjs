import { chromium, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const folder = resolve('artifacts/tutorials/Tool Tracker');
const browser = await chromium.launch({ channel: process.env.TUTORIAL_BROWSER || 'chrome' });
const failures = [];
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  page.on('pageerror', (error) => failures.push(error.message));
  page.on('request', (req) => {
    if (!req.url().startsWith('file:')) failures.push(req.url());
  });
  await page.goto(pathToFileURL(resolve(folder, 'Start here.html')).href);
  const video = page.locator('video');
  const lessons = page.locator('#list button');
  await expect(lessons).toHaveCount(13);
  await video.evaluate((el) => {
    el.muted = true;
  });
  for (const lesson of await lessons.all()) {
    await lesson.click();
    await expect.poll(() => video.evaluate((el) => el.readyState >= 2 && !el.paused && el.currentTime > 0)).toBe(true);
    const state = await video.evaluate((el) => ({
      width: el.videoWidth,
      height: el.videoHeight,
      captions: el.textTracks[0]?.cues?.length,
      duration: el.duration,
      file: el.currentSrc.split('/').pop(),
    }));
    expect(state.width).toBe(1600);
    expect(state.height).toBe(900);
    expect(state.captions).toBe(await page.locator('#text button').count());
    expect(state.duration).toBeGreaterThan(30);
    console.log('Played', state.file);
  }
  for (const [name, n] of [
    ['Foreman essentials', 4],
    ['Manager essentials', 6],
    ['Company rollout', 4],
    ['Troubleshooting', 2],
  ]) {
    await page.getByRole('button', { name, exact: true }).click();
    await expect(lessons).toHaveCount(n);
    await page.locator('#next').click();
    await expect(lessons.nth(1)).toHaveAttribute('aria-current', 'true');
    await page.locator('#previous').click();
    await expect(lessons.first()).toHaveAttribute('aria-current', 'true');
  }
  await page.locator('#search').fill('merge retires');
  await expect(lessons).toHaveCount(1);
  await lessons.first().click();
  await expect.poll(() => video.evaluate((el) => el.currentTime)).toBeGreaterThan(60);
  const topics = page.locator('#chapters button');
  await expect(topics).toHaveCount(3);
  await topics.nth(1).click();
  const time = (await topics.nth(1).innerText()).match(/^(\d+):(\d+)/);
  const expected = Number(time[1]) * 60 + Number(time[2]);
  await expect.poll(() => video.evaluate((el, target) => Math.abs(el.currentTime - target), expected)).toBeLessThan(2);
  await page.locator('summary').click();
  await page.locator('#text button').first().click();
  await expect.poll(() => video.evaluate((el) => el.currentTime)).toBeLessThan(10);
  await page.locator('summary').click();
  await page.getByRole('button', { name: 'All lessons' }).click();
  await page.evaluate(() => window.scrollTo(0, 0));
  for (const width of [1366, 390, 320]) {
    await page.setViewportSize({ width, height: 840 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.screenshot({ path: resolve(folder, '..', 'library-' + width + '.png') });
  }
  expect(failures).toEqual([]);
  console.log('Playlists, transcript, search, layout and offline playback passed.');
} finally {
  await browser.close();
}
