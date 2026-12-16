import { test } from '../e2e/support';
import { studio } from './kit';
import { world } from './world';
import { controls } from './controls';

test('7. Creating and printing tool labels', async ({ browser }) => {
  const demo = await world(browser);
  const s = await studio(
    browser,
    '07-printing-labels',
    'Tool Tracker · For managers',
    'Creating and printing tool labels',
  );
  const { app, button, dialog, link } = controls(s);
  const { dana } = demo.people;
  const name = 'Rotary laser level';
  await s.as(dana, 'desk', '/app/catalog');
  await s.say(
    'These two laser levels look identical. Give each its own label so the crew can confirm the exact tool they have.',
  );
  await s.tap(button('Edit Rotary laser level'));
  const edit = dialog('Edit model');
  const requireCode = edit.getByRole('switch', { name: 'Require the code to accept' });
  await s.point(requireCode);
  await s.say(
    'Every unit has a code. Turn on Require the code to accept for models where you want to use labels. This affects every unit of that model.',
  );
  await s.tap(requireCode);
  await s.tap(button('Save model'));
  await edit.waitFor({ state: 'hidden' });
  await s.say(
    'Already number your equipment? Before printing, open the unit in Inventory and edit its code. Otherwise, keep the code the app assigned.',
  );
  await s.tap(link('Inventory'));
  await s.type(app.getByLabel('Search inventory'), 'laser');
  await s.tap(app.getByRole('button', { name: /^Expand Rotary laser level/ }));
  await s.tap(app.getByRole('button', { name: /^Open Rotary laser level/ }).filter({ hasText: 'DW074-001' }));
  await s.tap(button('Edit'));
  const update = dialog('Edit Rotary laser level');
  await s.say('Use a different code for each tool. Dana is using the shop number already marked on this level.');
  await s.type(update.locator('[name=unit_code]'), 'LV-21', { replace: true });
  await s.tap(button('Save changes'));
  await update.waitFor({ state: 'hidden' });
  await app.locator('.unit-code-card').getByText('LV-21').waitFor();
  await s.tap(button('Close tool details'));
  await s.say(
    'For a whole sheet, go back to Catalog and open the model again. The print link appears once the code requirement is saved.',
  );
  await s.tap(link('Catalog'));
  await s.tap(button('Edit Rotary laser level'));
  await s.tap(link('Print labels for this model'));
  await app.getByRole('img', { name: 'QR code for LV-21' }).waitFor();
  await s.say(
    'Each label pairs a QR code with a readable unit code. Check the count, then choose Print and select your printer.',
  );
  await s.tap(button('Print'));
  await s.page.emulateMedia({ media: 'print' });
  await s.say(
    'Print a test sheet on sticker paper, or use plain paper and tape. Leave the white border around each square intact.',
  );
  await s.page.emulateMedia({ media: 'screen' });
  await s.say(
    'Match each label to its physical unit before sticking it on. Keep the code visible and clear of moving parts.',
  );
  await s.tap(link('Inventory'));
  await s.type(app.getByLabel('Search inventory'), 'laser');
  await s.tap(app.getByRole('button', { name: /^Expand Rotary laser level/ }));
  await s.tap(app.getByRole('button', { name: /^Open Rotary laser level/ }).filter({ hasText: 'LV-21' }));
  await s.point(link('Print label'));
  await s.say(
    'If one label wears out, open that unit and choose Print label. This replaces just its sticker and keeps its history.',
  );
  await s.tap(link('Print label'));
  await app.getByRole('img', { name: 'QR code for LV-21' }).waitFor();
  await s.point(button('Print'));
  await s.say(
    'Test the finished label with your phone. Open the scanned link while signed in and check that it brings up this exact unit.',
  );
  await s.as(dana, 'phone', '/app/code/LV-21', 'Checking the printed label');
  await dialog(name + ' details').waitFor();
  await s.point(app.locator('.unit-code-card'));
  await s.say('The screen shows the same code as the sticker. This level is ready to go.');
  await s.finish();
});
