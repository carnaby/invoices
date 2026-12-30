import { expect, test, type Page } from '@playwright/test';
import { addVirtualAuthenticator, registerAndLogin } from './helpers';

const PASSWORD = 'password123';
const CANCELLED = 'Overenie sa zrušilo alebo vypršal čas. Skúste to znova.';

async function verifyWithPassword(page: Page, password = PASSWORD) {
  await page.getByTestId('passkey-proof-password').fill(password);
  await page.getByTestId('passkey-proof-password').press('Enter');
}

/** Adds a passkey in the open Settings, with the password as the verification. */
async function addPasskey(page: Page, name: string) {
  await page.getByTestId('passkey-add').click();
  await verifyWithPassword(page);
  await page.getByTestId('passkey-name').fill(name);
  await page.getByTestId('passkey-create').click();
  await expect(page.getByTestId('passkey-row').filter({ hasText: name })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

async function openSettings(page: Page) {
  await page.getByTestId('nav-settings').click();
  await expect(page.getByTestId('passkeys-card')).toBeVisible();
}

async function logout(page: Page) {
  await page.getByTestId('logout').click();
  await expect(page).toHaveURL(/\/login/);
}

test('add with the password, sign out, sign in with the passkey', async ({ page }) => {
  await addVirtualAuthenticator(page);
  const username = await registerAndLogin(page);
  await openSettings(page);
  await expect(page.getByTestId('passkeys-card')).toContainText('Zatiaľ nemáte žiadny passkey.');

  await page.getByTestId('passkey-add').click();
  // Nothing to verify with but the password yet.
  await expect(page.getByTestId('passkey-proof-passkey')).toHaveCount(0);
  await verifyWithPassword(page, 'wrong-password');
  await expect(page.getByTestId('passkey-error')).toContainText('Nesprávne aktuálne heslo');
  await expect(page.getByTestId('passkey-name')).toHaveCount(0);

  await verifyWithPassword(page);
  await expect(page.getByTestId('passkey-name')).not.toHaveValue('');
  await page.getByTestId('passkey-name').fill('Test kľúč');
  await page.getByTestId('passkey-create').click();
  const row = page.getByTestId('passkey-row');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Test kľúč');
  await expect(row).toContainText(/Vytvorený \d+\. \d+\. \d{4} · Zatiaľ nepoužitý/);

  await logout(page);
  await page.getByTestId('passkey-login').click();
  await expect(page).toHaveURL(/\/dashboard/);
  await expect(page.getByTestId('nav-user')).toContainText(username);

  await openSettings(page);
  await expect(row).toContainText(/Naposledy použitý \d+\. \d+\. \d{4}/);
});

test('rename, then delete with a passkey', async ({ page }) => {
  await addVirtualAuthenticator(page);
  await registerAndLogin(page);
  await openSettings(page);
  await addPasskey(page, 'Starý názov');

  await page.getByRole('button', { name: 'Premenovať passkey Starý názov' }).click();
  await expect(page.getByTestId('passkey-rename-name')).toHaveValue('Starý názov');
  await page.getByTestId('passkey-rename-name').fill('Nový názov');
  await page.getByTestId('confirm').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('passkey-row')).toContainText('Nový názov');
  await page.reload();
  await expect(page.getByTestId('passkey-row')).toContainText('Nový názov');

  await page.getByRole('button', { name: 'Zmazať passkey Nový názov' }).click();
  await expect(page.getByRole('dialog')).toContainText('Passkey „Nový názov“ sa už nebude dať použiť na prihlásenie.');
  await page.getByTestId('passkey-proof-passkey').click();
  await expect(page.getByTestId('passkeys-card')).toContainText('Zatiaľ nemáte žiadny passkey.');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('deleted passkey: signing in with it fails with a message and the password still works', async ({ page }) => {
  await addVirtualAuthenticator(page);
  const username = await registerAndLogin(page);
  await openSettings(page);
  await addPasskey(page, 'Stratený telefón');
  await page.getByTestId('passkey-delete').click();
  await verifyWithPassword(page);
  await expect(page.getByTestId('passkey-row')).toHaveCount(0);

  // The device still offers it.
  await logout(page);
  await page.getByTestId('passkey-login').click();
  await expect(page.getByTestId('form-error')).toContainText('Passkey sa nepodarilo overiť');

  await page.getByTestId('username').fill(username);
  await page.getByTestId('password').fill(PASSWORD);
  await page.getByTestId('submit').click();
  await expect(page).toHaveURL(/\/dashboard/);
});

test('cancelled prompt: a calm message, and the button works again', async ({ page }) => {
  const { cdp, authenticatorId } = await addVirtualAuthenticator(page);
  await registerAndLogin(page);
  await openSettings(page);
  await addPasskey(page, 'Test kľúč');
  await logout(page);

  // A failed password first: the error of one way of signing in must not outlive the start of the other.
  await page.getByTestId('username').fill('owner');
  await page.getByTestId('password').fill('wrong-password');
  await page.getByTestId('submit').click();
  await expect(page.getByTestId('form-error')).toContainText('Nesprávne meno alebo heslo');

  await cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: false });
  await page.getByTestId('passkey-login').click();
  await expect(page.getByTestId('form-error')).toHaveText(CANCELLED);
  await expect(page.getByTestId('passkey-login')).toBeEnabled();

  await cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: true });
  await page.getByTestId('passkey-login').click();
  await expect(page).toHaveURL(/\/dashboard/);
});

