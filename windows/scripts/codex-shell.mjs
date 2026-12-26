// These functions also run in the renderer. Keep them independent of Node globals.
export function isCodexShellUrl(href) {
  try {
    const url = new URL(href);
    const desktop = url.host === "-" && url.pathname === "/index.html";
    const legacy = url.host === "codex" && ["/", "/index.html"].includes(url.pathname);
    return url.protocol === "app:" && (desktop || legacy) && !url.username && !url.password &&
      !url.searchParams.has("initialRoute") && !new URLSearchParams(url.hash.slice(1)).has("initialRoute");
  } catch {
    return false;
  }
}

export function resolveCodexShell(doc) {
  const inactive = '[hidden], .hidden, .invisible, [data-app-shell-active-page="false"], ' +
    '[data-app-shell-focus-area="right-panel"]';
  const rendered = (node) => {
    if (!node || node.closest(inactive)) return false;
    if (!node.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const rect = node.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };
  const first = (scope, selector) => [...scope.querySelectorAll(selector)].find(rendered) ?? null;
  const sidebar = first(doc, 'aside.app-shell-left-panel, #app-shell-sidebar, [data-sidebar-navigation-root], nav[aria-label="App navigation"]');
  const shells = [...doc.querySelectorAll("main[data-app-shell-main-surface], main.main-surface")].filter(rendered);
  let secondary = null;
  for (const main of shells) {
    const semantic = main.hasAttribute("data-app-shell-main-surface");
    if (!semantic && !sidebar) continue;
    const scope = '[data-codex-composer-root], form[data-chatgpt-composer], form[data-thread-find-composer="true"]';
    const surface = '[data-composer-surface-variant][data-composer-radius-variant]';
    const composer = [...main.querySelectorAll(`.composer-surface-chrome, :is(${scope}) ${surface}`)]
      .find((node) => rendered(node) && (
        node.matches(".composer-surface-chrome") ||
        first(node, '[data-codex-composer="true"], [data-composer-input] [contenteditable="true"], ' +
          '[data-composer-input] textarea, [data-composer-request-card]')
      ));
    if (!composer) {
      // A missing thread editor must not turn a broken conversation into a passing settings page.
      const navigation = sidebar || (main.closest("[data-app-shell-frame]") && first(main, "[data-app-shell-main-pane]"));
      if (semantic && navigation && first(main,
        '[data-app-shell-inline-page-header="true"], nav[aria-label="Settings"], [data-settings-search-root], ' +
        '[data-settings-nav-scroll-container], [data-mcp-extension-surface="true"]') &&
        !first(main, `${scope}, .thread-scroll-container, [data-thread-scroll-footer]`)) {
        secondary = { main, sidebar, kind: "secondary" };
      }
      continue;
    }

    const roleMain = composer.closest('[role="main"]') ?? first(main, '[role="main"]');
    const placement = composer.closest("[data-composer-placement]")?.getAttribute("data-composer-placement");
    // The feed wrapper is display:contents. Measure its actual composer, never the wrapper.
    const feed = composer.closest("[data-home-feed-composer]");
    const legacy = !feed && !placement && roleMain?.querySelector('[data-testid="home-icon"]');
    const home = placement !== "thread" && (feed || placement === "home" || legacy ||
      (roleMain && first(roleMain, "[data-home-ambient-suggestions]")))
      ? roleMain ?? main : null;
    const heading = home && !feed && !first(doc, '[class~="@container/home-mode-toggle"]')
      ? first(home, ".heading-xl") : null;
    const hero = legacy ? home.firstElementChild?.firstElementChild?.firstElementChild
      : heading?.closest(".flex.min-h-28");
    return {
      main, sidebar, composer, home, legacy: Boolean(legacy),
      hero: hero && !hero.contains(composer) ? hero : null,
      kind: home ? "home" : "task",
    };
  }
  return secondary;
}

export const shellExpression = `(() => (
  (${isCodexShellUrl.toString()})(location.href) ? (${resolveCodexShell.toString()})(document) : null
))`;

export const probeExpression = `(() => {
  const shell = ${shellExpression}();
  return {
    codex: Boolean(shell),
    markers: {
      shell: Boolean(shell?.main),
      sidebar: Boolean(shell?.sidebar),
      composer: Boolean(shell?.composer),
      main: Boolean(shell?.main.querySelector('[role="main"]')),
    },
  };
})()`;

export const themeIds = Object.freeze(["pink-future-city", "minimal-glass", "cyber-neon"]);
export function themeVersion(themeId = themeIds[0]) {
  if (typeof themeId !== "string" || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(themeId)) {
    throw new Error("Invalid Windows theme ID");
  }
  return `0.2.0-beta.2+${themeId}`;
}
export const skinVersion = themeVersion();

export function renderPayload(template, css, artDataUrl, themeId, motionDataUrl = "", palette = {}) {
  const version = themeVersion(themeId);
  if (typeof artDataUrl !== "string" || !/^data:image\/(png|avif|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(artDataUrl)) {
    throw new Error("Expected a local image payload");
  }
  if (motionDataUrl !== "" && (typeof motionDataUrl !== "string" ||
      !/^data:video\/mp4;base64,[A-Za-z0-9+/]+={0,2}$/.test(motionDataUrl))) {
    throw new Error("Expected a local MP4 payload");
  }
  // Registry data can only supply opaque RGB colors, never markup, CSS, or URLs.
  const colors = {};
  for (const key of ["accent", "secondary", "panel"]) {
    const value = palette?.[key];
    if (typeof value === "string" && /^#[a-f0-9]{6}$/i.test(value)) colors[key] = value;
  }
  return template
    .replace("__THEMESTORE_SHELL__", () => shellExpression)
    .replace("__THEMESTORE_VERSION__", () => JSON.stringify(version))
    .replace("__THEMESTORE_PALETTE_JSON__", () => JSON.stringify(colors))
    .replace("__THEMESTORE_CSS_JSON__", () => JSON.stringify(css))
    .replace("__THEMESTORE_ART_JSON__", () => JSON.stringify(artDataUrl))
    .replace("__THEMESTORE_MOTION_JSON__", () => JSON.stringify(motionDataUrl));
}

function verifyCodexShell(shell, expectedVersion, expectMotion) {
  if (!shell) return { pass: false, reason: "missing-shell" };
  const { main, home, composer, sidebar, hero, kind, legacy } = shell;
  const box = (node) => {
    if (!node) return null;
    const { x, y, width, height } = node.getBoundingClientRect();
    return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
  };
  const painted = (node, marker) => node.classList.contains(marker) &&
    getComputedStyle(node).backgroundImage !== "none";
  const chrome = document.getElementById("ai-themestore-chrome");
  const suggestions = home?.querySelector('[class~="group/home-suggestions"]');
  const cards = suggestions ? [...suggestions.querySelectorAll("button")]
    .filter((node) => node.checkVisibility({ opacityProperty: true, visibilityProperty: true })).map(box)
    .filter((rect) => rect.width && rect.height) : [];
  const frame = main.closest("[data-app-shell-frame]") ?? main;
  const fades = [...frame.querySelectorAll(
    '[data-app-shell-fade], [aria-hidden="true"][class*="--app-shell-content-fade"], ' +
    '[class*="_MainContentTopFade_"], [class^="MainContentTopFade-"], [class*=" MainContentTopFade-"]',
  )];
  const footers = [...main.querySelectorAll(
    '[data-thread-scroll-footer]:has([data-thread-composer-backdrop] [data-composer-body]), ' +
    '.thread-scroll-container > div:has(> [data-thread-scroll-footer="true"])',
  )];
  const backings = [...frame.querySelectorAll("[data-app-shell-surface-backing]")];
  const composerLayers = [...(composer?.querySelectorAll("[data-composer-layout], [data-composer-body], [data-composer-input-layout]") ?? [])];
  const clear = (style) => style.backgroundImage === "none" && style.backgroundColor === "rgba(0, 0, 0, 0)";
  const clearPseudo = (node, pseudo) => {
    const style = getComputedStyle(node, pseudo);
    return style.content === "none" || clear(style);
  };
  const root = document.documentElement;
  const state = window.__AI_THEMESTORE_STATE__;
  const video = document.getElementById("ai-themestore-motion");
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const expectPlayback = expectMotion && !reducedMotion && !document.hidden;
  const surface = root.dataset.themestoreMedia;
  const mediaStyle = video && getComputedStyle(video);
  const playing = Boolean(video && !video.paused && !video.ended && video.readyState >= 2 &&
    video.videoWidth > 0 && video.videoHeight > 0 && video.played.length > 0);
  const motionPass = expectMotion
    ? Boolean(video && !video.error && state?.motionUrl && video.src === state.motionUrl &&
      video.poster === state.artUrl && video.muted && video.loop && video.playsInline &&
      mediaStyle.pointerEvents === "none" && (expectPlayback
        ? surface === "video" && playing && video.currentSrc === state.motionUrl &&
          video.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
          video.offsetWidth >= innerWidth - 1 && video.offsetHeight >= innerHeight - 1
        : surface === "poster" && video.paused && mediaStyle.display === "none"))
    : !video && !state?.motionUrl && surface === "poster";
  const result = {
    installed: root.classList.contains("ai-themestore"),
    version: state?.version ?? null,
    expectedVersion,
    themeId: root.dataset.themestoreTheme,
    posterPresent: Boolean(state?.artUrl && getComputedStyle(document.body).backgroundImage.includes(state.artUrl)),
    motion: { expected: expectMotion, surface, reducedMotion, expectPlayback, playing, pass: motionPass },
    stylePresent: document.getElementById("ai-themestore-style")?.dataset.themestoreVersion === expectedVersion,
    chromePresent: Boolean(chrome),
    chromePointerEvents: chrome && getComputedStyle(chrome).pointerEvents,
    kind,
    homePresent: Boolean(home?.classList.contains("themestore-home")),
    suggestionsPresent: Boolean(suggestions),
    hero: box(hero), cards,
    composer: box(composer),
    composerClear: composerLayers.every((node) => !node.checkVisibility() || clear(getComputedStyle(node))),
    sidebar: box(sidebar),
    fadeClear: fades.every((node) => !node.checkVisibility() || clear(getComputedStyle(node))),
    footerClear: footers.every((node) => !node.checkVisibility() ||
      (clearPseudo(node, "::before") && clearPseudo(node, "::after"))),
    backingClear: backings.every((node) => !node.checkVisibility() ||
      (clear(getComputedStyle(node)) && clearPseudo(node, "::before") && clearPseudo(node, "::after"))),
    viewport: { width: innerWidth, height: innerHeight },
    documentOverflow: {
      x: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      y: document.documentElement.scrollHeight > document.documentElement.clientHeight,
    },
  };
  result.pass = result.installed && result.version === expectedVersion &&
    result.themeId === expectedVersion.split("+").at(-1) && result.posterPresent && motionPass &&
    result.stylePresent && result.chromePresent && result.chromePointerEvents === "none" &&
    painted(main, "themestore-main-surface") && (!sidebar || painted(sidebar, "themestore-sidebar")) &&
    (kind === "secondary" || (painted(composer, "themestore-composer") && result.composerClear)) &&
    result.fadeClear && result.footerClear && result.backingClear && result.homePresent === (kind === "home") &&
    (!hero || (result.hero.width > 0 && result.hero.height > 0 && painted(hero, "themestore-hero"))) &&
    (!legacy || (Boolean(hero) && (!cards.length || (cards.length >= 2 && cards.length <= 4))));
  return result;
}

export function verificationForTheme(themeId, expectMotion = false) {
  return `(${verifyCodexShell.toString()})(${shellExpression}(), ${JSON.stringify(themeVersion(themeId))}, ${Boolean(expectMotion)})`;
}
export const verifyExpression = verificationForTheme();
