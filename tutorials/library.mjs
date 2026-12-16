import { execFileSync } from 'node:child_process';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const out = resolve('artifacts/tutorials/Tool Tracker');
const titles = [
  [
    'How Tool Tracker works',
    'Everyone',
    'Follow a laser level from checkout to a second crew and back to the warehouse.',
  ],
  ['Set up your company', 'Admins', 'Set up company preferences, warehouses, jobs, roles and invitations.'],
  [
    'Getting started as a foreman',
    'Foremen',
    'Accept your invitation, find tools on your phone and review an incoming transfer.',
  ],
  [
    'Getting started as a manager',
    'Managers',
    'Approve requests, receive returns and find the person responsible for a tool.',
  ],
  ['Adding tools and equipment', 'Managers', 'Register two identical drills, then create a category for laptops.'],
  [
    'Collecting equipment in the field',
    'Everyone',
    'Report existing equipment, ask questions and match or register each item during rollout.',
  ],
  [
    'Creating and printing tool labels',
    'Managers',
    'Use your own unit codes, print a sheet of QR labels and replace a single sticker.',
  ],
  [
    'Checkout, transfers and returns',
    'Foremen',
    'Decline the wrong tool, request the right one and hand it to another crew.',
  ],
  [
    'Scanning and confirming codes',
    'Everyone',
    'Type or scan a label, handle a mismatch and review a photo confirmation.',
  ],
  ['Managing jobs and crews', 'Managers', 'Assign people, see their equipment and archive a completed job.'],
  [
    'Due dates and extensions',
    'Everyone',
    'Extend a return date, see office notifications and follow up on overdue tools.',
  ],
  [
    'Damaged, lost and retired equipment',
    'Everyone',
    'Report damage or loss, log repairs, recover a tool and retire old equipment.',
  ],
  [
    'Reconciliation and incorrect records',
    'Managers',
    'Correct a holder, resolve a missing tool and compare duplicate records before merging.',
  ],
];
const groups = [
  ['All lessons', titles.map((_, i) => i + 1)],
  ['Foreman essentials', [1, 3, 8, 9]],
  ['Manager essentials', [1, 4, 5, 7, 10, 11]],
  ['Company rollout', [2, 5, 6, 7]],
  ['Troubleshooting', [12, 13]],
];
const files = await readdir(out);
const seconds = (stamp) => stamp.split(':').reduce((a, b) => a * 60 + Number(b), 0);
const lessons = [];
for (const [i, [title, audience, description]] of titles.entries()) {
  const id = i + 1;
  const code = String(id).padStart(2, '0');
  const matches = files.filter((f) => f.startsWith(code + '-') && f.endsWith('.mp4'));
  if (matches.length !== 1) throw new Error('Expected one MP4 for ' + title);
  const file = matches[0];
  const metadata = JSON.parse(
    execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', resolve(out, file)]),
  );
  const video = metadata.streams.find((s) => s.codec_name === 'h264');
  const audio = metadata.streams.find((s) => s.codec_name === 'aac');
  const duration = Number(video?.duration);
  const captions = await readFile(resolve(out, file.replace('.mp4', '.vtt')), 'utf8');
  const cues = captions
    .trim()
    .split(/\r?\n\r?\n/)
    .slice(1)
    .map((block) => {
      const [timing, ...lines] = block.split(/\r?\n/);
      const [start, end] = timing.split(' --> ').map(seconds);
      return { start, end, words: lines.join(' ') };
    });
  if (
    !duration ||
    video.width !== 1600 ||
    video.height !== 900 ||
    !audio ||
    !cues.length ||
    Math.abs(Number(audio.duration) - cues.at(-1).end) > 0.2 ||
    cues.at(-1).end > duration ||
    cues.some((c, j) => !(c.start >= (cues[j - 1]?.end ?? 0) && c.end > c.start && c.words) || /procore/i.test(c.words))
  )
    throw new Error('Check video, audio or caption timing in ' + file);
  // Use the first narrated step so a paused lesson shows the actual phone or desktop.
  const frame = execFileSync('ffmpeg', [
    '-nostdin',
    '-loglevel',
    'error',
    '-ss',
    String(cues[0].start + 1),
    '-i',
    resolve(out, file),
    '-frames:v',
    '1',
    '-vf',
    'scale=1120:630',
    '-q:v',
    '3',
    '-f',
    'image2pipe',
    '-vcodec',
    'mjpeg',
    '-',
  ]);
  const poster = 'data:image/jpeg;base64,' + frame.toString('base64');
  lessons.push({ id, code, title, audience, description, file, duration, cues, poster });
  console.log(code, Math.round(duration) + 's', cues.length + ' steps');
}
for (const [name, ids] of groups) {
  const playlist = ids
    .map((id) => lessons[id - 1])
    .map((l) => '#EXTINF:' + Math.round(l.duration) + ',' + l.title + '\n' + l.file);
  await writeFile(resolve(out, name + '.m3u8'), '#EXTM3U\n' + playlist.join('\n') + '\n');
}
const html = await readFile(new URL('./library.html', import.meta.url), 'utf8');
await writeFile(
  resolve(out, 'Start here.html'),
  html.replace('/* DATA */', () => JSON.stringify({ groups, lessons }).replaceAll('<', '\\u003c')),
);
console.log('Total seconds', Math.round(lessons.reduce((sum, l) => sum + l.duration, 0)));
