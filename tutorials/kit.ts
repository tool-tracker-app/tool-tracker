import { test } from '@playwright/test';
import type { Browser, FrameLocator, Locator } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { prepareVoices, voice } from './voice';
import { signIn, type Person } from './world';

const out = resolve('artifacts/tutorials/Tool Tracker');
const rehearsal = process.env.TUTORIAL_REHEARSAL === '1';
const size = { width: 1600, height: 900 };
const pause = (ms: number) => new Promise((done) => setTimeout(done, rehearsal ? Math.min(ms, 120) : ms));
/** Where the app is shown: a phone in the hand, or the office computer. */
export type Device = 'phone' | 'desk';
export { returnDate as day } from '../e2e/support';
const roles = { admin: 'Admin', manager: 'Manager', foreman: 'Foreman' };

/**
 * The recording stage: the real app in a phone or a desktop window, the current step beside it,
 * and a pointer that glides to each control before it is used: a touch marker on the phone,
 * a cursor on the desktop. The stage is the recorded page, so the pointer, the step text and
 * the narration timing survive every navigation and every change of person inside the app.
 */
const stage = (series: string, title: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${title}</title><style>
  * { box-sizing: border-box; margin: 0; }
  body { width: ${size.width}px; height: ${size.height}px; overflow: hidden; background: #12151a; color: #eef1f5;
    font-family: 'Segoe UI', system-ui, sans-serif; display: flex; align-items: center; }
  .series { font-size: 20px; letter-spacing: 0.04em; color: #8b95a5; }
  h1 { font-weight: 600; line-height: 1.15; }
  .meta { color: #8b95a5; min-height: 28px; }
  .meta b { color: #c9d1dc; font-weight: 600; }
  .step { line-height: 1.3; }
  .device { position: relative; flex: none; background: #2a303a; box-shadow: 0 30px 80px rgba(0, 0, 0, 0.5); }
  iframe { border: 0; background: #06080c; display: block; }
  .cover { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center;
    justify-content: center; gap: 10px; background: #0b0e13; opacity: 0; pointer-events: none;
    transition: opacity 0.3s; text-align: center; padding: 24px; }
  .cover.on { opacity: 1; }
  .cover strong { font-size: 30px; font-weight: 600; }
  .cover span { font-size: 19px; color: #8b95a5; }

  body.phone .words { width: 860px; padding: 0 60px 0 140px; }
  body.phone h1 { font-size: 46px; margin: 14px 0 56px; }
  body.phone .meta { font-size: 20px; }
  body.phone .step { font-size: 32px; margin-top: 12px; min-height: 180px; }
  body.phone .device { width: 406px; height: 860px; border-radius: 34px; padding: 8px; margin-left: 110px; }
  body.phone iframe, body.phone .cover { width: 390px; height: 844px; border-radius: 27px; }
  body.phone .cover { inset: 8px; }

  body.desk { flex-direction: column-reverse; justify-content: flex-end; }
  body.desk .words { width: 1400px; height: 126px; display: grid; grid-template-columns: 300px 1fr;
    grid-template-rows: auto 1fr; column-gap: 40px; padding-top: 16px; }
  body.desk .series { font-size: 15px; grid-column: 1; }
  body.desk h1 { font-size: 22px; grid-column: 1; grid-row: 2; margin-top: 6px; }
  body.desk .meta { font-size: 16px; grid-column: 2; grid-row: 1; min-height: 22px; }
  body.desk .step { font-size: 24px; grid-column: 2; grid-row: 2; margin-top: 4px; }
  body.desk .device { width: 1400px; height: 760px; margin-top: 14px; border-radius: 10px; overflow: hidden;
    outline: 1px solid #2a303a; }
  body.desk iframe, body.desk .cover { width: 1400px; height: 760px; }

  #pointer { position: fixed; left: 0; top: 0; pointer-events: none; opacity: 0; z-index: 5;
    transition: transform 0.55s cubic-bezier(0.3, 0, 0.2, 1), opacity 0.25s; }
  #pointer .dot { display: block; width: 46px; height: 46px; margin: -23px 0 0 -23px; border-radius: 50%;
    background: rgba(255, 255, 255, 0.34); border: 2px solid rgba(255, 255, 255, 0.95);
    box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.35), 0 4px 14px rgba(0, 0, 0, 0.4); transition: transform 0.12s; }
  #pointer.down .dot { transform: scale(0.74); background: rgba(255, 255, 255, 0.6); }
  #pointer svg { display: none; width: 30px; height: 30px; margin: -3px 0 0 -6px; transition: transform 0.12s;
    transform-origin: 6px 3px; filter: drop-shadow(0 2px 4px rgba(0, 0, 0, 0.55)); }
  #pointer.down svg { transform: scale(0.82); }
  body.desk #pointer .dot { display: none; }
  body.desk #pointer svg { display: block; }
</style></head><body class="phone">
  <div class="words"><p class="series">${series}</p><h1>${title}</h1>
    <p class="meta" id="meta"></p><p class="step" id="step"></p></div>
  <div class="device"><iframe id="app" name="app" title="Tool Tracker"></iframe>
    <div class="cover" id="cover"><strong id="cover-name"></strong><span id="cover-place"></span></div></div>
  <div id="pointer"><span class="dot"></span>
    <svg viewBox="0 0 24 24"><path d="M5 2.5v17l4.6-4.3 3 6.6 2.7-1.2-3-6.5h6.2z" fill="#fff" stroke="#111"
      stroke-width="1.4" stroke-linejoin="round"/></svg></div>
</body></html>`;

const narration = (starts: number[]) =>
  starts.map((at, index) => `[${index + 1}:a]adelay=${at}:all=1[v${index}]`).join(';') +
  `;${starts.map((_, index) => `[v${index}]`).join('')}amix=inputs=${starts.length}:normalize=0,alimiter=limit=0.91:level=false[voice]`;

export type Studio = Awaited<ReturnType<typeof studio>>;

export async function studio(browser: Browser, file: string, series: string, title: string) {
  await mkdir(out, { recursive: true });
  if (!rehearsal) await prepareVoices(test.info().file);
  const raw = resolve(out, '..', 'raw', file);

  const context = await browser.newContext({
    baseURL: 'http://127.0.0.1:4173',
    viewport: size,
    recordVideo: rehearsal ? undefined : { dir: raw, size },
    extraHTTPHeaders: { 'X-Real-IP': `tutorial-${crypto.randomUUID()}` },
  });
  // Keep the optional integration out of training, including the bottom of Settings.
  await context.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      const style = document.createElement('style');
      style.textContent = '.procore-settings { display:none!important }';
      document.head.appendChild(style);
    });
  });
  const page = await context.newPage();
  const started = Date.now();
  const spoken: { path: string; at: number; end: number; text: string }[] = [];
  // A missing control should fail by name rather than run out the whole test's clock.
  page.setDefaultTimeout(rehearsal ? 4500 : 12000);
  await page.route('**/__studio', (route) =>
    route.fulfill({ contentType: 'text/html; charset=utf-8', body: stage(series, title) }),
  );
  await page.goto('/__studio');
  const app: FrameLocator = page.frameLocator('#app');
  let steps = 0;
  let device: Device = 'phone';
  let watching = '';

  async function moveTo(target: Locator) {
    await target.scrollIntoViewIfNeeded();
    const box = await target.boundingBox();
    if (!box) throw new Error('The control to point at is not on screen.');
    // Wide rows are pointed at near their label rather than in empty space mid-row.
    const x = box.x + Math.min(box.width / 2, device === 'desk' ? 90 : 400);
    const y = box.y + box.height / 2;
    await page.evaluate(
      ([left, top]) => {
        const pointer = document.getElementById('pointer')!;
        pointer.style.transform = `translate(${left}px, ${top}px)`;
        pointer.style.opacity = '1';
      },
      [x, y],
    );
    await pause(700);
    // The real mouse follows on the desktop, so buttons and rows show their hover state.
    if (device === 'desk') await target.hover({ timeout: 2000 }).catch(() => {});
  }
  const press = (down: boolean) =>
    page.evaluate((value) => document.getElementById('pointer')!.classList.toggle('down', value), down);
  const cover = (name: string, place: string, on: boolean) =>
    page.evaluate(
      ([who, where, show]) => {
        document.getElementById('cover-name')!.textContent = who as string;
        document.getElementById('cover-place')!.textContent = where as string;
        document.getElementById('cover')!.classList.toggle('on', show as boolean);
      },
      [name, place, on] as const,
    );
  const load = (path: string) =>
    page.evaluate((src) => ((document.getElementById('app') as HTMLIFrameElement).src = src), path);

  async function tap(target: Locator) {
    await moveTo(target);
    await press(true);
    await pause(140);
    await target.click();
    await press(false);
    await pause(650);
  }

  return {
    page,
    app,
    /** Load a page of the app, the way following a link would. */
    async open(path: string) {
      await load(path);
      await pause(700);
    },
    /**
     * Cut to another person: a card names them while the app signs in as them on their device.
     * Pass `null` to show the device without signing anyone in.
     */
    async as(who: Person | null, on: Device, path: string, place = '') {
      const label = who ? `${who.name} · ${roles[who.role]}` : '';
      await page.evaluate(() => (document.getElementById('pointer')!.style.opacity = '0'));
      if (steps || who) await cover(who?.name ?? '', place || (who ? roles[who.role] : ''), true);
      await pause(350);
      if (who) await signIn(page.request, who);
      device = on;
      watching = label;
      await page.evaluate((kind) => {
        document.body.className = kind;
        document.getElementById('meta')!.textContent = '';
        document.getElementById('step')!.textContent = '';
      }, on);
      await load(path);
      await pause(who && steps ? 1500 : 900);
      await cover('', '', false);
      await pause(400);
    },
    /** Show the next step, read it aloud, and let the sentence finish before anything moves. */
    async say(text: string) {
      steps += 1;
      const clip = rehearsal ? { path: '', seconds: 0 } : await voice(text);
      await page.evaluate(
        ([meta, step, hide]) => {
          document.getElementById('meta')!.innerHTML = meta as string;
          document.getElementById('step')!.textContent = step as string;
          if (hide) document.getElementById('pointer')!.style.opacity = '0';
        },
        [`${watching ? `<b>${watching}</b> · ` : ''}Step ${steps}`, text, device === 'phone'] as const,
      );
      const at = Date.now() - started + 250;
      spoken.push({ path: clip.path, at, end: at + Math.round(clip.seconds * 1000), text });
      const clipped = await page.evaluate(
        () => document.getElementById('step')!.getBoundingClientRect().bottom > innerHeight + 1,
      );
      if (clipped) throw new Error('Caption overflows the stage: ' + text);
      await pause(250 + clip.seconds * 1000 + 450);
    },
    /** Glide the pointer to a control, press it, and let the result settle. */
    tap,
    /** Tap a field and type into it at a person's pace. `replace` types over what is there. */
    async type(target: Locator, text: string, { replace = false } = {}) {
      await moveTo(target);
      await press(true);
      await pause(140);
      await target.click();
      await press(false);
      await pause(250);
      if (replace) await target.press('ControlOrMeta+a');
      await target.pressSequentially(text, { delay: rehearsal ? 0 : 44 });
      await pause(450);
    },
    /** Open one of the app's dropdowns by its label and pick an option by its name. */
    async choose(label: string, option: string | RegExp, scope: FrameLocator | Locator = app) {
      await tap(scope.getByRole('combobox', { name: label, exact: true }));
      await tap(app.getByRole('listbox', { name: label, exact: true }).getByRole('option', { name: option }).first());
    },
    /** Point at a photo control and attach a file to it, as picking one from the device would. */
    async attach(control: Locator, input: Locator, file: string) {
      await moveTo(control);
      await press(true);
      await pause(140);
      await press(false);
      await input.setInputFiles(file);
      await pause(1100);
    },
    /** Point at something without using it. */
    async point(target: Locator, hold = 1200) {
      await moveTo(target);
      await pause(hold);
    },
    async fill(target: Locator, value: string) {
      await moveTo(target);
      await target.fill(value);
      await pause(850);
    },
    rest: pause,
    /** Stop recording and write the finished MP4 with its narration. */
    async finish() {
      if (rehearsal) return context.close();
      await pause(1800);
      const video = page.video()!;
      await context.close();
      const webm = await video.path();
      const mp4 = resolve(out, `${file}.mp4`);
      const stamp = (ms: number) => new Date(ms).toISOString().slice(11, 23);
      const vtt = spoken.map(({ at, end, text }) => `${stamp(at)} --> ${stamp(end)}\n${text}`).join('\n\n');
      await writeFile(resolve(out, file + '.vtt'), 'WEBVTT\n\n' + vtt + '\n');
      const made = spawnSync(
        'ffmpeg',
        [
          ...['-y', '-loglevel', 'error', '-i', webm],
          ...spoken.flatMap((clip) => ['-i', clip.path]),
          // Each sentence starts at the moment its step appeared on screen.
          ...['-filter_complex', narration(spoken.map((clip) => clip.at)), '-map', '0:v', '-map', '[voice]'],
          ...[
            '-c:v',
            'libx264',
            '-threads',
            '3',
            '-preset',
            'veryfast',
            '-crf',
            '18',
            '-pix_fmt',
            'yuv420p',
            '-c:a',
            'aac',
            '-b:a',
            '128k',
          ],
          ...['-movflags', '+faststart', mp4],
        ],
        { encoding: 'utf8' },
      );
      if (made.status !== 0) throw new Error(`ffmpeg failed: ${made.stderr}`);
      return mp4;
    },
  };
}
