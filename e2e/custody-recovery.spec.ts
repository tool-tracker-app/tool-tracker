import { expect } from '@playwright/test';
import { chooseDestination, command, invitedMember, workspace, chooseOption, test, returnDate } from './support';

for (const role of ['admin', 'manager', 'warehouse'])
  test(`${role} cancels a stranded proposal while retaining the ended holder's identity`, async ({ page, browser }) => {
    const fixture = await workspace(page);
    const holderContext = await browser.newContext({ baseURL: 'http://127.0.0.1:4173' });
    const receiverContext = await browser.newContext({ baseURL: 'http://127.0.0.1:4173' });
    const managerContext = await browser.newContext({ baseURL: 'http://127.0.0.1:4173' });
    const holder = await holderContext.newPage();
    const receiver = await receiverContext.newPage();
    const manager = role === 'admin' ? page : await managerContext.newPage();
    try {
      const holderMember = await invitedMember(page, holder, fixture.base, 'foreman', 'Departed operator');
      const recipient = await invitedMember(page, receiver, fixture.base, 'foreman', 'Unavailable recipient');
      if (manager !== page) {
        const actor = await invitedMember(
          page,
          manager,
          fixture.base,
          role === 'warehouse' ? 'foreman' : role,
          'Recovery reviewer',
        );
        if (role === 'warehouse')
          await command(page.request, `${fixture.base}/warehouses/${fixture.warehouse.id}/authority`, {
            expected_revision: 1,
            membership_id: actor.id,
            enabled: true,
          });
      }
      const issued = await command(page.request, `${fixture.base}/tools/${fixture.asset.id}/handoffs`, {
        request_key: crypto.randomUUID(),
        expected_revision: fixture.asset.revision,
        destination_membership_id: holderMember.id,
      });
      await command(holder.request, `${fixture.base}/handoffs/${issued.id}/accept`, {
        expected_return_on: returnDate(),
        expected_revision: issued.revision,
      });
      await holder.goto(`/app/mine/${fixture.asset.id}?action=transfer`);
      await chooseDestination(holder, 'Person', 'Unavailable recipient');
      await holder.getByRole('button', { name: 'Send to Unavailable recipient', exact: true }).click();
      await expect(holder.getByText('In transfer to Unavailable recipient.', { exact: false })).toBeVisible();
      const before = (await (await page.request.get(`${fixture.base}/tools/${fixture.asset.id}/custody`)).json()).items;
      await command(page.request, `${fixture.base}/people/${holderMember.id}/update`, {
        expected_revision: 1,
        access_state: 'disabled',
        role: 'foreman',
        end_membership: true,
        reason: 'Employment ended with accountability outstanding',
      });
      await command(page.request, `${fixture.base}/people/${recipient.id}/update`, {
        expected_revision: 1,
        access_state: 'suspended',
        role: 'foreman',
        reason: 'Recipient unavailable',
      });
      // Person-to-person proposals are reached from the tool's pending-handoff notice.
      await manager.goto(`/app/tools/${fixture.asset.id}`);
      await manager
        .getByRole('region', { name: 'Pending handoff', exact: true })
        .getByRole('link', { name: 'Review in queue', exact: true })
        .click();
      const review = manager.getByRole('dialog', { name: 'Review Hammer drill', exact: true });
      await expect(review.getByText('Required to stop it', { exact: true })).toBeVisible();
      // Stopping a transfer without a reason is refused before anything is sent.
      await review.getByRole('button', { name: 'Stop transfer', exact: true }).click();
      await expect(review.getByRole('alert')).toHaveText("Add a note saying why you're stopping this transfer.");
      await review
        .getByLabel('Note', { exact: true })
        .fill('Cancelled stale proposal; physical custody has not changed');
      await review.getByRole('button', { name: 'Stop transfer', exact: true }).click();
      await expect(review).toHaveCount(0);
      expect(
        (await (await page.request.get(`${fixture.base}/tools/${fixture.asset.id}/custody`)).json()).items,
      ).toEqual(before);
      await manager.goto(`/app/tools/${fixture.asset.id}`);
      const custody = manager.getByRole('region', { name: 'Current custody', exact: true });
      await expect(custody.getByText('Departed operator', { exact: true })).toBeVisible();
      await expect(custody.getByText(/Former employee/)).toBeVisible();
      await expect(manager.getByRole('button', { name: 'Transfer tool', exact: true })).toHaveCount(0);
      if (role === 'warehouse') {
        await expect(manager.getByRole('button', { name: 'Open reconciliation case', exact: true })).toHaveCount(0);
        return;
      }
      await manager.getByRole('button', { name: 'Open reconciliation case', exact: true }).click();
      const opening = manager.getByRole('dialog', { name: 'Open a reconciliation case for Hammer drill', exact: true });
      await expect(opening.getByRole('link', { name: 'View open cases', exact: true })).toHaveAttribute(
        'href',
        '/app/reconciliations',
      );
      // Nothing is pre-chosen, so the case can't be opened until the problem is picked.
      await expect(opening.getByRole('button', { name: 'Open case', exact: true })).toBeDisabled();
      await chooseOption(opening, 'What’s wrong?', 'custody_dispute');
      await opening
        .getByLabel('Details', { exact: true })
        .fill('Warehouse inventory confirms the ended employee returned this tool');
      await opening.getByRole('button', { name: 'Open case', exact: true }).click();
      await expect(opening).toHaveCount(0);
      await manager.goto('/app/reconciliations');
      await manager
        .getByRole('article', { name: 'Custody dispute case', exact: true })
        .getByRole('button', { name: 'Resolve', exact: true })
        .click();
      const resolve = manager.getByRole('dialog', { name: 'Resolve Hammer drill', exact: true });
      await expect(resolve.getByRole('heading', { name: 'Custody dispute: Hammer drill' })).toBeVisible();
      await expect(resolve.getByText('Records say Departed operator has it, but that’s in doubt.')).toBeVisible();
      await resolve.getByRole('radio', { name: 'Records are right', exact: true }).click();
      await expect(resolve.getByRole('combobox', { name: 'Who has it now?', exact: true })).toHaveCount(0);
      await resolve.getByRole('radio', { name: 'Someone else has it', exact: true }).click();
      const move = resolve.getByRole('button', { name: 'Move custody', exact: true });
      await expect(move).toBeDisabled();
      await chooseOption(resolve, 'Who has it now?', `warehouse:${fixture.warehouse.id}`);
      await resolve.getByLabel('Note', { exact: true }).fill('Physical return verified with warehouse photo');
      await resolve.locator('input[type="file"][name="photo"]').setInputFiles('e2e/fixtures/hammer-drill.jpg');
      await move.click();
      await expect(resolve).toHaveCount(0);
      await expect(manager.getByText('No open reconciliation cases match this view.')).toBeVisible();
      const history = (await (await page.request.get(`${fixture.base}/tools/${fixture.asset.id}/custody`)).json())
        .items;
      expect(history).toHaveLength(3);
      expect(history[0]).toMatchObject({ holder_warehouse_id: fixture.warehouse.id, ends_at: null });
      expect(history[1]).toMatchObject({ holder_membership_id: holderMember.id, holder_name: 'Departed operator' });
      expect(history[1].ends_at).not.toBeNull();
    } finally {
      await holderContext.close();
      await receiverContext.close();
      await managerContext.close();
    }
  });

