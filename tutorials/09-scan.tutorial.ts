import type { Browser } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { command, test } from '../e2e/support';
import { studio, day } from './kit';
import { camera } from './camera';
import { signIn, upload, world, type Person } from './world';

const props = resolve('artifacts/tutorials/camera');
const ffmpeg = (...args: string[]) => {
  const made = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { encoding: 'utf8' });
  if (made.status !== 0) throw new Error(`ffmpeg failed: ${made.stderr}`);
};

/** The printed labels for these codes, photographed off the app's own label sheet. */
async function printLabels(browser: Browser, who: Person, model: string, codes: string[]) {
  await mkdir(props, { recursive: true });
  const context = await browser.newContext({
    baseURL: 'http://127.0.0.1:4173',
    viewport: { width: 1400, height: 900 },
    deviceScaleFactor: 3,
    extraHTTPHeaders: { 'X-Real-IP': `tutorial-${crypto.randomUUID()}` },
  });
  try {
    await signIn(context.request, who);
    const page = await context.newPage();
    await page.goto(`/app/labels?model=${model}`);
    const files: string[] = [];
    for (const code of codes) {
      files.push(resolve(props, `label-${code}.png`));
      await page
        .locator('li.tool-label')
        .filter({ hasText: code })
        .screenshot({ path: files.at(-1) });
    }
    return files;
  } finally {
    await context.close();
  }
}

/** A picture of the tool with its label stuck on, as a phone camera would see it. */
function labelled(label: string, file: string, width: number, height: number) {
  ffmpeg(
    ...['-i', 'tutorials/photos/laser-level.jpg', '-i', label, '-filter_complex'],
    `[0]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height}[tool];` +
      `[1]scale=${Math.round(width * 0.8)}:-2:flags=lanczos[label];[tool][label]overlay=(W-w)/2:H*0.45-h/2`,
    ...['-frames:v', '1', '-update', '1', file],
  );
  return file;
}

