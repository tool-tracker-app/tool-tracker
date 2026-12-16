import { test, command } from '../e2e/support';
import { studio } from './kit';
import { world } from './world';
import { controls } from './controls';

test('6. Collecting equipment in the field', async ({ browser }) => {
  const demo = await world(browser);
  const s = await studio(
    browser,
    '06-field-inventory',
    'Tool Tracker · Company rollout',
    'Collecting equipment in the field',
  );
  const { app, button, link, field, photo } = controls(s);
  const { sam, dana, maria } = demo.people;
  const toggle = app.getByRole('switch', { name: 'Collect existing field equipment' });
  await s.as(sam, 'desk', '/app/settings');
  await s.say(
    'Already have equipment out in trucks and on job sites? In Settings, turn on field inventory collection for the initial count.',
  );
  await s.tap(toggle);
  await app.locator('[role=switch][aria-checked=true], input[role=switch]:checked').first().waitFor();
  await command(maria.request!, demo.base + '/equipment-submissions', {
    request_key: crypto.randomUUID(),
    description: 'Drill with the blue tape',
    in_my_possession: true,
    location: 'Truck 4',
    notes: 'Blue tape on the case. Already listed under my tools.',
  });
  await s.as(maria, 'phone', '/app/mine', 'Counting the tools in truck 4');
  await s.say('From My tools, tap Add tool. Report one item at a time. A clear photo helps the office recognize it.');
  await s.tap(link('Add tool'));
  await photo('clamp-meter');
  await s.type(field('What is it?'), 'Yellow clamp meter');
  await s.say('Describe it in your own words. Leave the suggested model blank if you’re unsure.');
  await s.point(app.getByRole('checkbox', { name: 'I have this equipment' }));
  await s.say('Leave this checked only if you have it. Otherwise, uncheck it and tell the office where to look.');
  await s.type(app.locator('[name=location]'), 'Truck 4, library job');
  await s.tap(button('Submit for review'));
  const report = app.getByRole('article', { name: 'Submission: Yellow clamp meter' });
  await report.waitFor();
  await s.say(
    'Watch Reported equipment for a reply. The office will check the item before adding anything to inventory.',
  );
  await s.as(dana, 'desk', '/app/operations', 'Checking for duplicates');
  const drill = app.getByRole('article', { name: 'Submission: Drill with the blue tape' });
  await s.say(
    'Dana has two reports in the Queue. Maria has already confirmed that the drill is the one on her record.',
  );
  await s.tap(drill.getByText('Review submission'));
  await s.choose('Existing equipment', /XPH14-001/, drill);
  await s.say(
    'Match only the same physical tool. Matching preserves the current holder and avoids creating a second record.',
  );
  await s.tap(drill.getByRole('button', { name: 'Match existing equipment' }));
  await drill.waitFor({ state: 'hidden' });
  await s.tap(report.getByText('Review submission'));
  await s.say('The meter is less clear. Under Review decision, ask a question before deciding.');
  await s.choose('Review decision', /Ask the reporter/, report);
  await s.type(report.getByLabel('Question for the reporter'), 'What sticker is on the case?');
  await s.tap(button('Ask for clarification'));
  await s.as(maria, 'phone', '/app/mine', 'Answering the office');
  await s.say('Open My tools and reply on the original report. There’s no need to submit the meter again.');
  await s.type(report.getByLabel('Your reply'), 'New purchase, case M-43');
  await s.tap(button('Send clarification'));
  await s.as(dana, 'desk', '/app/operations', 'Registering a new unit');
  await report.getByText('New purchase, case M-43', { exact: false }).waitFor();
  await s.tap(report.getByText('Review submission'));
  await s.say('Dana checked the purchase and confirmed this meter is new. Choose Register new equipment.');
  await s.choose('Review decision', /Register new/, report);
  await s.choose('Tool model', /Clamp meter/, report);
  await s.choose('Home warehouse', /Main warehouse/, report);
  await s.say(
    'The main warehouse is responsible for the meter. Maria checked that she has it, so she becomes the holder.',
  );
  await s.tap(button('Register equipment'));
  await report.waitFor({ state: 'hidden' });
  await s.tap(app.getByRole('checkbox', { name: 'Include reviewed submissions' }));
  await s.say('Include reviewed submissions brings back both decisions. One item was matched and one was registered.');
  await s.as(sam, 'desk', '/app/settings', 'Finishing the rollout');
  await s.say(
    'When the count is complete, turn collection off. From then on, foremen should tell a manager about anything missing from inventory.',
  );
  await s.tap(toggle);
  await s.rest(1000);
  await s.finish();
});
