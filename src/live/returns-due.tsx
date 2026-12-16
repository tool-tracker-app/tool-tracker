import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api, result } from './client';
import { calendarDate, formatStamp } from './format';
import { QueueSection } from './queue-list';
import { useCompany } from './session';

/** Read-only updates for the office, scoped to the warehouses the viewer manages. */
export function ReturnsDue() {
  const c = useCompany();
  const { data } = useQuery({
    queryKey: [c.company_id, 'returns-due'],
    queryFn: () => api.GET('/api/companies/{company_id}/returns-due', { params: { path: c.path } }).then(result),
    refetchInterval: 30_000,
  });
  const notices = data?.extension_notices ?? [];
  if (!data || (!data.overdue.length && !notices.length)) return null;
  return (
    <>
      {data.overdue.length > 0 && (
        <QueueSection title="Overdue" count={data.overdue.length}>
          {data.overdue.map((item) => (
            <li key={item.asset_id} className="queue-row returns-row">
              <Link className="returns-row__text" to={`/app/tools/${item.asset_id}`}>
                <strong>
                  {item.holder_name} has the {item.name}
                </strong>
                <span className="queue-row__meta returns-row__late">
                  {item.unit_code} · due {calendarDate(item.due_on)} · {item.days_overdue}{' '}
                  {item.days_overdue === 1 ? 'day' : 'days'} late
                </span>
              </Link>
            </li>
          ))}
        </QueueSection>
      )}
      {notices.length > 0 && (
        <QueueSection title="Return dates extended" count={notices.length}>
          {notices.map((item) => (
            <li key={item.id} className="queue-row returns-row">
              <Link className="returns-row__text" to={`/app/tools/${item.asset_id}`}>
                <strong>
                  {item.holder_name} extended the {item.name} to {calendarDate(item.due_on)}
                </strong>
                {item.note && <span className="queue-row__note">“{item.note}”</span>}
                <span className="queue-row__meta">
                  {item.unit_code} · {formatStamp(item.changed_at)}
                </span>
              </Link>
            </li>
          ))}
        </QueueSection>
      )}
    </>
  );
}
