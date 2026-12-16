import { execFileSync } from 'node:child_process';
import { mkdir, copyFile, readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const out = resolve('artifacts/tutorials/Tool Tracker');
const catalog = JSON.parse(await readFile(new URL('../src/live/training-catalog.json', import.meta.url), 'utf8'));
const titles = catalog.lessons.map(({ title, audience, description }) => [title, audience, description]);
const groups = catalog.playlists.map(({ name, ids }) => [name, ids]);
const online = resolve('artifacts/tutorials/online');
await mkdir(online, { recursive: true });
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
  await copyFile(resolve(out, file), resolve(online, code + '.mp4'));
  await writeFile(resolve(online, code + '.vtt'), captions);
  await writeFile(resolve(online, code + '.jpg'), frame);
  const poster = 'data:image/jpeg;base64,' + frame.toString('base64');
  lessons.push({ id, code, title, audience, description, file, duration, cues, poster });
  console.log(code, Math.round(duration) + 's', cues.length + ' steps');
}
await writeFile(resolve(online, 'durations.json'), JSON.stringify(lessons.map((l) => Math.round(l.duration))));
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
