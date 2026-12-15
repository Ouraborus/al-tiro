import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import { compileRoute } from '../../app/route-pattern';
import { Router } from '../../app/router';
import { testServices } from '../../app/test-support';
import { esMX } from '../../i18n/es-MX';
import { defineElements } from '../../ui';
import { mcpFeature } from './index';
import { McpView } from './mcp-view';

defineElements();
if (!customElements.get('at-mcp')) customElements.define('at-mcp', McpView);

const copy = esMX.mcp;

const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
const setClipboard = (clipboard: unknown): void => {
  Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true });
};

const mount = (): McpView => {
  const view = document.createElement('at-mcp') as McpView;
  const context: ViewContext = {
    params: {},
    query: new URLSearchParams(),
    strings: esMX,
    services: testServices().services,
    navigate: vi.fn(() => Promise.resolve()),
  };
  view.context = context;
  document.body.replaceChildren(view);
  return view;
};

const flush = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

const snippetParts = (view: McpView, index: number) => {
  const figure = view.querySelectorAll<HTMLElement>('.mcp__snippet')[index];
  if (!figure) throw new Error('snippet missing');
  const button = figure.querySelector<HTMLButtonElement>('.mcp__copy');
  const status = figure.querySelector<HTMLElement>('[role="status"]');
  const code = figure.querySelector<HTMLElement>('.mcp__code');
  const pre = figure.querySelector<HTMLElement>('.mcp__pre');
  const icon = figure.querySelector<HTMLElement>('.mcp__copy-icon');
  if (!button || !status || !code || !pre || !icon) throw new Error('snippet incomplete');
  return { button, status, code, pre, icon };
};

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
  if (clipboardDescriptor) Object.defineProperty(navigator, 'clipboard', clipboardDescriptor);
  else Reflect.deleteProperty(navigator, 'clipboard');
});

