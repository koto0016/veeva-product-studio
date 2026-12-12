import { expect, test } from '@playwright/test';

// Opt-in integration test against a running Rust server:
//   STUDIO_SERVER_URL=http://127.0.0.1:18080 npx playwright test tests/server.spec.ts
const SERVER = process.env.STUDIO_SERVER_URL;
test.skip(!SERVER, 'STUDIO_SERVER_URL not set');

test('process state is saved in the Rust + SQLite backend and survives reloads', async ({ page }) => {
  await page.route('https://api.github.com/**', (route) => route.fulfill({ status: 404, body: '{}' }));
  await page.addInitScript((url) => localStorage.setItem('vps_studio_server_url', url), SERVER!);
  await page.goto('/');
  await expect(page.locator('.status-dot-badge.status-live')).toBeVisible();

  await page.locator('[data-action="open-new-feature"]').click();
  const title = `Server Check ${Date.now()}`;
  await page.locator('#new-feature-title').fill(title);
  await page.locator('[data-action="create-feature"]').click();
  await expect(page.locator('[data-bind="feature-select"] option:checked')).toHaveText(title);

  await page.locator('#idea-input').fill('Make the primary button green');
  await page.locator('[data-action="shape-idea"]').click();
  await page.locator('[data-action="publish"]').click();
  await page.locator('[data-action="run-tests"]').click();
  await expect(page.locator('.e2e-summary .tag-green')).toBeVisible();

  // Fresh browser context = "another computer": same state from the server
  const other = await page.context().browser()!.newContext();
  const page2 = await other.newPage();
  await page2.route('https://api.github.com/**', (route) => route.fulfill({ status: 404, body: '{}' }));
  await page2.addInitScript((url) => localStorage.setItem('vps_studio_server_url', url), SERVER!);
  await page2.goto('/');
  await page2.locator('[data-bind="feature-select"]').selectOption({ label: title });
  await expect(page2.locator('.stepper')).toContainText('Idea = Spec');
  await expect(page2.locator('.e2e-summary .tag-green')).toBeVisible();
  await expect(page2.frameLocator('#prototype-frame').locator('#primary-action')).toHaveCSS('background-color', 'rgb(22, 163, 74)');
  await other.close();
});

test('URL snapshot captures a public web page for referencing', async ({ request }) => {
  const res = await request.post(`${SERVER}/api/snapshot`, { data: { url: 'https://example.com' }, timeout: 60_000 });
  expect(res.ok()).toBeTruthy();
  const body = (await res.json()) as { dataUrl: string };
  expect(body.dataUrl.startsWith('data:image/png;base64,')).toBeTruthy();
});
