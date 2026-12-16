import { useQuery } from '@tanstack/react-query';
import { Check, ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { api, result } from './client';
import { collect, usePeople, useReferences, useToolCollection } from './data';
import { useCompany } from './session';
import './experience/getting-started.css';

interface Step {
  title: string;
  note: string;
  to: string;
  done: boolean;
}

/** What a new company does first, in order. Gone once every step is done or the company is running. */
export function useGettingStarted() {
  const c = useCompany();
  const admin = c.can('catalog.manage') && c.can('people.manage');
  const refs = useReferences();
  const people = usePeople({ enabled: admin });
  const tools = useToolCollection(false, { enabled: admin });
  const jobs = useQuery({
    queryKey: [c.company_id, 'jobs', false],
    enabled: admin,
    queryFn: () =>
      collect((offset) =>
        api
          .GET('/api/companies/{company_id}/jobs', { params: { path: c.path, query: { offset, archived: false } } })
          .then(result),
      ),
  });
  if (!admin || !refs.warehouses.data || !people.data || !tools.data || !jobs.data) return null;
  const hasWarehouse = refs.warehouses.data.length > 0;
  const steps: Step[] = [
    {
      title: 'Add a warehouse',
      note: 'Where tools are kept when they aren’t on a job.',
      to: '/app/warehouses?warehouse=new',
      done: hasWarehouse,
    },
    {
      title: 'Add your first tool',
      note: hasWarehouse
        ? 'Pick a category, then name the model you own.'
        : 'Add a warehouse first, so the tool has somewhere to be.',
      to: hasWarehouse ? '/app/tools/new' : '/app/warehouses?warehouse=new',
      done: tools.data.length > 0,
    },
    {
      title: 'Invite your team',
      note: 'Foremen and electricians get an email to join.',
      to: '/app/people?invite=true',
      done: people.data.length > 1,
    },
    {
      title: 'Add a job',
      note: 'Tools are checked out to people on jobs.',
      to: '/app/jobs?job=new',
      done: jobs.data.length > 0,
    },
  ];
  // A company with tools and a team is running; a step it skipped is its own choice.
  const running = tools.data.length > 0 && people.data.length > 1;
  return running || steps.every((step) => step.done) ? null : steps;
}

export function GettingStarted({ steps }: { steps: Step[] }) {
  const done = steps.filter((step) => step.done).length;
  const next = steps.find((step) => !step.done);
  return (
    <section className="getting-started" aria-labelledby="getting-started-title">
      <header className="getting-started__head">
        <h2 id="getting-started-title">Get set up</h2>
        <span className="getting-started__progress">
          {done} of {steps.length} done
        </span>
      </header>
      <ol className="getting-started__steps">
        {steps.map((step, index) => (
          <li key={step.title} className={step.done ? 'is-done' : step === next ? 'is-next' : undefined}>
            <Link
              to={step.to}
              className="getting-started__step"
              aria-label={step.done ? `${step.title}, done` : step.title}
            >
              <span className="getting-started__mark" aria-hidden="true">
                {step.done ? <Check size={16} strokeWidth={2.5} /> : index + 1}
              </span>
              <span className="getting-started__text">
                <span className="getting-started__title">{step.title}</span>
                <span className="getting-started__note">{step.note}</span>
              </span>
              <ChevronRight className="getting-started__chevron" aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ol>
      <Link to="/app/training" className="getting-started__training">
        Watch training videos <ChevronRight size={16} aria-hidden="true" />
      </Link>
    </section>
  );
}
