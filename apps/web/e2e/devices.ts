import { type Page, expect } from '@playwright/test';

/** Gives the browser a passkey device that approves everything. */
export async function addPasskeyDevice(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
}

/** Opens a throwaway test key on the page, and gives back its address. */
export async function testKey(page: Page): Promise<string> {
  await page.getByRole('button', { name: 'Use a throwaway test key' }).click();
  return (await page.getByText('Test key in this browser').locator('..').locator('.mono').getAttribute('title'))!;
}

/** Lets the next call of `fn` through to the ledger and drops the answer. */
export async function loseAnswer(page: Page, fn: string) {
  let lost = false;
  await page.route('**/api/relay', async (r) => {
    const func = Buffer.from(r.request().postDataJSON().func, 'base64').toString('latin1');
    if (lost || !func.includes(fn)) return r.continue();
    lost = true;
    expect(await (await r.fetch()).json()).toMatchObject({ success: true });
    await r.abort();
  });
}