test('adding: a cancelled prompt can be retried, a failed creation needs a new verification', async ({ page }) => {
  const { cdp, authenticatorId } = await addVirtualAuthenticator(page);
  await registerAndLogin(page);
  await openSettings(page);

  await page.getByTestId('passkey-add').click();
  await verifyWithPassword(page);
  await page.getByTestId('passkey-name').fill('Test kľúč');
  await cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: false });
  await page.getByTestId('passkey-create').click();
  await expect(page.getByTestId('passkey-error')).toHaveText(CANCELLED);
  await expect(page.getByTestId('passkey-name')).toHaveValue('Test kľúč');
  await cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: true });
  await page.getByTestId('passkey-create').click();
  await expect(page.getByTestId('passkey-row')).toHaveCount(1);

  // The same device again, verified with the passkey it already has.
  await page.getByTestId('passkey-add').click();
  await page.getByTestId('passkey-proof-passkey').click();
  await page.getByTestId('passkey-create').click();
  await expect(page.getByTestId('passkey-error')).toHaveText('Toto zariadenie už passkey pre tento účet má.');
  await expect(page.getByTestId('passkey-proof-password')).toHaveValue('');
  await page.getByTestId('cancel').click();
  await expect(page.getByTestId('passkey-row')).toHaveCount(1);
});

test('adding: a verification that expired meanwhile must be repeated and creates nothing on the device', async ({ page }) => {
  const { cdp, authenticatorId } = await addVirtualAuthenticator(page);
  await registerAndLogin(page);
  await openSettings(page);
  await page.getByTestId('passkey-add').click();
  await verifyWithPassword(page);
  await expect(page.getByTestId('passkey-name')).toBeVisible();
  await page.evaluate(() => {
    const now = Date.now;
    Date.now = () => now() + 4 * 60_000;
  });
  await page.getByTestId('passkey-create').click();
  await expect(page.getByTestId('passkey-error')).toContainText('Overenie medzitým vypršalo');
  await expect(page.getByTestId('passkey-proof-password')).toBeVisible();
  expect((await cdp.send('WebAuthn.getCredentials', { authenticatorId })).credentials).toHaveLength(0);
});

test('without WebAuthn support the button is hidden', async ({ page }) => {
  await page.addInitScript(() => {
    delete (window as { PublicKeyCredential?: unknown }).PublicKeyCredential;
  });
  await registerAndLogin(page);
  await openSettings(page);
  await expect(page.getByTestId('passkeys-card')).toContainText('Tento prehliadač passkey nepodporuje.');
  await expect(page.getByTestId('passkey-add')).toHaveCount(0);

  await logout(page);
  // The link comes from a query, so the page is hydrated once it shows.
  await expect(page.getByTestId('register-link')).toBeVisible();
  await expect(page.getByTestId('passkey-login')).toHaveCount(0);
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  /** Neither the page nor any box inside an open dialog may scroll sideways. */
  async function expectNoHorizontalScroll(page: Page) {
    const tooWide = await page.evaluate(() =>
      [document.documentElement, ...document.querySelectorAll('[role=dialog], [role=dialog] *')]
        .filter((el) => el.tagName !== 'INPUT' && el.clientWidth > 0 && el.scrollWidth > el.clientWidth)
        .map((el) => `${el.tagName}.${el.className}: ${el.scrollWidth} > ${el.clientWidth}`),
    );
    expect(tooWide).toEqual([]);
  }

  test('the card and its dialogs have no horizontal scroll', async ({ page }) => {
    await addVirtualAuthenticator(page);
    await registerAndLogin(page);
    await openSettings(page);
    // The longest name, without a space to wrap at.
    await addPasskey(page, 'W'.repeat(60));
    await expectNoHorizontalScroll(page);

    await page.getByTestId('passkey-add').click();
    await expect(page.getByTestId('passkey-proof-passkey')).toBeVisible();
    await expectNoHorizontalScroll(page);
    await verifyWithPassword(page);
    await expect(page.getByTestId('passkey-create')).toBeVisible();
    await expectNoHorizontalScroll(page);
    await page.getByTestId('cancel').click();

    await page.getByTestId('passkey-rename').click();
    await expect(page.getByTestId('passkey-rename-name')).toBeVisible();
    await expectNoHorizontalScroll(page);
    await page.getByTestId('cancel').click();

    await page.getByTestId('passkey-delete').click();
    await expect(page.getByTestId('passkey-proof-password')).toBeVisible();
    await expectNoHorizontalScroll(page);
  });
});
