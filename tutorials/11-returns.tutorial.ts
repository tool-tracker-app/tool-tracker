import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { test, command } from '../e2e/support';
import { studio, day } from './kit';
import { world } from './world';
import { controls } from './controls';

test('11. Due dates and extensions', async ({ browser }) => {
  const demo = await world(browser);
  // Backdate only the current sample custody in the ephemeral browser database.
  if (process.env.NELSON_BROWSER_ISOLATED !== '1' || !process.env.POSTGRES_DB?.startsWith('nelson_browser_'))
    throw new Error('An isolated browser database is required.');
  const python = resolve('backend/.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  execFileSync(python, [
    'backend/manage.py',
    'shell',
    '-c',
    [
      'from equipment.models import CustodyPeriod',
      'from django.conf import settings',
      'from django.utils.timezone import localdate',
      'from datetime import timedelta',
      'assert settings.DATABASES["default"]["NAME"].startswith("nelson_browser_")',
      `period = CustodyPeriod.objects.get(asset_id="${demo.assets['Impact driver'][0].id}",ends_at=None)`,
      'period.due_on = localdate() - timedelta(days=2)',
      'period.save(update_fields=["due_on"])',
    ].join('\n'),
  ]);
  const s = await studio(browser, '11-due-dates', 'Tool Tracker · For everyone', 'Due dates and extensions');
  const { app, button, field } = controls(s);
  const { maria, dana, jordan } = demo.people;
  const id = demo.assets['Circuit tracer'][0].id;
  await s.as(maria, 'phone', '/app/checkout/' + id + '?action=request');
  await s.say(
    'Every checkout request needs a return date. Pick the day you expect to bring the tracer back so the warehouse can plan around it.',
  );
  await s.fill(app.getByLabel('Return by'), day(3));
  await s.tap(button('Request from Main warehouse'));
  await app
    .getByText(/Requested from Main warehouse/)
    .first()
    .waitFor();
  const pending = (await (await dana.request!.get(demo.base + '/tool-requests?pending=true')).json()).items;
  const request = pending.find((r: { asset_id: string }) => r.asset_id === id);
  await command(dana.request!, demo.base + '/tool-requests/' + request.id + '/approve', {
    expected_revision: request.revision,
  });
  await s.as(maria, 'phone', '/app/mine', 'After checkout');
  await s.tap(button('Open details for Circuit tracer'));
  const due = app.getByRole('status').filter({ hasText: 'Due back' });
  await s.point(due);
  await s.tap(button('Extend return date'));
  await s.say('Choose when you expect to bring it back.');
  await s.point(app.getByText('This updates the date immediately and notifies the office.'), 2200);
  await s.fill(app.getByLabel('New return date'), day(8));
  await s.type(field('Note for the office (optional)'), 'Inspection moved to next week');
  await s.tap(button('Save return date'));
  await s.point(due, 1800);
  await s.as(dana, 'desk', '/app/operations', 'Return date notifications');
  await s.point(app.getByRole('region', { name: 'Return dates extended' }), 2800);
  await s.point(app.getByRole('region', { name: 'Overdue', exact: true }));
  await s.say(
    'Under Overdue, look for the holder, tool, due date and days late. Jordan’s driver is two days overdue. Follow up with him directly.',
  );
  await s.as(jordan, 'phone', '/app/mine', 'Extending an overdue return date');
  await s.tap(button('Open details for Impact driver'));
  await s.tap(button('Extend return date'));
  await s.say('Choose when you expect to bring it back.');
  await s.fill(app.getByLabel('New return date'), day(2));
  await s.tap(button('Save return date'));
  await s.point(due, 2200);
  await s.finish();
});
