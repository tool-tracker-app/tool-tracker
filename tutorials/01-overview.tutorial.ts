import { test } from '../e2e/support';
import { studio, day } from './kit';
import { world } from './world';

test('1. How Tool Tracker works', async ({ browser }) => {
  const demo = await world(browser);
  const { maria, jordan, dana } = demo.people;
  const s = await studio(browser, '01-how-tool-tracker-works', 'Tool Tracker · Overview', 'How Tool Tracker works');
  const { app } = s;
  const button = (name: string) => app.getByRole('button', { name, exact: true });
  const tab = (name: string) => app.getByRole('navigation', { name: 'Main' }).getByRole('link', { name, exact: true });
  const accept = async () => {
    await s.tap(
      app
        .getByRole('article', { name: 'Rotary laser level pending handoff' })
        .getByRole('button', { name: 'Review and accept' }),
    );
    const review = app.getByRole('dialog', { name: 'Rotary laser level transfer review', exact: true });
    await s.say(
      'Jordan chooses a return date before he accepts. He can keep the existing deadline or pick an earlier day.',
    );
    await s.tap(review.getByRole('button', { name: /Keep current deadline/ }));
    await s.tap(review.getByRole('checkbox', { name: 'I have inspected this tool' }));
    await s.tap(review.getByRole('button', { name: 'Accept — take custody', exact: true }));
    await review.waitFor({ state: 'hidden' });
  };

  await s.as(maria, 'phone', '/app/mine');
  await app.getByRole('heading', { name: 'My tools', exact: true }).waitFor();
  await s.say(
    'Who has the laser level? Follow one tool from the warehouse to two foremen and back. Watch when the name on the record changes.',
  );
  await s.say('Maria is a foreman. She needs a laser level for the library job, so she opens Checkout.');
  await s.tap(tab('Checkout'));
  const filters = app.getByRole('dialog', { name: 'Catalog filters', exact: true });
  await s.tap(filters.getByRole('button', { name: 'Done', exact: true }));
  await s.type(app.getByLabel('Search tools', { exact: true }), 'laser');
  await s.tap(button('Open Rotary laser level').first());
  const request = button('Request from Main warehouse');
  await request.waitFor();
  await s.say('Choose when you expect to bring it back.');
  await s.fill(app.getByLabel('Return by'), day(5));
  await s.say('She adds a note so the office knows why, and sends the request.');
  await s.type(
    app.getByRole('form', { name: 'Action details', exact: true }).getByLabel('Note'),
    'Layout at the library',
  );
  await s.tap(request);
  await app.getByText('Requested from Main warehouse. Waiting for review.').first().waitFor();
  await s.say('The tool has not moved. The request is waiting for the office.');

  await s.as(dana, 'desk', '/app/operations', 'Manager, at the office');
  const waiting = button('Review request for Rotary laser level');
  await waiting.waitFor();
  await s.say('Dana is a manager. Requests land in her Queue, under Needs you.');
  await s.tap(waiting);
  const review = app.getByRole('dialog', { name: 'Review Rotary laser level', exact: true });
  await s.say(
    'Dana checks the request. When she hands over the level, she taps Approve. That puts it straight on Maria’s record.',
  );
  const pending = await (await dana.request!.get(demo.base + '/tool-requests?pending=true')).json();
  const unit = pending.items.find((r: { requester_id: string }) => r.requester_id === maria.id);
  await s.tap(review.getByRole('button', { name: 'Approve', exact: true }));
  await review.waitFor({ state: 'hidden' });
  await s.as(maria, 'phone', '/app/mine', 'At the warehouse');
  await s.point(button('Open details for Rotary laser level'), 1300);

  await s.say(
    'Later, Jordan needs it on another job. Maria does not take it back to the warehouse. She transfers it straight to him.',
  );
  await s.tap(button('Transfer Rotary laser level'));
  await s.choose('Send to', /To a person/);
  await s.choose('Person', /Jordan Kim/);
  await s.tap(button('Send to Jordan Kim'));
  await s.say('It stays with Maria until Jordan accepts. Jordan needs to check the tool before accepting.');

  await s.as(jordan, 'phone', '/app/mine', 'Foreman, on site');
  await app.getByRole('article', { name: 'Rotary laser level pending handoff' }).waitFor();
  await s.say('Jordan sees the transfer on his phone, inspects the tool, and accepts it.');
  await accept();

  await s.say('At the end of the job, Jordan starts a return to the warehouse.');
  await s.tap(button('Transfer Rotary laser level'));
  await s.choose('Send to', /Back to a warehouse/);
  await s.choose('Warehouse', /Main warehouse/);
  await s.tap(button('Send to Main warehouse'));
  await s.as(dana, 'desk', '/app/operations', 'Back at the warehouse');
  await s.tap(button('Review return for Rotary laser level'));
  await s.say(
    'Jordan is still responsible until the warehouse receives the level. Dana checks it in by accepting the return.',
  );
  await s.tap(button('Accept return'));
  await s.open('/app/tools/' + unit.asset_id);
  await s.point(app.getByRole('region', { name: 'Timeline', exact: true }));
  await s.say('The timeline keeps the whole trip. If you ever need to know who had a tool and when, start here.');
  await s.finish();
});
