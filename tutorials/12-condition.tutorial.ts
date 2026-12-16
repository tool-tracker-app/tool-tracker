import { test } from '../e2e/support';
import { studio } from './kit';
import { world } from './world';
import { controls } from './controls';

test('12. Damaged, lost and retired equipment', async ({ browser }) => {
  const demo = await world(browser);
  const s = await studio(
    browser,
    '12-damage-loss-retirement',
    'Tool Tracker · For everyone',
    'Damaged, lost and retired equipment',
  );
  const { app, button, dialog, field, link } = controls(s);
  const { maria, dana } = demo.people;
  await s.as(maria, 'phone', '/app/mine');
  await s.say('If a tool breaks, stop using it. From My tools, open the affected unit and tap Report damaged.');
  await s.tap(button('Open details for Hammer drill'));
  await s.tap(button('Report damaged'));
  await s.say('Describe what happened and attach a clear photo to help the office identify the problem.');
  const form = app.getByRole('form', { name: 'Action details' });
  await s.type(form.locator('[name=description]'), 'Chuck slips when the drill starts');
  await s.attach(form.getByText('Add photo'), form.locator('input[type=file]'), 'tutorials/photos/hammer-drill.jpg');
  await s.tap(button('Report damage'));
  await form.waitFor({ state: 'hidden' });
  await s.say('The damage report travels with the drill. Arrange the repair or return with your manager.');
  await s.tap(button('Close tool details'));
  await s.say('If something is missing, use Report lost. Give the last place you saw it and where you checked.');
  await s.tap(button('Open details for Fish tape'));
  await s.tap(button('Report lost'));
  await s.type(form.locator('[name=description]'), 'Last seen in the library. Checked truck 4.');
  await s.tap(button('Report loss'));
  await form.waitFor({ state: 'hidden' });
  await s.as(dana, 'desk', '/app/operations', 'Reviewing reports');
  await s.point(link('Open Hammer drill'));
  await s.say(
    'Managers see these reports in the Queue under Damaged and lost. Start by reading the report on the drill.',
  );
  await s.tap(link('Open Hammer drill'));
  await s.point(app.getByRole('region', { name: 'Open reports' }));
  await s.say(
    'Once the repair is complete, choose Record service. Record the work and the condition after the repair.',
  );
  await s.tap(button('Record service'));
  const service = dialog('Record service for Hammer drill');
  await s.choose('Condition', /^Serviceable/, service);
  await s.type(service.getByLabel('Work performed'), 'Chuck replaced and tested');
  await s.tap(button('Save service record'));
  await service.waitFor({ state: 'hidden' });
  await s.say('Saving it as serviceable closes the damage report and adds the repair to the timeline.');
  await s.tap(button('Close tool details'));
  await s.open('/app/operations');
  await s.tap(link('Open Fish tape'));
  await s.point(app.getByRole('region', { name: 'Lost tool' }));
  await s.say(
    'A lost tool stays on the holder’s record. If it turns up, choose where it was found. Write it off only if you know it’s gone for good.',
  );
  await s.tap(button('Found, in the warehouse'));
  await s.say('This fish tape came back to the warehouse. Confirm that you have it before taking it back.');
  await s.tap(button('Take it back'));
  await button('Decommission tool').waitFor();
  await s.say(
    'What about an old tool that has reached the end of its useful life? Return it to the warehouse, then choose Decommission tool.',
  );
  await s.open('/app/tools/' + demo.assets['Extension ladder'][1].id);
  await s.tap(button('Decommission tool'));
  await s.tap(app.getByRole('combobox', { name: 'Lifecycle' }));
  await s.say(
    'Retired keeps the history and lets you reinstate the tool later. Disposed is permanent. Check the unit before you confirm.',
  );
  await s.tap(app.getByRole('option', { name: /^Retired/ }));
  await s.type(field('Reason or evidence note'), 'Replaced during annual inspection');
  await s.tap(button('Decommission'));
  await button('Reinstate or dispose').waitFor();
  await s.say(
    'The ladder is retired and out of circulation. The service and custody records are still here if you need them.',
  );
  await s.finish();
});
