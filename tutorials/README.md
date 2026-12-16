# Tool Tracker training

Give the customer the contents of `artifacts/tutorials/Tool Tracker` together. Extract the ZIP before opening **Start here.html**. The player works offline in a browser with H.264 and AAC support. MP4 files also work individually, and the matching English WebVTT files can be imported with them. M3U8 playlists use relative paths.

## Rebuild the library

Use the same local backend, PostgreSQL and Playwright installation as the browser test suite, plus FFmpeg and FFprobe on PATH. The recorder runs real app flows against a temporary database and file-based inbox. The optional integration card is hidden in the recording browser only. The sample scanner uses a video made from the app’s own label sheet. The sample overdue date is set only in the temporary browser database.

- Run `npm run tutorials` to build the app, record the 13 lessons, and generate the library. Narration uses the existing Gemini speech setup in `backend/.env`. Only the scripted narration is sent to the speech service. WAV clips in `artifacts/tutorials/voice` are reused for unchanged lines.
- Run `npm run tutorials:verify` to test local video playback, cue counts, seeking, playlists and mobile layout with Chrome. Set `TUTORIAL_BROWSER=msedge` for Edge.
- For one lesson, build first and run `node scripts/browser-suite.mjs -c tutorials/playwright.config.ts 13-reconciliation`. Use `TUTORIAL_REHEARSAL=1` for an accelerated check that skips narration and recording. Unset it before making a final recording.
- Run `node tutorials/library.mjs` after any individual re-recording. This checks stream formats and caption timing before rebuilding the player and playlists. Keep each line of narration as a single string literal passed to `s.say` so it can be prepared before recording.
- To create a handoff archive in PowerShell, run `Compress-Archive -LiteralPath 'artifacts/tutorials/Tool Tracker' -DestinationPath 'artifacts/tutorials/Tool Tracker Training.zip' -CompressionLevel Fastest -Force`. Only the assembled library belongs in the handoff. The other folders contain production assets and diagnostics.

## Shared in-app training

Record in a clean output directory with the fictional Kestrel Ridge Electric fixture. Verify all 13 lessons and screen content before publishing. The app and offline player use the same lesson IDs and playlists in `src/live/training-catalog.json`. The library builder also produces `artifacts/tutorials/online`. Zip just its 40 files at the archive root (13 MP4, 13 WebVTT, 13 JPEG, durations.json). Keep this private and confirm its SHA-256 through the recording channel. Never include the original customer recordings, HTML, recordings cache, environment or company data.

The release operator verifies the ZIP locally, rehearses publication in a disposable directory and uses the deployed API user under the existing deployment lock to run `publish.py SHA256 MEDIA_ROOT` with that same ZIP on stdin. The script writes only under the dedicated training directory. It validates the bundle before atomically replacing current.json. There is no upload endpoint. Keep the last verified bundle for rollback by re-running the same procedure. To withdraw the entire library, move just current.json aside under the lock. The lesson list remains available. Refresh the page after switching versions.

### Safari streaming

After reviewing the online ZIP, run `python3 tutorials/hls.py online.zip hls.zip` on the recording or release machine with FFmpeg. This creates six-second HLS segments with 25 fps H.264 video and stereo AAC, tied to the SHA-256 of that exact online ZIP. Verify all playlists, playback, seeking and the existing WebVTT tracks in WebKit.

The operator rehearses the matching pair in a disposable media directory. Publish the original bundle first. Under the deployment lock, run `publish_hls.py HLS_ZIP_SHA256 MEDIA_ROOT` as the API user with the private HLS ZIP on stdin. The publisher accepts only the current revision and validates the relative playlist references, timing and segment files before atomically adding the directory. No web-server changes are needed. Recheck the live file hashes and anonymous access. To withdraw HLS only, move the revision directory out of `training/hls` under the lock. MP4s, captions, posters and the original manifest stay in place.