test('a source warehouse grant does not authorize another warehouse receipt', async ({ page, browser }) => {
  const fixture = await workspace(page);
  const holderContext = await browser.newContext({ baseURL: 'http://127.0.0.1:4173' });
  const managerContext = await browser.newContext({ baseURL: 'http://127.0.0.1:4173' });
  const holder = await holderContext.newPage();
  const manager = await managerContext.newPage();
  try {
    const operator = await invitedMember(page, holder, fixture.base, 'foreman', 'Returning operator');
    const reviewer = await invitedMember(page, manager, fixture.base, 'foreman', 'Warehouse reviewer');
    await command(page.request, `${fixture.base}/warehouses/${fixture.warehouse.id}/authority`, {
      expected_revision: 1,
      membership_id: reviewer.id,
      enabled: true,
    });
    const east = await command(page.request, `${fixture.base}/warehouses`, { name: 'East warehouse' });
    const issued = await command(page.request, `${fixture.base}/tools/${fixture.asset.id}/handoffs`, {
      request_key: crypto.randomUUID(),
      expected_revision: fixture.asset.revision,
      destination_membership_id: operator.id,
    });
    await command(holder.request, `${fixture.base}/handoffs/${issued.id}/accept`, {
      expected_return_on: returnDate(),
      expected_revision: issued.revision,
    });
    await holder.setViewportSize({ width: 390, height: 844 });
    await holder.goto(`/app/mine/${fixture.asset.id}?action=transfer`);
    await chooseDestination(holder, 'Warehouse', 'East warehouse');
    await holder.screenshot({ path: 'artifacts/parity-return-destination-mobile.png', fullPage: true });
    await holder.getByRole('button', { name: 'Send to East warehouse', exact: true }).click();
    await expect(holder.getByText('In transfer to East warehouse.', { exact: false })).toBeVisible();
    const handoff = (await (await page.request.get(`${fixture.base}/handoffs`)).json()).items[0];
    // A return to another warehouse waits on that warehouse, not this manager; its deep link offers no receipt.
    await manager.goto('/app/operations');
    await expect(
      manager
        .getByRole('region', { name: 'Waiting on others', exact: true })
        .getByText('Waiting for East warehouse to accept'),
    ).toBeVisible();
    await expect(
      manager
        .getByRole('region', { name: 'Needs you', exact: true })
        .getByRole('button', { name: 'Review return for Hammer drill', exact: true }),
    ).toHaveCount(0);
    await manager.goto(`/app/operations?review=handoff:${handoff.id}`);
    const review = manager.getByRole('dialog', { name: 'Review Hammer drill', exact: true });
    await expect(review).toBeVisible();
    await expect(review.getByRole('button', { name: /^Accept/ })).toHaveCount(0);
    const csrf = await (await manager.request.get('/api/auth/csrf')).json();
    const denied = await manager.request.post(`${fixture.base}/handoffs/${handoff.id}/accept`, {
      data: { expected_revision: handoff.revision },
      headers: { 'X-CSRFToken': csrf.csrf_token },
    });
    expect(denied.status()).toBe(403);
    await page.goto('/app/warehouses');
    await page.getByRole('button', { name: 'Open East warehouse', exact: true }).click();
    const authority = page
      .getByRole('dialog', { name: 'Edit warehouse', exact: true })
      .getByRole('group', { name: 'Managers', exact: true });
    await chooseOption(authority, 'Manager', reviewer.id);
    await authority.getByRole('button', { name: 'Add manager', exact: true }).click();
    await expect(authority.getByRole('button', { name: 'Remove Warehouse reviewer', exact: true })).toBeVisible();
    await manager.reload();
    await expect(review).toBeVisible();
    await review.getByRole('button', { name: 'Accept return', exact: true }).click();
    await expect(review).toHaveCount(0);
    await expect(manager.getByRole('button', { name: 'Review return for Hammer drill', exact: true })).toHaveCount(0);
    expect(await (await page.request.get(`${fixture.base}/tools/${fixture.asset.id}`)).json()).toMatchObject({
      warehouse_id: east.id,
      responsible_warehouse_id: east.id,
      origin_warehouse_id: fixture.warehouse.id,
      holder_membership_id: null,
    });
  } finally {
    await holderContext.close();
    await managerContext.close();
  }
});
