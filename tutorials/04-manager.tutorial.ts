import { test } from '../e2e/support';
import { studio } from './kit';
import { world } from './world';

test('4. Getting started as a manager', async ({ browser }) => {
  const demo = await world(browser);
  const s = await studio(
    browser,
    '04-manager-quick-start',
    'Tool Tracker · For managers',
    'Getting started as a manager',
  );
  const { app } = s;
  const button = (name: string) => app.getByRole('button', { name, exact: true });
  const nav = (name: string) =>
    app.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name, exact: true });
  const dialog = (name: string) => app.getByRole('dialog', { name, exact: true });

  await s.as(demo.people.dana, 'desk', '/app/operations');
  await app.getByRole('heading', { name: 'Queue', exact: true }).waitFor();
  await s.say('A manager’s day starts in the Queue. It lists everything that is waiting on the office.');
  await s.say(
    'Tom has asked for a band saw. Open his request to check the note and decide whether to approve or decline.',
  );
  await s.tap(button('Review request for Portable band saw'));
  await s.say('Approve when you hand it over. Tom becomes responsible for the saw immediately.');
  await s.tap(button('Approve'));
  await s.say('Chris is returning a ladder to the North yard. Accept the return once the ladder is actually back.');
  await s.tap(button('Review return for Extension ladder'));
  await s.tap(dialog('Review Extension ladder').getByRole('button', { name: 'Accept return', exact: true }));
  await dialog('Review Extension ladder').waitFor({ state: 'hidden' });

  await s.say('Damaged and lost tools are listed below. Tom reported a saw with a broken blade clamp.');
  await s.tap(app.getByRole('link', { name: 'Open Reciprocating saw' }));
  const saw = dialog('Reciprocating saw details');
  await saw.waitFor();
  await s.point(saw.getByRole('region', { name: 'Open reports', exact: true }), 1400);
  await s.say('Check the open report before sending a tool out. Scroll down to the timeline for the full history.');
  await s.point(saw.getByRole('region', { name: 'Timeline' }));
  await s.tap(saw.getByRole('button', { name: 'Close tool details', exact: true }));

  await s.say('Inventory answers the question you get asked most: where is it, and who has it?');
  await s.tap(nav('Inventory'));
  await app.getByRole('heading', { name: 'Inventory', exact: true }).waitFor();
  await s.tap(app.getByRole('button', { name: /^Expand Hammer drill/ }));
  await s.say('Tools of the same model are grouped. Open the group to see each one and who is holding it.');
  await s.point(app.getByRole('button', { name: /^Open Hammer drill/ }).filter({ hasText: 'Maria Lopez' }), 1400);
  await s.say('Filter to what is available right now, or search by name or serial number.');
  await s.tap(app.getByRole('tab', { name: /^Available/ }));
  await s.type(app.getByLabel('Search inventory'), 'fluke');
  await s.rest(1200);

  await s.say('Jobs show who is on each crew and which tools are out there.');
  await s.tap(nav('Jobs'));
  await s.tap(button('Open Library wiring'));
  const job = dialog('Library wiring');
  await s.tap(job.getByRole('tab', { name: 'Tools', exact: true }));
  await s.rest(1300);
  await s.tap(job.getByRole('button', { name: 'Close dialog', exact: true }));

  await s.say('Foremen shows each person, the jobs they are on, and how many tools they are carrying.');
  await s.tap(nav('Foremen'));
  await s.point(app.getByRole('heading', { name: 'Maria Lopez', exact: true }), 1500);
  await s.say('And Activity keeps a record of everything that has happened, for when you need to look back.');
  await s.tap(nav('Activity'));
  await s.rest(1500);
  await s.finish();
});
