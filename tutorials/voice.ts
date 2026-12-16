import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const dir = resolve('artifacts/tutorials/voice');
const model = 'gemini-2.5-flash-preview-tts';
const speaker = 'Charon';
const direction = 'Say in a calm, plain, matter-of-fact voice at a normal pace: ';
const rate = 24_000;

export type Clip = { path: string; seconds: number };

/** The narration for one step: spoken once by Gemini, then kept so a re-record reuses it. */
export async function voice(text: string): Promise<Clip> {
  const path = resolve(dir, `${createHash('sha1').update(`${model}|${speaker}|${text}`).digest('hex')}.wav`);
  if (!existsSync(path)) {
    await mkdir(dir, { recursive: true });
    await writeFile(path, wav(await speak(text)));
  }
  return { path, seconds: ((await stat(path)).size - 44) / (rate * 2) };
}

/**
 * Speak every step of this tutorial before any recording starts, so waiting on the speech
 * service never shows up as dead air in a video.
 */
export async function prepareVoices(file: string) {
  const source = await readFile(file, 'utf8');
  for (const [, text] of source.matchAll(/\.say\(\s*'([^']+)'/g)) await voice(text);
}

async function apiKey() {
  // The browser suite runs the app with a placeholder key, so read the real one from the file.
  const line = (await readFile('backend/.env', 'utf8'))
    .split(/\r?\n/)
    .find((item) => item.startsWith('GEMINI_API_KEY='));
  const key = line
    ?.slice('GEMINI_API_KEY='.length)
    .trim()
    .replace(/^["']|["']$/g, '');
  if (!key) throw new Error('Narration needs GEMINI_API_KEY in backend/.env.');
  return key;
}

async function speak(text: string) {
  const key = await apiKey();
  let failure = '';
  for (let attempt = 0; attempt < 5; attempt += 1) {
    if (attempt) await new Promise((done) => setTimeout(done, 8000 * attempt));
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: direction + text }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: speaker } } },
        },
      }),
    });
    const body = await response.json().catch(() => ({}));
    const data = body.candidates?.[0]?.content?.parts?.find((part: { inlineData?: unknown }) => part.inlineData)
      ?.inlineData?.data;
    if (response.ok && data) return Buffer.from(data, 'base64');
    failure = `${response.status} ${JSON.stringify(body.error?.message ?? body).slice(0, 300)}`;
  }
  throw new Error(`Gemini did not return narration for "${text}": ${failure}`);
}

/** Gemini returns bare 16-bit mono PCM; ffmpeg wants a header on it. */
function wav(pcm: Buffer) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}
