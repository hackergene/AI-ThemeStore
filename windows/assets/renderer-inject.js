((cssText, artDataUrl, resolveShell, version) => {
  const STATE_KEY = "__AI_THEMESTORE_STATE__";
  const STYLE_ID = "ai-themestore-style";
  const CHROME_ID = "ai-themestore-chrome";
  const theme = version.includes("+") ? version.split("+").at(-1) : "pink-future-city";
  window.__AI_THEMESTORE_DISABLED__ = false;

  const comma = artDataUrl.indexOf(",");
  const binary = atob(artDataUrl.slice(comma + 1));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  const type = artDataUrl.startsWith("data:image/avif;") ? "image/avif" : "image/png";
  const artUrl = URL.createObjectURL(new Blob([bytes], { type }));
  const previous = window[STATE_KEY];
  previous?.resizeObserver?.disconnect();
  previous?.modeObserver?.disconnect();
  if (previous?.observer) previous.observer.disconnect();
  if (previous?.timer) clearInterval(previous.timer);
  if (previous?.scheduler?.timeout) clearTimeout(previous.scheduler.timeout);
  if (previous?.artUrl) URL.revokeObjectURL(previous.artUrl);
  document.getElementById(CHROME_ID)?.remove();
  const existingStyle = document.getElementById(STYLE_ID);
  if (existingStyle) {
    existingStyle.textContent = cssText;
    existingStyle.dataset.themestoreVersion = version;
  }

  const markers = [
    "themestore-main-surface", "themestore-sidebar", "themestore-composer",
    "themestore-home", "themestore-legacy-home", "themestore-hero", "themestore-home-shell",
  ];
  const sync = (name, active) => {
    document.querySelectorAll(`.${name}`).forEach((node) => {
      if (node !== active) node.classList.remove(name);
    });
    active?.classList.add(name);
  };

  // Follow the app's appearance setting even when it differs from Windows.
  const syncAppearance = () => {
    const root = document.documentElement;
    if (!root?.dataset?.themestoreTheme) return;
    for (const node of [root, document.body]) {
      if (!node?.dataset) continue;
      const { theme, appearance, colorMode } = node.dataset;
      const mode = [theme, appearance, colorMode, node.className].join(" ")
        .match(/(?:^|\s)(?:theme-|appearance-)?(dark|light)(?:\s|$)/i);
      if (mode) {
        root.dataset.themestoreShell = mode[1].toLowerCase();
        return;
      }
    }
    const style = window.getComputedStyle?.(root);
    const rgb = style?.getPropertyValue("--color-token-foreground").match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i);
    const dark = rgb ? 0.21 * rgb[1] + 0.72 * rgb[2] + 0.07 * rgb[3] > 150
      : style?.colorScheme === "dark" || (style?.colorScheme !== "light" && window.matchMedia?.("(prefers-color-scheme: dark)").matches);
    root.dataset.themestoreShell = dark ? "dark" : "light";
  };

  let measured = null;
  const clearSkinDom = () => {
    resizeObserver.disconnect();
    measured = null;
    document.documentElement?.classList.remove("ai-themestore");
    document.documentElement?.style.removeProperty("--themestore-art");
    delete document.documentElement?.dataset?.themestoreTheme;
    delete document.documentElement?.dataset?.themestoreShell;
    for (const marker of markers) sync(marker, null);
    document.getElementById(STYLE_ID)?.remove();
    document.getElementById(CHROME_ID)?.remove();
  };

  const ensure = () => {
    if (window.__AI_THEMESTORE_DISABLED__) return;
    const root = document.documentElement;
    if (!root || !document.body) return;

    const shell = resolveShell();
    if (!shell) {
      clearSkinDom();
      return;
    }

    const { main: shellMain, sidebar, composer, home, legacy, hero } = shell;
    if (measured !== shellMain) {
      resizeObserver.disconnect();
      resizeObserver.observe(shellMain);
      measured = shellMain;
    }
    root.classList.add("ai-themestore");
    if (root.dataset) root.dataset.themestoreTheme = theme;
    syncAppearance();
    root.style.setProperty("--themestore-art", `url("${artUrl}")`);

    let style = document.getElementById(STYLE_ID);
    if (!style) {
      style = document.createElement("style");
      style.id = STYLE_ID;
      (document.head || root).appendChild(style);
    }
    if (style.dataset.themestoreVersion !== version) {
      style.textContent = cssText;
      style.dataset.themestoreVersion = version;
    }

    sync("themestore-main-surface", shellMain);
    sync("themestore-sidebar", sidebar);
    sync("themestore-composer", composer);
    sync("themestore-home", home);
    sync("themestore-legacy-home", legacy ? home : null);
    sync("themestore-hero", hero);
    let chrome = document.getElementById(CHROME_ID);
    if (!chrome || chrome.parentElement !== document.body) {
      chrome?.remove();
      chrome = document.createElement("div");
      chrome.id = CHROME_ID;
      chrome.setAttribute("aria-hidden", "true");
      document.body.appendChild(chrome);
    }
    const shellBox = shellMain.getBoundingClientRect();
    chrome.style.left = `${Math.round(shellBox.left)}px`;
    chrome.style.top = `${Math.round(shellBox.top)}px`;
    chrome.style.width = `${Math.round(shellBox.width)}px`;
    chrome.style.height = `${Math.round(shellBox.height)}px`;
    sync("themestore-home-shell", legacy ? chrome : null);
  };

  const cleanup = () => {
    window.__AI_THEMESTORE_DISABLED__ = true;
    clearSkinDom();
    const state = window[STATE_KEY];
    state?.observer?.disconnect();
    state?.modeObserver?.disconnect();
    if (state?.timer) clearInterval(state.timer);
    if (state?.scheduler?.timeout) clearTimeout(state.scheduler.timeout);
    if (state?.artUrl) URL.revokeObjectURL(state.artUrl);
    delete window[STATE_KEY];
    return true;
  };

  const scheduler = { timeout: null };
  const scheduleEnsure = () => {
    if (scheduler.timeout) return;
    scheduler.timeout = setTimeout(() => {
      scheduler.timeout = null;
      ensure();
    }, 180);
  };
  const observer = new MutationObserver(scheduleEnsure);
  observer.observe(document.documentElement, {
    childList: true, subtree: true, attributes: true,
    attributeFilter: ["hidden", "data-app-shell-active-page", "data-composer-placement", "data-app-shell-sidebar-open"],
  });
  const resizeObserver = new ResizeObserver(scheduleEnsure);
  const modeObserver = new MutationObserver(syncAppearance);
  for (const node of [document.documentElement, document.body]) {
    if (node) modeObserver.observe(node, {
      attributes: true, attributeFilter: ["class", "data-theme", "data-appearance", "data-color-mode"],
    });
  }
  const timer = setInterval(ensure, 5000);
  window[STATE_KEY] = { ensure, cleanup, observer, resizeObserver, modeObserver, timer, scheduler, artUrl, version };
  ensure();
  return { installed: true, version };
})(__THEMESTORE_CSS_JSON__, __THEMESTORE_ART_JSON__, __THEMESTORE_SHELL__, __THEMESTORE_VERSION__)
