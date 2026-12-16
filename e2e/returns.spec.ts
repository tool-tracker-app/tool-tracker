import { expect } from '@playwright/test';
import { command, fillReturnDate, invitedMember, returnDate, workspace, test } from './support';

test('the holder extends a return date immediately and the office sees a notification', async ({ page, browser }) => {
  const fixture = await workspace(page);
  const workerContext = await browser.newContext({
    baseURL: 'http://127.0.0.1:4173',
    viewport: { width: 390, height: 844 },
  });
  try {
    const worker = await workerContext.newPage();
    await invitedMember(page, worker, fixture.base, 'foreman', 'Field operator');
    await worker.goto(`/app/checkout/${fixture.asset.id}?action=request`);
    const due = await fillReturnDate(worker, 2);
    await worker.getByRole('button', { name: 'Request from Main warehouse', exact: true }).click();
    await expect(worker.getByRole('form', { name: 'Action details', exact: true })).toHaveCount(0);
    const open = (await (await page.request.get(`${fixture.base}/tool-requests?pending=true`)).json()).items;
    expect(open[0].expected_return_on).toBe(due);
    await command(page.request, `${fixture.base}/tool-requests/${open[0].id}/approve`, {
      expected_revision: open[0].revision,
    });
    expect((await (await page.request.get(`${fixture.base}/tools/${fixture.asset.id}`)).json()).due_on).toBe(due);

    await worker.goto(`/app/mine/${fixture.asset.id}`);
    const status = worker.getByRole('status').filter({ hasText: 'Due back' });
    await expect(status).toBeVisible();
    await worker.getByRole('button', { name: 'Extend return date' }).click();
    const until = returnDate(9);
    const form = worker.getByRole('form', { name: 'Action details', exact: true });
    await expect(form.getByLabel('New return date')).toHaveAttribute('min', returnDate(3));
    await form.getByLabel('New return date').fill(until);
    await form.getByLabel('Note for the office').fill('The job ran long');
    await form.getByRole('button', { name: 'Save return date' }).click();
    await expect(form).toHaveCount(0);
    await expect(status.getByRole('button', { name: 'Extend return date' })).toBeVisible();
    expect((await (await page.request.get(`${fixture.base}/tools/${fixture.asset.id}`)).json()).due_on).toBe(until);

    await page.goto('/app/operations');
    const notices = page.getByRole('region', { name: 'Return dates extended', exact: true });
    await expect(notices).toContainText('Field operator extended the Hammer drill');
    await expect(notices).toContainText('The job ran long');
    await expect(notices.getByRole('button')).toHaveCount(0);
    await expect(page.getByText('Asking for more time')).toHaveCount(0);
    await notices.getByRole('link').click();
    await expect(page.getByLabel('Current custody')).toContainText('Field operator');
    await expect(page.getByText('Due back', { exact: true })).toBeVisible();
  } finally {
    await workerContext.close();
  }
});
