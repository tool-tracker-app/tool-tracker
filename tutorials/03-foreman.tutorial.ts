import { test } from '../e2e/support';
import { studio, day } from './kit';
import { world } from './world';

test('3. Getting started as a foreman', async ({ browser }) => {
  const demo = await world(browser, true);
  const { alex, maria } = demo.people;
  const s = await studio(
    browser,
    '03-foreman-quick-start',
    'Tool Tracker · For foremen',
    'Getting started as a foreman',
  );
  const { app } = s;
  const button = (name: string) => app.getByRole('button', { name, exact: true });
  const tab = (name: string) => app.getByRole('navigation', { name: 'Main' }).getByRole('link', { name, exact: true });

  await s.as(null, 'phone', await demo.invitationLink(alex));
  await app.getByLabel('Work email', { exact: true }).waitFor();
  await s.say('Your company emails you an invitation. Open the link on your phone.');
  await s.say(
    'Your email is already confirmed. Fix your name if needed, then enter a password of at least twelve characters twice.',
  );
  await s.point(app.getByLabel('Your name', { exact: true }), 900);
  await s.type(app.getByLabel('New password', { exact: true }), alex.password);
  await s.type(app.getByLabel('Confirm password', { exact: true }), alex.password);
  await s.tap(button('Create account and join'));
  await app.getByRole('heading', { name: 'Invitation accepted' }).waitFor();
  await s.tap(button('Open workspace'));
  await app.getByRole('heading', { name: 'My tools', exact: true }).waitFor();

  // Behind the scenes the office puts Alex on a job and Maria sends him a drill.
  await demo.joined(alex);
  await demo.assign('Library wiring', alex);
  await demo.offer(maria, demo.assets['Hammer drill'][0], alex, 'For the panel room');

  await s.say(
    'You are in. My tools lists everything you are holding. The bar along the bottom takes you everywhere else.',
  );
  await s.say(
    'To keep Tool Tracker handy, use your browser’s Share or menu button and choose Add to Home Screen. Open it from that icon next time.',
  );
  await s.tap(tab('Checkout'));
  await s.say('Checkout starts with available tools. Turn off Available only to include equipment that’s already out.');
  await s.tap(button('Available only'));
  await s.tap(button('Done'));
  await s.type(app.getByLabel('Search tools', { exact: true }), 'drill');
  await s.say(
    'Search by tool name. If the one you need is checked out, look up the person who has it and arrange a transfer.',
  );
  await s.say('My jobs shows the jobs you are on.');
  await s.tap(tab('My jobs'));
  await app.getByRole('heading', { name: 'My jobs', exact: true }).waitFor();
  await s.rest(1200);
  await s.say('Foremen shows who else is in the field and what they are carrying, so you know who to ask.');
  await s.tap(tab('Foremen'));
  await s.rest(1500);

  await s.say(
    'When someone sends you a tool, it appears in My tools under Needs your response. Maria has sent a hammer drill.',
  );
  await s.as(alex, 'phone', '/app/mine', 'Receiving a tool');
  await s.tap(
    app
      .getByRole('article', { name: 'Hammer drill pending handoff' })
      .getByRole('button', { name: 'Review and accept' }),
  );
  const review = app.getByRole('dialog', { name: 'Hammer drill transfer review', exact: true });
  await s.say(
    'Look the tool over first. If something is wrong, write it in the note, or decline. If it is fine, confirm and accept.',
  );
  await s.say('Choose when you expect to bring it back.');
  await s.point(review.getByText('You can choose a later date without approval.'), 1800);
  await s.fill(review.getByLabel('Return by'), day(12));
  await s.tap(review.getByRole('checkbox', { name: 'I have inspected this tool' }));
  await s.tap(review.getByRole('button', { name: 'Accept — take custody', exact: true }));
  await review.waitFor({ state: 'hidden' });
  await s.say('The drill is now yours. You are responsible for it until someone else accepts it.');

  await s.say('If a tool breaks or goes missing, open it and report it right away.');
  await s.tap(button('Open details for Hammer drill'));
  await s.point(button('Report damaged'), 1000);
  await s.point(button('Report lost'), 1000);
  await s.tap(button('Close tool details'));

  await s.say('Last, the Menu. Switch between dark and light, change your password, or sign out.');
  await s.tap(app.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Menu', exact: true }));
  await s.point(app.getByRole('switch', { name: /Appearance/ }), 1000);
  await s.point(button('Change password'), 1000);
  await s.say(
    'If you ever forget your password, tap Forgot password on the sign-in page and a reset link is emailed to you.',
  );
  await s.tap(button('Done'));
  await s.finish();
});
