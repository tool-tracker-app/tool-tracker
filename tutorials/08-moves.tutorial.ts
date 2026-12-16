import { test, command } from '../e2e/support';
import { studio, day } from './kit';
import { world } from './world';
import { controls } from './controls';

test('8. Checkout, transfers and returns', async ({ browser }) => {
  const demo = await world(browser);
  const s = await studio(
    browser,
    '08-checkout-transfers-returns',
    'Tool Tracker · For foremen',
    'Checkout, transfers and returns',
  );
  const { app, button, link, dialog, field } = controls(s);
  const { maria, jordan, sam, dana } = demo.people;
  await demo.offer(sam, demo.assets['Circuit tracer'][0], maria, 'For the library');
  await s.as(maria, 'phone', '/app/mine');
  await s.say('Start in My tools. Before you take anything, check whether someone has already sent it to you.');
  await s.tap(button('Review and accept'));
  await s.say(
    'Maria was sent a circuit tracer, but she needs a pipe threader. If the tool is wrong or never arrived, add a note and decline.',
  );
  await s.type(
    dialog('Circuit tracer transfer review').locator('[name=note]'),
    'Please keep this one. I need a threader.',
  );
  await s.tap(button('Decline'));
  await s.say('Now go to Checkout. Leave Available only on and tap Done to see equipment you can request.');
  await s.tap(link('Checkout'));
  await s.tap(button('Done'));
  await s.type(field('Search tools'), 'threader');
  await s.tap(button('Open Pipe threader'));
  await s.say('Check which warehouse has it and set a return date. Add a note with the job or pickup details.');
  await s.fill(app.getByLabel('Return by'), day(7));
  await s.type(app.getByRole('form', { name: 'Action details' }).locator('[name=note]'), 'Library job, pickup at noon');
  await s.tap(button('Request from North yard'));
  await app
    .getByText(/Requested from North yard/)
    .first()
    .waitFor();
  await s.say(
    'Wait for warehouse approval. Once the office hands it over and approves, look for the tool under My tools.',
  );
  const pending = (await (await dana.request!.get(demo.base + '/tool-requests?pending=true')).json()).items;
  const request = pending.find((r: { requester_id: string }) => r.requester_id === maria.id);
  await command(dana.request!, demo.base + '/tool-requests/' + request.id + '/approve', {
    expected_revision: request.revision,
  });
  await s.as(maria, 'phone', '/app/mine', 'After approval');
  await s.point(button('Open details for Pipe threader'));
  await s.say('Later, Jordan needs the threader. Use Transfer, choose a person, and check the name before sending.');
  await s.tap(button('Transfer Pipe threader'));
  await s.choose('Send to', /To a person/);
  await s.choose('Person', /Jordan Kim/);
  await s.tap(button('Send to Jordan Kim'));
  await s.say(
    'Until Jordan accepts, Maria is responsible. If you picked the wrong person, review the pending transfer and cancel it.',
  );
  await s.as(jordan, 'phone', '/app/mine', 'Receiving the threader');
  await s.tap(button('Review and accept'));
  await s.say(
    'Check that the tool is here and in the condition you expect. Confirm the inspection, then take custody.',
  );
  await s.say(
    'You choose the return date when you accept a transfer. Tap Keep current deadline, or choose an earlier day.',
  );
  await s.tap(app.getByRole('button', { name: /Keep current deadline/ }));
  await s.say(
    'Need it longer? Ask for more time after you accept. Passing a tool to someone else never extends the deadline.',
  );
  await s.tap(app.getByRole('checkbox', { name: 'I have inspected this tool' }));
  await s.tap(button('Accept — take custody'));
  await s.say(
    'Finished with it? Use the same transfer button. This time select Back to a warehouse and choose the actual return location.',
  );
  await s.tap(button('Transfer Pipe threader'));
  await s.choose('Send to', /Back to a warehouse/);
  await s.choose('Warehouse', /North yard/);
  await s.tap(button('Send to North yard'));
  await s.say('Deliver the tool to the warehouse. It stays on your list until the warehouse accepts the return.');
  await s.as(dana, 'desk', '/app/operations', 'Confirming the return');
  await s.tap(button('Review return for Pipe threader'));
  await s.tap(button('Accept return'));
  await s.as(jordan, 'phone', '/app/mine', 'After the return');
  await app.getByRole('heading', { name: 'My tools', exact: true }).waitFor();
  await s.say(
    'The threader is off Jordan’s list. If something stays here after you drop it off, ask the warehouse to check the return.',
  );
  await s.finish();
});
