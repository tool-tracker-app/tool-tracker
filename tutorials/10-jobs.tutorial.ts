import { test } from '../e2e/support';
import { studio } from './kit';
import { world } from './world';
import { controls } from './controls';

test('10. Managing jobs and crews', async ({ browser }) => {
  const demo = await world(browser);
  const s = await studio(browser, '10-jobs-and-crews', 'Tool Tracker · For managers', 'Managing jobs and crews');
  const { app, button, dialog, field, tab } = controls(s);
  await s.as(demo.people.dana, 'desk', '/app/jobs');
  await s.say('Use Jobs to see who is working together and which tools those people hold. Start with Add job.');
  await s.tap(button('Add job'));
  await s.type(field('Job name'), 'West school');
  await s.tap(dialog('Add job').getByRole('button', { name: 'Add job', exact: true }));
  await s.tap(button('Open West school'));
  await s.say('Pick a name your crew will recognize. To change it, open Details, update the job name and save.');
  await s.tap(tab('Details'));
  await s.type(field('Job name'), 'West school lighting', { replace: true });
  await s.tap(button('Save name'));
  await dialog('West school lighting').waitFor();
  await s.say(
    'Go to People and choose Edit people. Select the crew for this job. You can come back and change the list as work moves along.',
  );
  await s.tap(tab('People'));
  await s.tap(button('Edit people'));
  const crew = dialog('People on West school lighting');
  for (const name of ['Maria Lopez', 'Jordan Kim']) await s.tap(crew.getByRole('checkbox', { name, exact: true }));
  await s.tap(crew.getByRole('button', { name: 'Save', exact: true }));
  await crew.waitFor({ state: 'hidden' });
  await s.say(
    'An admin can let employees join directly, require approval, or leave assignments to managers. A Requests tab appears when there are decisions waiting.',
  );
  await s.tap(tab('Tools'));
  await s.say(
    'Tools shows what the people on this crew are carrying. A person can work on several jobs. Check with the holder for the exact location.',
  );
  await s.say(
    'At closeout, make sure the crew arranges any returns or transfers. Archiving a job won’t check tools back in.',
  );
  await s.tap(tab('Details'));
  await s.tap(button('Archive job'));
  const archive = dialog('Archive job');
  await s.say('Archiving takes people off this job and keeps its history. Confirm when work is finished.');
  await s.tap(archive.getByRole('button', { name: 'Archive job' }));
  await archive.waitFor({ state: 'hidden' });
  await s.say('If work starts again, look under Archived. Restore the job, then select the crew for the new work.');
  await s.finish();
});
