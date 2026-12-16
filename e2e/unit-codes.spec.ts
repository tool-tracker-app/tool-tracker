import { expect, type Locator, type Page } from '@playwright/test';
import { chooseOption, command, invitedMember, workspace, test, fillReturnDate } from './support';

type Fixture = Awaited<ReturnType<typeof workspace>>;
const shots = process.env.NELSON_BROWSER_RESULTS ?? 'artifacts/browser-results';

// The owner sends a unit to the foreman, leaving a transfer for the foreman to accept.
async function sendTo(owner: Page, fixture: Fixture, assetId: string, memberId: string) {
  const asset = await (await owner.request.get(`${fixture.base}/tools/${assetId}`)).json();
  await command(owner.request, `${fixture.base}/tools/${assetId}/handoffs`, {
    request_key: crypto.randomUUID(),
    expected_revision: asset.revision,
    destination_membership_id: memberId,
  });
}
/** The whole control can be seen and reached as it stands, with nothing covering its top, middle or bottom. */
async function onScreen(control: Locator) {
  await expect
    .poll(() =>
      control.evaluate((element) => {
        const box = element.getBoundingClientRect();
        return [box.top + 3, box.top + box.height / 2, box.bottom - 3].every((y) =>
          element.contains(document.elementFromPoint(box.x + box.width / 2, y)),
        );
      }),
    )
    .toBe(true);
}
async function openReview(worker: Page) {
  await worker.goto('/app/mine');
  await worker
    .getByRole('article', { name: 'Hammer drill pending handoff', exact: true })
    .getByRole('button', { name: 'Review and accept', exact: true })
    .click();
  return worker.getByRole('dialog', { name: 'Hammer drill transfer review', exact: true });
}

test('a code that is not required stays a line on the record', async ({ page }) => {
  const fixture = await workspace(page);
  const model = (await (await page.request.get(`${fixture.base}/tool-models`)).json()).items[0];
  const tool = await (await page.request.get(`${fixture.base}/tools/${fixture.asset.id}`)).json();
  const record = page.getByRole('dialog', { name: 'Hammer drill details', exact: true });
  const addForm = page.getByRole('dialog', { name: 'Add a tool', exact: true });
  await page.goto(`/app/tools/${tool.id}`);
  await expect(record.getByText(tool.unit_code, { exact: true })).toBeVisible();
  await expect(record.locator('.unit-code-card')).toHaveCount(0);
  await page.screenshot({ path: `${shots}/unit-codes-not-required.png` });
  await page.goto('/app/labels');
  await expect(page.getByText('No tools here need a label', { exact: false })).toBeVisible();
  await page.goto('/app/tools/new');
  await chooseOption(addForm, 'Tool model', model.id);
  await expect(addForm.getByLabel('Code', { exact: true })).toHaveCount(0);

  // Requiring it keeps the code the tool has and brings the label and the add-form field.
  await command(page.request, `${fixture.base}/tool-models/${model.id}/update`, {
    expected_revision: model.revision,
    category_id: model.category_id,
    name: model.name,
    manufacturer: model.manufacturer,
    model_number: model.model_number,
    requires_unit_code: true,
  });
  await page.goto('/app/tools/new');
  await chooseOption(addForm, 'Tool model', model.id);
  await expect(addForm.getByLabel('Code', { exact: true })).toBeVisible();
  await page.screenshot({ path: `${shots}/unit-codes-add.png` });
  await page.goto(`/app/tools/${tool.id}`);
  await expect(record.locator('.unit-code-card')).toContainText(tool.unit_code);
});