describe('public MCP page (#422)', () => {
  it('is registered at /mcp as a public page with its title', async () => {
    expect(compileRoute(mcpFeature.path).match('/mcp')).toEqual({});
    expect(mcpFeature.path).toBe(PATHS.mcp);
    expect(mcpFeature.access).toBe('public');
    expect(mcpFeature.title(esMX)).toBe(copy.title);
    expect(await mcpFeature.load()).toBe('at-mcp');
  });

  it('mounts the public page at /mcp without a session and sets the title', async () => {
    history.replaceState(null, '', '/mcp');
    const outlet = document.createElement('div');
    document.body.replaceChildren(outlet);
    const router = new Router({
      features: [mcpFeature],
      outlet,
      strings: esMX,
      services: testServices().services,
      win: window,
    });
    await router.start();

    expect(location.pathname).toBe('/mcp');
    expect(outlet.querySelector('[data-feature="mcp"] h1')?.textContent).toBe(copy.title);
    expect(document.title).toBe(`${copy.title} · Al Tiro`);
    router.stop();
  });

  it('renders one title, the lede, its tags and every section with a heading', () => {
    const view = mount();

    expect(view.querySelectorAll('h1')).toHaveLength(1);
    expect(view.querySelector('h1')?.textContent).toBe(copy.title);
    expect(view.querySelector('.mcp__lede')?.textContent).toBe(copy.lede);
    expect([...view.querySelectorAll('.mcp__tag')].map((node) => node.textContent)).toEqual([
      copy.tags.phase,
      copy.tags.local,
    ]);

    const headings = [...view.querySelectorAll('h2')].map((heading) => heading.textContent);
    expect(headings).toEqual([
      copy.what.title,
      copy.today.title,
      copy.limits.title,
      copy.tryIt.title,
      copy.next.title,
      copy.links.title,
    ]);
    for (const section of view.querySelectorAll('.mcp__section')) {
      const labelledBy = section.getAttribute('aria-labelledby');
      expect(labelledBy && view.querySelector(`#${labelledBy}`)?.tagName).toBe('H2');
    }
  });

  it('lists every phase-1 resource, the instruction and both tools with their line', () => {
    const view = mount();
    expect([...view.querySelectorAll('.mcp__group-title')].map((node) => node.textContent)).toEqual([
      copy.today.groups.resources.title,
      copy.today.groups.prompt.title,
      copy.today.groups.tools.title,
    ]);
    const expected = [
      ...copy.today.groups.resources.items,
      copy.today.groups.prompt.item,
      ...copy.today.groups.tools.items,
    ];
    expect([...view.querySelectorAll('.mcp__item-name')].map((node) => node.textContent)).toEqual(
      expected.map((item) => item.name),
    );
    expect([...view.querySelectorAll('.mcp__item-text')].map((node) => node.textContent)).toEqual(
      expected.map((item) => item.body),
    );
    expect(view.querySelectorAll('.mcp__item')).toHaveLength(6);
  });

  it('states the local stdio boundary, the hard limits and the planned phases', () => {
    const view = mount();

    expect(view.querySelector('.mcp__notice-text')?.textContent).toBe(copy.tryIt.local);
    expect(view.querySelector('.mcp__notice-text')?.textContent).toContain('no es un servicio alojado');
    expect([...view.querySelectorAll('.mcp__limit-text')].map((node) => node.textContent)).toEqual(
      copy.limits.items,
    );
    expect([...view.querySelectorAll('.mcp__phase-step')].map((node) => node.textContent)).toEqual(
      copy.next.phases.map((phase) => phase.step),
    );
    expect(view.querySelector('.mcp__badge')?.textContent).toBe(copy.today.badge);
    expect(
      [...view.querySelectorAll('.mcp__badge')].some((node) => node.textContent === copy.next.planned),
    ).toBe(true);
    expect([...view.querySelectorAll('.mcp__hint')].map((node) => node.textContent)).toEqual([
      copy.tryIt.pathHint,
      copy.next.note,
    ]);
  });

  it('links to the code, the MCP docs and the repository on GitHub', () => {
    const view = mount();
    const links = [...view.querySelectorAll<HTMLAnchorElement>('.mcp__links a')];

    expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      [copy.links.code, 'https://github.com/Ouraborus/al-tiro/tree/main/apps/mcp'],
      [copy.links.docs, 'https://github.com/Ouraborus/al-tiro/blob/main/docs/integrations/mcp.md'],
      [copy.links.repo, 'https://github.com/Ouraborus/al-tiro'],
    ]);
    for (const link of links) {
      expect(link.target).toBe('_blank');
      expect(link.rel).toBe('noopener noreferrer');
    }

    expect(view.querySelector<HTMLAnchorElement>('.mcp__home')?.getAttribute('href')).toBe(PATHS.landing);
    // The page never links to a hosted MCP endpoint: only this site and the public repository.
    for (const link of view.querySelectorAll<HTMLAnchorElement>('a[href]')) {
      const href = link.getAttribute('href') ?? '';
      expect(href.startsWith('/') || href.startsWith('https://github.com/Ouraborus/al-tiro')).toBe(true);
    }
  });

  it('offers both snippets as keyboard-scrollable labelled code regions', () => {
    const view = mount();
    const snippets = [copy.tryIt.snippets.commands, copy.tryIt.snippets.client];

    expect(view.querySelectorAll('.mcp__snippet')).toHaveLength(2);
    expect([...view.querySelectorAll('.mcp__snippet-label')].map((node) => node.textContent)).toEqual(
      snippets.map((snippet) => snippet.label),
    );
    snippets.forEach((snippet, index) => {
      const { pre, code } = snippetParts(view, index);
      expect(pre.getAttribute('role')).toBe('region');
      expect(pre.tabIndex).toBe(0);
      const labelledBy = pre.getAttribute('aria-labelledby');
      expect(labelledBy && view.querySelector(`#${labelledBy}`)?.textContent).toBe(snippet.label);
      expect(code.textContent).toBe(snippet.text);
    });
  });

  it('copies a snippet, swaps the icon and announces the result', async () => {
    vi.useFakeTimers();
    const writeText = vi.fn().mockResolvedValue(undefined);
    setClipboard({ writeText });
    const view = mount();
    const { button, status, code, icon } = snippetParts(view, 0);

    expect(button.textContent).toContain(copy.tryIt.snippets.commands.copy);
    expect(status.getAttribute('role')).toBe('status');
    button.click();
    await flush();

    expect(writeText).toHaveBeenCalledWith(copy.tryIt.snippets.commands.text);
    expect(icon.style.getPropertyValue('--icon')).toBe('var(--icon-check)');
    expect(button.hasAttribute('data-copied')).toBe(true);
    expect(status.textContent).toBe('');

    vi.advanceTimersByTime(100);
    expect(status.textContent).toBe(copy.tryIt.copied);

    // The check is temporary; the button stays enabled for a second copy.
    vi.advanceTimersByTime(2_000);
    expect(icon.style.getPropertyValue('--icon')).toBe('var(--icon-copy)');
    expect(button.hasAttribute('data-copied')).toBe(false);
    expect(status.textContent).toBe('');
    expect(code.textContent).toBe(copy.tryIt.snippets.commands.text);
  });

  it('selects the snippet and announces what to do when the write fails', async () => {
    vi.useFakeTimers();
    setClipboard({ writeText: vi.fn().mockRejectedValue(new Error('denied')) });
    const view = mount();
    const { button, status, code, icon } = snippetParts(view, 1);

    button.click();
    await flush();
    vi.advanceTimersByTime(100);

    expect(icon.style.getPropertyValue('--icon')).toBe('var(--icon-copy)');
    expect(button.hasAttribute('data-copied')).toBe(false);
    expect(status.textContent).toBe(copy.tryIt.copyFailed);
    expect(window.getSelection()?.toString()).toBe(code.textContent);
  });

  it('falls back when the Clipboard API is missing', async () => {
    vi.useFakeTimers();
    setClipboard(undefined);
    const view = mount();
    const { button, status } = snippetParts(view, 0);

    expect(() => button.click()).not.toThrow();
    await flush();
    vi.advanceTimersByTime(100);

    expect(status.textContent).toBe(copy.tryIt.copyFailed);
  });

  it('sets the page description while mounted and restores it when left', () => {
    let meta = document.head.querySelector<HTMLMetaElement>('meta[name="description"]');
    const created = meta === null;
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'description';
      document.head.append(meta);
    }
    const original = meta.getAttribute('content');
    meta.setAttribute('content', 'Descripción anterior');

    const view = mount();
    expect(meta.getAttribute('content')).toBe(copy.description);

    view.remove();
    expect(meta.getAttribute('content')).toBe('Descripción anterior');

    if (created) meta.remove();
    else if (original === null) meta.removeAttribute('content');
    else meta.setAttribute('content', original);
  });
});
