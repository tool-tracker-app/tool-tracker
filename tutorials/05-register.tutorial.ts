import { test } from '../e2e/support';
import { studio } from './kit';
import { world } from './world';
import { controls } from './controls';

test('5. Adding tools and equipment', async ({ browser }) => {
  const demo = await world(browser);
  const s = await studio(browser, '05-adding-tools', 'Tool Tracker · For managers', 'Adding tools and equipment');
  const { app, button, field, link, dialog, photo, tab } = controls(s);
  await s.as(demo.people.dana, 'desk', '/app/catalog');
  await s.say('Say two new drills just came in. You need one model in the catalog and two tools in Inventory.');
  await s.tap(tab('Categories'));
  await s.say(
    'Categories group related models. Check the starter categories first. This shop has added one for drills.',
  );
  await s.tap(tab('Models'));
  await s.point(button('Edit Hammer drill'));
  await s.say('A model describes what the tool is. Reuse Hammer drill for both units so the crew finds them together.');
  await s.tap(link('Inventory'));
  const add = dialog('Add a tool');
  const start = async () => {
    await s.tap(link('Add tool'));
    await add.waitFor();
    await photo('hammer-drill');
    await s.choose('Tool model', /Hammer drill/, add);
    await s.choose('Home warehouse', /Main warehouse/, add);
    await s.tap(button('More details'));
  };
  await s.say('Choose Add tool, attach a photo, pick the model and select the warehouse responsible for it.');
  await start();
  await s.say('Under More details, enter a shelf or bin so the next person knows exactly where to look.');
  await s.type(add.locator('[name=storage_location]'), 'Rack 2, shelf B');
  await s.type(field('Serial number'), 'XPH14-004');
  await s.say(
    'Use the serial number on this particular drill. Serial numbers and purchase details are only visible to managers and admins.',
  );
  await s.type(field('Purchase price'), '189.00');
  await s.fill(field('Purchase date'), '2026-05-12');
  await s.tap(button('Add tool'));
  await dialog('Hammer drill details').waitFor();
  await s.say('That saves one physical drill. It has its own code and its own history.');
  await s.tap(button('Close tool details'));
  await s.say('For the second drill, repeat Add tool with the same model and a different serial number.');
  await start();
  await s.type(field('Serial number'), 'XPH14-005');
  await s.tap(button('Add tool'));
  await dialog('Hammer drill details').waitFor();
  await s.tap(button('Close tool details'));
  await s.say('What if the item is a laptop, or even a truck? You can add a new model and category right here.');
  await s.tap(link('Add tool'));
  await s.tap(button('Add model'));
  await s.type(add.getByRole('group', { name: 'New model' }).getByLabel('New model', { exact: true }), 'Laptop');
  await s.choose('Category', /Add category/, add);
  await s.type(field('New category'), 'Computers');
  await s.tap(button('Save model'));
  await s.say(
    'Save model adds Laptop to the catalog. You still need to choose its warehouse and save the laptop itself.',
  );
  await s.choose('Home warehouse', /Main warehouse/, add);
  await s.tap(button('Add tool'));
  await dialog('Laptop details').waitFor();
  await s.say(
    'Now anyone registering another laptop can use the same model. Always check for an existing record before adding a unit.',
  );
  await s.finish();
});