test('9. Scanning and confirming tool codes', async ({ browser }) => {
  const demo = await world(browser);
  const { sam, dana, maria } = demo.people;
  const { base } = demo;
  const name = 'Rotary laser level';
  const units = demo.assets[name];
  const model = (await (await sam.request!.get(`${base}/tools/${units[0].id}`)).json()).tool_model_id as string;
  // A third laser level, so each way of confirming a code gets a unit of its own.
  units.push(
    await command(sam.request!, `${base}/tools`, {
      request_key: crypto.randomUUID(),
      tool_model_id: model,
      warehouse_id: demo.warehouses.main.id,
      serial_number: 'DW074-003',
      photo_id: (await upload(sam.request!, base, 'laser-level')).id,
    }),
  );
  const models = (await (await sam.request!.get(base + '/tool-models')).json()).items;
  const row = models.find((m: { id: string }) => m.id === model);
  await command(sam.request!, base + '/tool-models/' + model + '/update', {
    name,
    expected_revision: row.revision,
    manufacturer: row.manufacturer,
    model_number: row.model_number,
    category_id: row.category_id,
    requires_unit_code: true,
  });
  const s = await studio(
    browser,
    '09-scanning-codes',
    'Tool Tracker · For managers and foremen',
    'Scanning and confirming codes',
  );
  const { app } = s;
  const button = (label: string) => app.getByRole('button', { name: label, exact: true });
  const dialog = (label: string) => app.getByRole('dialog', { name: label, exact: true });
  const pickup = app.getByRole('article', { name: `${name} pending handoff`, exact: true });
  const review = dialog(`${name} transfer review`);
  const typed = review.getByLabel('Code on the tool', { exact: true });
  const accept = button('Accept — take custody');
  const openReview = async () => {
    await pickup.waitFor();
    await s.tap(pickup.getByRole('button', { name: 'Review and accept', exact: true }));
    await review.waitFor();
  };

  const codes: string[] = [];
  for (const unit of units) codes.push((await (await sam.request!.get(`${base}/tools/${unit.id}`)).json()).unit_code);
  const labels = printLabels(browser, sam, model, codes);

  const [, second, third] = await labels;
  labelled(second, resolve(props, 'scan.png'), 480, 854);
  // The camera takes a moment to focus before the label is sharp enough to read.
  ffmpeg(
    ...['-loop', '1', '-t', '1.6', '-i', resolve(props, 'scan.png')],
    ...['-loop', '1', '-t', '6', '-i', resolve(props, 'scan.png')],
    ...['-filter_complex', '[0]boxblur=12[soft];[soft][1]concat=n=2:v=1', '-r', '10', '-pix_fmt', 'yuv420p', camera],
  );
  const photo = labelled(third, resolve(props, 'photo.jpg'), 1200, 900);

  await demo.offer(sam, units[0], maria);
  await s.as(maria, 'phone', '/app/mine', 'Receiving a transfer');
  await pickup.waitFor();
  await s.say(
    'Three laser levels, three different labels. When a transfer arrives, inspect the tool and confirm its code before accepting.',
  );
  await s.tap(pickup.getByRole('button', { name: 'Review and accept', exact: true }));
  await review.waitFor();
  await s.say('Choose a return date. You’ll also need the code on the unit in your hands.');
  await s.fill(review.getByLabel('Return by'), day(5));
  await s.point(review.getByText('Confirm the code on this tool', { exact: true }), 1300);
  await s.say('Suppose she grabbed the wrong laser level. She types the code she sees.');
  await s.type(typed, codes[1]);
  await s.tap(accept);
  await review.getByRole('alert').waitFor();
  await s.say('That code belongs to a different tool, so the transfer is refused and nothing changes hands.');
  await s.say('With the right tool, the code matches and she takes custody.');
  await s.type(typed, codes[0], { replace: true });
  await s.tap(accept);
  await review.waitFor({ state: 'hidden' });

  await s.say(
    'When you request a coded tool from Checkout, identify it right on the request. This time, try the scanner.',
  );
  await s.open('/app/checkout/' + units[1].id + '?action=request');
  const request = app.getByRole('form', { name: 'Action details' });
  await s.fill(request.getByLabel('Return by'), day(5));
  await s.say('Tap Scan label. Allow camera access and hold the whole square in view.');
  await s.tap(request.getByRole('button', { name: 'Scan label', exact: true }));
  await request.locator('input[name=unit_code]').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await request.locator('input[name=unit_code]').evaluate(async (el, code) => {
    for (let i = 0; i < 150; i++) {
      if ((el as HTMLInputElement).value === code) return;
      await new Promise((done) => setTimeout(done, 100));
    }
    throw new Error('Scanner did not read the printed label');
  }, codes[1]);
  await s.say('Check the filled code against the label, then send your request.');
  await s.tap(button('Request from Main warehouse'));
  await request.waitFor({ state: 'hidden' });
  await s.as(dana, 'desk', '/app/operations', 'Approving a coded request');
  await s.tap(button('Review request for Rotary laser level'));
  await dialog('Review Rotary laser level').getByText(codes[1]).waitFor();
  await s.say(
    'The warehouse sees the requested code. Dana checks the sticker and approves the request as she hands over the level.',
  );
  await s.tap(button('Approve'));
  await demo.offer(sam, units[2], maria);
  await s.as(maria, 'phone', '/app/mine', 'Receiving another transfer');
  await openReview();
  await s.fill(review.getByLabel('Return by'), day(4));
  await s.say(
    'For a transfer, if you cannot scan or type, take a clear photo showing the code. This option is for handoffs only.',
  );
  await s.attach(review.getByText('Photo of the code', { exact: true }), review.locator('input[type="file"]'), photo);
  await review.getByText('A manager will check this photo', { exact: false }).waitFor();
  await s.say('The app does not read the photo. It accepts the tool and leaves the photo for a manager to check.');
  await s.tap(accept);
  await review.waitFor({ state: 'hidden' });

  await s.as(dana, 'desk', '/app/operations', 'Manager, at the office');
  await app.getByRole('heading', { name: 'Queue', exact: true }).waitFor();
  await s.tap(button('Show history'));
  const byPhoto = app.getByText('Accepted by photo', { exact: true });
  await byPhoto.waitFor();
  // The history opens at the foot of the page; bring the new entry up where it can be read.
  await byPhoto.evaluate((row) => row.scrollIntoView({ block: 'center', behavior: 'smooth' }));
  await s.rest(700);
  await s.say(
    'Back at the office, the history marks that pickup as accepted by photo. Dana opens the photo and checks it against the tool’s code.',
  );
  await s.point(byPhoto, 1200);
  await s.point(app.getByRole('link', { name: 'View photo', exact: true }), 1600);
  await s.say(
    'If a code does not match, stop and check the tool. Ask the sender to correct the transfer before accepting.',
  );
  await s.finish();
});
