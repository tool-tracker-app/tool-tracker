import { useState } from 'react';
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

function Player({ lesson, source, next }: { lesson: Lesson; source: string; next?: Lesson }) {
  const [failed, setFailed] = useState(false);
  return (
    <section className="training-player" aria-label="Lesson player">
      <Link to="/app/training">
        <ArrowLeft size={17} /> Back to lessons
      </Link>
      <h2>{lesson.title}</h2>
      {failed ? (
        <ErrorState
          message="Video unavailable. Refresh the library and try again."
          onRetry={() => window.location.reload()}
        />
      ) : (
        <video
          controls
          playsInline
          preload="none"
          poster={source + '.jpg'}
          aria-label={lesson.title}
          src={source + '.mp4'}
          onError={() => setFailed(true)}
        >
          <track kind="captions" srcLang="en" label="English" src={source + '.vtt'} />
        </video>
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
          key={source(selected.id)}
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
