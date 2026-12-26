((cssText, artDataUrl, resolveShell, version, motionDataUrl, palette) => {
  const STATE_KEY = "__AI_THEMESTORE_STATE__";
  const STYLE_ID = "ai-themestore-style";
  const CHROME_ID = "ai-themestore-chrome";
  const VIDEO_ID = "ai-themestore-motion";
  const theme = version.split("+").at(-1);
  const objectUrl = (data) => {
    const type = data.slice(5, data.indexOf(";"));
    const binary = atob(data.slice(data.indexOf(",") + 1));
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return URL.createObjectURL(new Blob([bytes], { type }));
  };
  const artUrl = objectUrl(artDataUrl);
  let motionUrl = "";
  try {
    if (motionDataUrl) motionUrl = objectUrl(motionDataUrl);
  } catch (error) {
    URL.revokeObjectURL(artUrl);
    throw error;
  }
  window[STATE_KEY]?.cleanup?.();
  window.__AI_THEMESTORE_DISABLED__ = false;
  document.getElementById(CHROME_ID)?.remove();
  document.getElementById(VIDEO_ID)?.remove();
  const reducedMotion = motionUrl ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  let video = null;
  const pauseForPoster = () => {
    if (!video) return;
    video.autoplay = false;
    video.pause();
    document.documentElement.dataset.themestoreMedia = "poster";
  };
  const removeVideo = () => {
    if (!video) return;
    pauseForPoster();
    video.onplaying = video.onerror = null;
    video.removeAttribute("src");
    video.removeAttribute("poster");
    video.load();
    video.remove();
    video = null;
  };
  const syncMotion = () => {
    const root = document.documentElement;
    if (!video) return;
    if (document.hidden || reducedMotion.matches || video.error) {
      pauseForPoster();
      return;
    }
    video.autoplay = true;
    if (video.paused) {
      const active = video;
      video.play().catch(() => {
        if (video === active && video.paused) pauseForPoster();
      });
    }
    if (!video.paused && video.readyState >= 2) root.dataset.themestoreMedia = "video";
  };
  const ensureMedia = (root) => {
    if (!motionUrl) {
      root.dataset.themestoreMedia = "poster";
      return;
    }
    if (video?.parentElement !== document.body) {
      removeVideo();
      root.dataset.themestoreMedia = "poster";
      video = document.createElement("video");
      video.id = VIDEO_ID;
      video.defaultMuted = true;
      video.muted = true;
      video.loop = true;
      video.playsInline = true;
      video.disablePictureInPicture = true;
      video.preload = "metadata";
      video.poster = artUrl;
      video.onplaying = syncMotion;
      video.onerror = pauseForPoster;
      video.setAttribute("aria-hidden", "true");
      video.setAttribute("tabindex", "-1");
      video.src = motionUrl;
      document.body.appendChild(video);
    }
    syncMotion();
  };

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
    removeVideo();
    for (const key of Object.keys(palette)) document.documentElement?.style.removeProperty(`--themestore-palette-${key}`);
    delete document.documentElement?.dataset?.themestoreMedia;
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
    root.dataset.themestoreTheme = theme;
    for (const [key, color] of Object.entries(palette)) root.style.setProperty(`--themestore-palette-${key}`, color);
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

    ensureMedia(root);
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
    if (window[STATE_KEY]?.cleanup !== cleanup) return false;
    window.__AI_THEMESTORE_DISABLED__ = true;
    if (motionUrl) {
      document.removeEventListener("visibilitychange", syncMotion);
      reducedMotion.removeEventListener("change", syncMotion);
      removeVideo();
      URL.revokeObjectURL(motionUrl);
    }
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
  if (motionUrl) {
    document.addEventListener("visibilitychange", syncMotion);
    reducedMotion.addEventListener("change", syncMotion);
  }
  const timer = setInterval(ensure, 5000);
  window[STATE_KEY] = { ensure, cleanup, observer, resizeObserver, modeObserver, timer, scheduler, artUrl, motionUrl, version };
  ensure();
  return { installed: true, version };
})(__THEMESTORE_CSS_JSON__, __THEMESTORE_ART_JSON__, __THEMESTORE_SHELL__, __THEMESTORE_VERSION__, __THEMESTORE_MOTION_JSON__, __THEMESTORE_PALETTE_JSON__)