test('a tool that requires its code is accepted with it or a photo, and labels print from the app', async ({
  page,
  browser,
}) => {
  const fixture = await workspace(page);
  const model = (await (await page.request.get(`${fixture.base}/tool-models`)).json()).items[0];

  await page.goto(`/app/catalog?model=${model.id}`);
  const edit = page.getByRole('dialog', { name: 'Edit model', exact: true });
  await edit.getByRole('switch', { name: 'Require the code to accept' }).click();
  await edit.getByRole('button', { name: 'Save model', exact: true }).click();
  await expect(edit).toHaveCount(0);
  const tool = async (id: string) =>
    (await (await page.request.get(`${fixture.base}/tools/${id}`)).json()) as {
      unit_code: string;
      holder_name: string | null;
    };
  const first = (await tool(fixture.asset.id)).unit_code;
  const second = (await tool(fixture.second.id)).unit_code;
  expect(first).toMatch(/^[A-Z0-9]{4}$/);
  expect(second).not.toBe(first);

  await page.goto(`/app/labels?model=${model.id}`);
  await expect(page.getByRole('img', { name: `QR code for ${first}`, exact: true })).toBeVisible();
  await expect(page.getByRole('img', { name: `QR code for ${second}`, exact: true })).toBeVisible();
  await page.screenshot({ path: `${shots}/unit-codes-labels.png` });

  // A scanned label opens the tool that carries it.
  await page.goto(`/app/code/${first}`);
  await expect(page).toHaveURL(new RegExp(`/app/tools/${fixture.asset.id}$`));
  await expect(page.getByText(first, { exact: true }).first()).toBeVisible();
  await page.locator('.unit-code-card').scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${shots}/unit-codes-tool.png` });

  const workerContext = await browser.newContext({
    baseURL: 'http://127.0.0.1:4173',
    viewport: { width: 390, height: 844 },
  });
  try {
    const worker = await workerContext.newPage();
    const member = await invitedMember(page, worker, fixture.base, 'foreman', 'Field operator');

    // The code: a wrong one is refused, the right one takes custody.
    await sendTo(page, fixture, fixture.asset.id, member.id);
    let sheet = await openReview(worker);
    const accept = worker.getByRole('button', { name: 'Accept — take custody', exact: true });
    await expect(sheet.getByText(first, { exact: true })).toHaveCount(0);
    await expect(accept).toBeDisabled();
    // Every way to give the code is on screen when the sheet opens, on a small phone as well.
    for (const size of [
      { width: 375, height: 667 },
      { width: 390, height: 844 },
    ]) {
      await worker.setViewportSize(size);
      await onScreen(sheet.getByLabel('Code on the tool', { exact: true }));
      await onScreen(sheet.getByRole('button', { name: 'Scan label', exact: true }));
      await onScreen(sheet.getByText('Photo of the code', { exact: true }));
      await onScreen(worker.getByRole('button', { name: 'Decline', exact: true }));
      await worker.screenshot({ path: `${shots}/unit-codes-accept-${size.height}.png` });
    }
    await sheet.getByLabel('Code on the tool', { exact: true }).fill(second);
    await expect(accept).toBeDisabled();
    const due = await fillReturnDate(sheet);
    await accept.click();
    await expect(sheet.getByRole('alert')).toContainText('That code belongs to a different tool');
    await expect(sheet.getByLabel('Return by')).toHaveValue(due);
    await worker.setViewportSize({ width: 375, height: 667 });
    await onScreen(sheet.getByRole('alert'));
    await onScreen(sheet.getByLabel('Code on the tool', { exact: true }));
    await worker.screenshot({ path: `${shots}/unit-codes-refused.png` });
    await worker.setViewportSize({ width: 390, height: 844 });
    await sheet.getByLabel('Code on the tool', { exact: true }).fill(first.toLowerCase());
    await accept.click();
    await expect(sheet).toHaveCount(0);
    expect((await tool(fixture.asset.id)).holder_name).toBe('Field operator');

    // The scanner says so when there is no camera to use.
    await sendTo(page, fixture, fixture.second.id, member.id);
    sheet = await openReview(worker);
    await sheet.getByRole('button', { name: 'Scan label', exact: true }).click();
    const scanner = worker.getByRole('dialog', { name: "Scan the tool's label", exact: true });
    await expect(scanner.getByRole('alert')).toContainText('The camera is not available here');
    await scanner.getByRole('button', { name: 'Close scanner', exact: true }).click();

    // A photo in place of the code is accepted and left for a manager to check.
    await sheet.locator('input[type="file"]').setInputFiles('e2e/fixtures/hammer-drill.jpg');
    await expect(sheet.getByText('A manager will check this photo', { exact: false })).toBeVisible();
    await sheet.getByText('A manager will check this photo', { exact: false }).scrollIntoViewIfNeeded();
    await worker.screenshot({ path: `${shots}/unit-codes-accept-photo.png` });
    await expect(accept).toBeDisabled();
    await fillReturnDate(sheet);
    await accept.click();
    await expect(sheet).toHaveCount(0);
    expect((await tool(fixture.second.id)).holder_name).toBe('Field operator');

    await page.goto('/app/operations?history=true');
    await expect(page.getByText('Accepted by photo', { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'View photo', exact: true })).toBeVisible();
    await page.screenshot({ path: `${shots}/unit-codes-history.png` });
  } finally {
    await workerContext.close();
  }
});

test('a worker asks for a coded tool by its code, and the warehouse just approves', async ({ page, browser }) => {
  const fixture = await workspace(page);
  const model = (await (await page.request.get(`${fixture.base}/tool-models`)).json()).items[0];
  await command(page.request, `${fixture.base}/tool-models/${model.id}/update`, {
    expected_revision: model.revision,
    category_id: model.category_id,
    name: model.name,
    manufacturer: model.manufacturer,
    model_number: model.model_number,
    requires_unit_code: true,
  });
  const tool = async (id: string) => await (await page.request.get(`${fixture.base}/tools/${id}`)).json();
  const code = (await tool(fixture.asset.id)).unit_code as string;
  const other = (await tool(fixture.second.id)).unit_code as string;
  const workerContext = await browser.newContext({
    baseURL: 'http://127.0.0.1:4173',
    viewport: { width: 390, height: 844 },
  });
  try {
    const worker = await workerContext.newPage();
    await invitedMember(page, worker, fixture.base, 'foreman', 'Field operator');
    // Managers read every code off the list; the worker never sees it in the app.
    await page.goto('/app/tools');
    await page.getByRole('button', { name: 'Expand Hammer drill, 2 tools', exact: true }).click();
    await expect(page.getByLabel(`Code ${code}`, { exact: true })).toBeVisible();

    await worker.goto(`/app/checkout/${fixture.asset.id}?action=request`);
    const form = worker.getByRole('form', { name: 'Action details', exact: true });
    await expect(form.getByText(code, { exact: true })).toHaveCount(0);
    await fillReturnDate(form);
    await form.getByLabel('Code on the tool', { exact: true }).fill(other);
    await form.getByRole('button', { name: 'Request from Main warehouse', exact: true }).click();
    await expect(form.getByRole('alert')).toContainText('That code belongs to a different tool');
    await worker.screenshot({ path: `${shots}/unit-codes-request.png` });
    await form.getByLabel('Code on the tool', { exact: true }).fill(code.toLowerCase());
    await form.getByRole('button', { name: 'Request from Main warehouse', exact: true }).click();
    await expect(form).toHaveCount(0);

    // The warehouse sees which unit was asked for and approves with one tap; the tool moves at once.
    await page.goto('/app/operations');
    await page.getByRole('button', { name: 'Review request for Hammer drill', exact: true }).click();
    const review = page.getByRole('dialog', { name: 'Review Hammer drill', exact: true });
    await expect(review.getByText(code, { exact: true })).toBeVisible();
    await expect(review.getByLabel('Code on the tool', { exact: true })).toHaveCount(0);
    await review.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(review).toHaveCount(0);
    expect((await tool(fixture.asset.id)).holder_name).toBe('Field operator');
  } finally {
    await workerContext.close();
  }
});
