import { test, command } from '../e2e/support';
import { studio } from './kit';
import { world } from './world';
import { controls } from './controls';

test('13. Reconciliation and incorrect records', async ({ browser }) => {
  const demo = await world(browser);
  const s = await studio(
    browser,
    '13-reconciliation',
    'Tool Tracker · For managers',
    'Reconciliation and incorrect records',
  );
  const { app, button, link, dialog } = controls(s);
  const { dana, sam } = demo.people;
  const { base, assets } = demo;
  // A second entry for the same tracer, with a new code but missing its serial number.
  const tracer = await (await sam.request!.get(base + '/tools/' + assets['Circuit tracer'][0].id)).json();
  const duplicate = await command(sam.request!, base + '/tools', {
    request_key: crypto.randomUUID(),
    tool_model_id: tracer.tool_model_id,
    warehouse_id: demo.warehouses.main.id,
    unit_code: 'TR-NEW',
  });
  const radio = (name: string) => app.getByRole('radio', { name, exact: true });
  const open = async (name: string, kind: RegExp, details: string) => {
    await s.tap(button('Open reconciliation case'));
    const form = dialog('Open a reconciliation case for ' + name);
    await s.choose('What’s wrong?', kind, form);
    await s.type(form.locator('[name=narrative]'), details);
  };
  const queue = async (name: string) => {
    await s.tap(button('Open case'));
    await button('Open case').waitFor({ state: 'hidden' });
    await s.tap(button('Close tool details'));
    await s.tap(
      app.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Queue', exact: true }),
    );
    await s.point(link('Fix the record for ' + name));
  };
  const settle = async (name: string, note: string, submit: string) => {
    const form = dialog('Resolve ' + name);
    await s.type(form.locator('[name=note]'), note);
    await s.tap(button(submit));
    await form.waitFor({ state: 'hidden' });
    await app.getByText('No open reconciliation cases match this view.').waitFor();
  };
  await s.as(dana, 'desk', '/app/tools', 'Checking an inventory discrepancy');
  await s.say(
    'When a tool changes hands today, use a normal transfer. Use reconciliation when something already happened and the record is wrong.',
  );
  await s.say(
    'We’ll fix three problems. A drill is with the wrong person, a level is missing, and one tracer has two records.',
  );
  await s.type(app.getByLabel('Search inventory'), 'Hammer drill');
  await s.tap(app.getByRole('button', { name: /^Expand Hammer drill/ }));
  await s.tap(app.getByRole('button', { name: /^Open Hammer drill/ }).filter({ hasText: 'Maria Lopez' }));
  await s.say(
    'The drill is listed under Maria, but Jordan says it’s in his truck. Start with the exact unit. Check the code and the name of the person holding it.',
  );
  await s.point(button('Open reconciliation case'));
  await s.say(
    'Open a reconciliation case. Pick Someone else has it and write down what you know. Opening the case leaves custody unchanged.',
  );
  await open('Hammer drill', /Someone else has it/, 'Jordan reports this drill in truck 7. Verify the label.');
  await queue('Hammer drill');
  await s.say(
    'Find the case in the Queue under Records to fix. You can leave it here while you talk to both people and check the label.',
  );
  await s.tap(link('Fix the record for Hammer drill'));
  await s.tap(radio('Records are right'));
  await s.say(
    'If the drill turns out to be with Maria after all, choose Records are right. Closing that way leaves the holder alone.',
  );
  await s.tap(radio('Someone else has it'));
  await s.say(
    'In this case both people agree. Jordan read the code off the drill and it matches. Select the actual holder.',
  );
  await s.choose('Who has it now?', /Jordan Kim/);
  await s.say(
    'Add a note explaining the evidence. Move custody updates the record immediately, so confirm the name first.',
  );
  await settle('Hammer drill', 'Both confirmed. Jordan read the matching code.', 'Move custody');
  await s.say('The case has left the open list. Let’s check the result on the drill itself.');
  await s.open('/app/tools/' + assets['Hammer drill'][0].id);
  await s.point(app.getByRole('region', { name: 'Current custody' }).getByText('Jordan Kim', { exact: false }).first());
  await s.say('Jordan is now the holder. That corrects the record without asking anyone to accept a new transfer.');
  await s.open('/app/tools/' + assets['Rotary laser level'][0].id);
  await s.say(
    'Next, a laser level is on the warehouse list, but the shelf is empty. Open a missing tool case and describe where you looked.',
  );
  await open('Rotary laser level', /It’s missing/, 'Missing from the layout shelf after the library job.');
  await queue('Rotary laser level');
  await s.tap(link('Fix the record for Rotary laser level'));
  await s.say('Leave the case open while you search. Once you know what happened, choose Found or Write off.');
  await s.tap(radio('Write off'));
  await s.say(
    'Write off is permanent. It disposes of the tool and declines open requests. Never use it just to clear the Queue.',
  );
  await s.tap(radio('Found'));
  await s.say(
    'The north yard found our level on a returns cart. Check the code, choose Found and select where it is now.',
  );
  await s.choose('Where is it now?', /North yard/);
  await settle('Rotary laser level', 'Code confirmed on the north yard returns cart.', 'Mark found');
  await s.say('Last, two records for one physical tool. A second entry was created during the initial count.');
  await s.open('/app/tools/' + duplicate.id);
  await s.say(
    'Start on one of the entries and choose It’s registered twice. You’ll need to identify the other record as well.',
  );
  await open('Circuit tracer', /It’s registered twice/, 'Extra entry from truck count. One tracer in the shop.');
  await s.choose('The other record', new RegExp(tracer.unit_code));
  await s.say(
    'Select the other entry by its code or serial number. Two tools with the same model name might still be different units.',
  );
  await queue('Circuit tracer');
  await s.tap(link('Fix the record for Circuit tracer'));
  await s.point(app.getByRole('radiogroup', { name: 'Record to keep' }));
  await s.say(
    'Compare both records side by side. Check codes, photos, serial numbers and holders against the equipment in front of you.',
  );
  await s.tap(radio('Not a duplicate'));
  await s.say(
    'Found two physical tracers? Choose Not a duplicate and close the case. Both records will stay in inventory.',
  );
  await s.tap(radio('Merge'));
  await s.say(
    'Here the warehouse verified it has only one tracer. Resolve any pending requests or transfers before merging.',
  );
  await s.tap(app.getByRole('radio', { name: /Keep Circuit tracer.*61-534-001/ }));
  await s.say(
    'Keep the original record with the serial number and the label on the tool. Check which entry says Keep and which says Retire.',
  );
  await s.say(
    'A merge retires the extra record. A missing serial number or photo can carry over. Double check the code you’re keeping before you commit.',
  );
  await settle('Circuit tracer', 'One unit verified. Keeping the original sticker and serial.', 'Merge records');
  await s.say(
    'All three cases are settled. If you’re unsure about any decision, leave the case open until you can verify it.',
  );
  await s.finish();
});
