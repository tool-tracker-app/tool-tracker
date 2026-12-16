import { test } from '../e2e/support';
import { studio } from './kit';
import { fresh } from './world';

test('2. Set up your company', async ({ browser }) => {
  const { owner } = await fresh(browser);
  const s = await studio(browser, '02-set-up-your-company', 'Tool Tracker · For admins', 'Set up your company');
  const { app } = s;
  const button = (name: string) => app.getByRole('button', { name, exact: true });
  const nav = (name: string) =>
    app.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name, exact: true });
  const dialog = (name: string) => app.getByRole('dialog', { name, exact: true });

  await s.as(owner, 'desk', '/app/tools');
  await app.getByRole('heading', { name: 'Inventory', exact: true }).waitFor();
  await s.say(
    'This is a brand-new company. Before anyone else can use it, an admin sets up the company, its warehouses, the tool catalog, the tools, the jobs and the people.',
  );

  await s.say('Start with Settings. It is in the account menu at the top right.');
  await s.tap(button('Open account menu'));
  await s.tap(app.getByRole('link', { name: 'Open settings' }));
  await app.getByRole('heading', { name: 'Settings', exact: true }).waitFor();
  await s.say('Check the company name and add your address, then save.');
  await s.type(app.getByLabel('Address', { exact: true }), '112 Example Lane, Sampleton');
  await s.tap(button('Save company'));
  await s.say(
    'Field inventory collection lets foremen submit tools they already have in their trucks, for a manager to review. Turn it on while you are getting started.',
  );
  await s.tap(app.getByRole('switch', { name: 'Collect existing field equipment' }));
  await s.say(
    'Job participation decides whether people can put themselves on a job, or whether managers assign them. Managers assign is the default.',
  );
  await s.point(app.getByRole('combobox', { name: 'Employees joining jobs', exact: true }), 1500);

  await s.say('Next, warehouses. A warehouse is anywhere tools are kept when nobody is holding them.');
  await s.tap(nav('Warehouses'));
  await s.tap(button('Add warehouse'));
  await s.type(dialog('Create warehouse').getByLabel('Name', { exact: true }), 'Main warehouse');
  await s.tap(button('Save warehouse'));
  await button('Open Main warehouse').waitFor();

  await s.say('The starter catalog gives you categories. Open Catalog, then Categories, to see what’s already here.');
  await s.tap(nav('Catalog'));
  await s.tap(app.getByRole('tab', { name: 'Categories', exact: true }));
  await s.say(
    'The catalog describes kinds of equipment. Your inventory will fill up as you register the actual tools.',
  );
  await s.say('Add your jobs, so people and tools can be tied to the work.');
  await s.tap(nav('Jobs'));
  await s.tap(button('Add job'));
  await s.type(dialog('Add job').getByLabel('Job name', { exact: true }), 'Library wiring');
  await s.tap(dialog('Add job').getByRole('button', { name: 'Add job', exact: true }));
  await button('Open Library wiring').waitFor();

  await s.say('Last, your people. There are three roles.');
  await s.tap(nav('People'));
  await s.tap(button('What each role can do'));
  await s.say(
    'Foremen hold, request and hand off tools. Managers also run the tools, catalog, warehouses and jobs. Admins also manage people and company settings.',
  );
  await s.tap(dialog('Roles').getByRole('button', { name: 'Close dialog', exact: true }));
  await s.say('Invite each person by email and choose their role.');
  await s.tap(button('Invite person'));
  const invite = dialog('Invite a person');
  await s.type(invite.getByLabel('Name', { exact: true }), 'Ben Walker');
  await s.type(invite.getByLabel('Email address', { exact: true }), 'ben.walker@example.com');
  await s.point(invite.getByRole('combobox', { name: 'Role', exact: true }), 900);
  await s.tap(invite.getByRole('button', { name: 'Create invitation', exact: true }));
  await invite.getByText('We emailed the invitation.', { exact: false }).waitFor();
  await s.say('They get an email with a link to join. Until they do, they show up under Invited.');
  await s.tap(invite.getByRole('button', { name: 'Done', exact: true }));
  await s.say(
    'Next, register the tools in your warehouse. Ask foremen to report what they already have, then review those reports in the Queue.',
  );
  await s.finish();
});
