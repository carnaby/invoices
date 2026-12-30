import { expect, type CDPSession, type Page } from '@playwright/test';

export function uniqueUser() {
  return `user_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
}
export async function registerAndLogin(page: Page): Promise<string> {
  const username = uniqueUser();
  await page.goto('/register');
  await page.getByTestId('username').fill(username);
  await page.getByTestId('password').fill('password123');
  await page.getByTestId('submit').click();
  await expect(page).toHaveURL(/\/dashboard/);
  return username;
}

/** A software authenticator in the browser that confirms every passkey prompt by itself (Chromium only). */
export async function addVirtualAuthenticator(page: Page): Promise<{ cdp: CDPSession; authenticatorId: string }> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  return { cdp, authenticatorId };
}
