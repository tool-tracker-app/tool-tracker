import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Play } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, result } from './client';
import { Button, ErrorState, LoadingState, PageHeading, SearchField } from './kit';
import { useCompany } from './session';
import { lessons, playlists } from './training-catalog.json';
import './experience/training.css';

const code = (n: number) => String(n).padStart(2, '0');
const duration = (n: number) => Math.floor(n / 60) + ':' + code(n % 60);
type Lesson = (typeof lessons)[number];

function Player({ lesson, source, next, hls }: { lesson: Lesson; source: string; next?: Lesson; hls: boolean }) {
  // Desktop Chrome also reports "maybe" for HLS. Keep its working MP4 path.
  const [nativeHls] = useState(() => {
    const apple = navigator.vendor.startsWith('Apple') || /iPhone|iPad|iPod/.test(navigator.userAgent);
    return hls && apple && Boolean(document.createElement('video').canPlayType('application/vnd.apple.mpegurl'));
  });
  const [usePlaylist, setUsePlaylist] = useState(nativeHls);
  const [playback, setPlayback] = useState<'stream' | 'loading' | 'buffered' | 'failed'>('stream');
  const [localUrl, setLocalUrl] = useState('');
  const [showPlayHint, setShowPlayHint] = useState(false);
  const [resumeAt, setResumeAt] = useState(0);

  // If the MP4 stream also fails, retry once
  // through a regular same-origin GET. Only hold this lesson while it is open.
  const buffer = playback === 'loading' || playback === 'buffered';
  useEffect(() => {
    if (!buffer) return;
    const controller = new AbortController();
    let url: string | undefined;
    async function load() {
      try {
        const response = await fetch(source + '.mp4', {
          signal: controller.signal,
          credentials: 'same-origin',
          cache: 'no-store',
        });
        if (response.status !== 200 || response.headers.get('Content-Type')?.split(';')[0] !== 'video/mp4')
          throw new Error('Expected a complete training video.');
        const file = new Blob([await response.arrayBuffer()], { type: 'video/mp4' });
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(file);
        setLocalUrl(url);
        setShowPlayHint(true);
        setPlayback('buffered');
      } catch {
        if (!controller.signal.aborted) setPlayback('failed');
      }
    }
    void load();
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [buffer, source]);

  return (
    <section className="training-player" aria-label="Lesson player">
      <Link to="/app/training">
        <ArrowLeft size={17} /> Back to lessons
      </Link>
      <h2>{lesson.title}</h2>
      {playback === 'loading' ? (
        <LoadingState label="Loading video…" />
      ) : playback === 'failed' ? (
        <ErrorState
          message="Couldn’t load this lesson. Check your connection and try again."
          onRetry={() => setPlayback('loading')}
        />
      ) : (
        <video
          key={usePlaylist ? 'hls' : 'mp4'}
          controls
          playsInline
          preload="none"
          poster={source + '.jpg'}
          aria-label={lesson.title}
          src={playback === 'buffered' ? localUrl : source + (usePlaylist ? '.m3u8' : '.mp4')}
          onPlaying={() => setShowPlayHint(false)}
          onLoadedMetadata={(e) => {
            if (resumeAt > 0) e.currentTarget.currentTime = resumeAt;
          }}
          onError={(e) => {
            // A failed caption track must never replace a working video.
            if (e.target !== e.currentTarget) return;
            if (e.currentTarget.currentTime > 0) setResumeAt(e.currentTarget.currentTime);
            if (usePlaylist) {
              setUsePlaylist(false);
              setShowPlayHint(true);
              return;
            }
            setPlayback(playback === 'stream' ? 'loading' : 'failed');
          }}
        >
          <track kind="captions" srcLang="en" label="English" src={source + '.vtt'} />
        </video>
      )}
      {showPlayHint && (playback === 'stream' || playback === 'buffered') && (
        <p role="status">Press play to continue with the alternate video.</p>
      )}
      {nativeHls && (
        <div>
          <Button
            variant="secondary"
            onClick={() => {
              setUsePlaylist(!usePlaylist);
              setPlayback('stream');
              setShowPlayHint(false);
              setResumeAt(0);
            }}
          >
            {usePlaylist ? 'Switch to MP4' : 'Switch to streaming'}
          </Button>
        </div>
      )}
      <p>{lesson.description}</p>
      {next && (
        <Link to={'?lesson=' + next.id}>
          Next lesson · {next.title} <ArrowRight size={17} />
        </Link>
      )}
    </section>
  );
}

export default function TrainingPage() {
  const c = useCompany();
  const [params] = useSearchParams();
  const [search, setSearch] = useState('');
  const [group, setGroup] = useState(playlists[0]);
  const recommended = playlists[c.can('company.manage') ? 3 : c.can('tools.manage') ? 2 : 1];
  const library = useQuery({
    queryKey: [c.company_id, 'training'],
    queryFn: () => api.GET('/api/companies/{company_id}/training', { params: { path: c.path } }).then(result),
    refetchInterval: (query) => (query.state.data?.revision ? false : 60000),
  });
  const selected = lessons.find((l) => String(l.id) === params.get('lesson'));
  const query = search.trim().toLowerCase();
  const visible = lessons.filter(
    (l) => group.ids.includes(l.id) && [l.title, l.description, l.audience].join(' ').toLowerCase().includes(query),
  );
  const revision = library.data?.revision;
  const source = (id: number) => '/api/companies/' + c.company_id + '/training/' + revision + '/' + code(id);
  const sequence = selected && visible.includes(selected) ? visible : lessons;
  return (
    <div className="page-content training-page">
      <PageHeading title="Training" status={lessons.length + ' lessons'} />
      {library.isPending ? (
        <LoadingState label="Loading lessons…" />
      ) : library.isError ? (
        <ErrorState message="Could not load training." onRetry={() => void library.refetch()} />
      ) : selected && revision ? (
        <Player
          key={source(selected.id) + String(library.data.hls)}
          hls={library.data.hls}
          lesson={selected}
          source={source(selected.id)}
          next={sequence[sequence.indexOf(selected) + 1]}
        />
      ) : (
        <>
          <div className="training-toolbar">
            <SearchField
              compact
              hideLabel
              label="Search lessons"
              placeholder="Search lessons…"
              value={search}
              onChange={setSearch}
            />
            <div className="training-playlists" role="group" aria-label="Playlists">
              {playlists.map((p) => (
                <button
                  type="button"
                  key={p.name}
                  aria-pressed={group === p}
                  onClick={() => {
                    setGroup(p);
                    setSearch('');
                  }}
                >
                  {p.name}
                  {p === recommended && <span>Suggested</span>}
                </button>
              ))}
            </div>
          </div>
          {!revision && <p role="status">Videos are being prepared. This page will update when they’re ready.</p>}
          {!visible.length && (
            <div role="status">
              No matching lessons.{' '}
              <Button
                variant="ghost"
                onClick={() => {
                  setSearch('');
                  setGroup(playlists[0]);
                }}
              >
                Show all lessons
              </Button>
            </div>
          )}
          <ol className="training-grid">
            {visible.map((l) => {
              const copy = (
                <div className="training-copy">
                  <span>
                    {code(l.id)} · {l.audience}
                  </span>
                  <h2>{l.title}</h2>
                  <p>{l.description}</p>
                </div>
              );
              return (
                <li key={l.id}>
                  {revision ? (
                    <Link to={'?lesson=' + l.id}>
                      <div className="training-still">
                        <img loading="lazy" alt="" src={source(l.id) + '.jpg'} width="1120" height="630" />
                        <Play size={40} fill="currentColor" aria-hidden="true" />
                        <span>{duration(library.data.durations[l.id - 1])}</span>
                      </div>
                      {copy}
                    </Link>
                  ) : (
                    copy
                  )}
                </li>
              );
            })}
          </ol>
        </>
      )}
    </div>
  );
}
