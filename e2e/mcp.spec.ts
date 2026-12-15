import { expect, test } from '@playwright/test';
import { expectNoHorizontalOverflow } from './support/layout';

/**
 * The public MCP page (#422): the landing footer opens it without a session, it explains the
 * local stdio server and its limits, and its setup snippets stay readable and copyable on the
 * reference phone. Screenshots are the mobile captures attached to the PR.
 */
test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

test('the landing footer opens the public MCP page without signing in', async ({ page }) => {
  await page.goto('/');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Escanea, paga con CoDi y sal sin hacer fila' }),
  ).toBeVisible();

  const link = page.getByRole('link', { name: 'Asistente MCP' });
  await expect(link).toBeVisible();
  await link.focus();
  await expect(link).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(page).toHaveURL(/\/mcp$/);
  const title = page.getByRole('heading', { level: 1, name: 'Asistente MCP para tu tienda' });
  await expect(title).toBeVisible();
  await expect(title).toBeFocused();
  await expect(page).toHaveTitle('Asistente MCP para tu tienda · Al Tiro');
  await expect(page.locator('meta[name="description"]')).toHaveAttribute(
    'content',
    'Conoce el servidor MCP de Al Tiro: qué hace hoy, qué nunca hace y cómo probarlo en tu equipo.',
  );

  // It is the local stdio server, not a hosted endpoint, and the page offers no sign-in step.
  await expect(page.locator('.mcp__notice-text')).toContainText(
    'no es un servicio alojado ni tiene una dirección HTTP',
  );
  await expect(page.getByText('Las llaves se capturan solo en')).toBeVisible();
  await expectNoHorizontalOverflow(page);

  // Both code blocks are labelled regions a keyboard can scroll; the config overflows inside
  // its own box instead of widening the page.
  await expect(page.locator('.mcp__pre')).toHaveCount(2);
  await expect(page.locator('.mcp__pre').first()).toHaveAttribute('role', 'region');
  await expect(page.locator('.mcp__pre').first()).toHaveAttribute('tabindex', '0');
  const internalScroll = await page
    .locator('.mcp__pre')
    .nth(1)
    .evaluate((node) => node.scrollWidth > node.clientWidth);
  expect(internalScroll, 'the client config scrolls inside its own box').toBe(true);

  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await page.screenshot({ path: 'docs/screenshots/mcp.png', fullPage: true, scale: 'css' });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.screenshot({ path: 'docs/screenshots/mcp-dark.png', fullPage: true, scale: 'css' });
});

test('the setup snippets copy with visible and announced feedback', async ({ page }) => {
  await page.goto('/mcp');
  await expect(page.getByRole('heading', { level: 1, name: 'Asistente MCP para tu tienda' })).toBeVisible();

  const commands = page.getByRole('button', { name: 'Copiar comandos' });
  await commands.click();
  await expect(page.locator('.mcp__copy-status').first()).toHaveText('Copiado');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    'npm run build\nnode apps/mcp/dist/main.js',
  );

  const config = page.getByRole('button', { name: 'Copiar configuración' });
  await config.click();
  await expect(page.locator('.mcp__copy-status').nth(1)).toHaveText('Copiado');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('"mcpServers": {');
});

test('the MCP page stays inside the phone at 200% text', async ({ page }) => {
  await page.goto('/mcp');
  await expect(page.getByRole('heading', { level: 1, name: 'Asistente MCP para tu tienda' })).toBeVisible();
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '32px';
  });

  await expect(page.getByRole('button', { name: 'Copiar comandos' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});
