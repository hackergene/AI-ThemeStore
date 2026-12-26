// Render synthetic routes in an isolated Edge profile. No account, CDP listener or Codex process.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { probeExpression, renderPayload, verifyExpression, verificationForTheme } from "../scripts/codex-shell.mjs";

const edge = process.env.EDGE_PATH || (process.platform === "darwin"
  ? "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"
  : path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Microsoft/Edge/Application/msedge.exe"));
const css = await fs.readFile(new URL("../assets/ai-themestore.css", import.meta.url), "utf8");
const template = await fs.readFile(new URL("../assets/renderer-inject.js", import.meta.url), "utf8");
const payload = renderPayload(template, css, "data:image/png;base64,AA==");
const alternate = renderPayload(template, css, "data:image/png;base64,AQ==", "cyber-neon");
const catalog = renderPayload(template, css, "data:image/avif;base64,AQ==", "online-city",
  "data:video/mp4;base64,AQ==", { accent: "#34ef33", secondary: "#efad34" });
const home = `
  <div role="main">
    <div data-home-feed-composer style="display:contents">
      <form data-thread-find-composer="true" data-chatgpt-composer>
        <div data-composer-surface-variant="default" data-composer-radius-variant="default">
          <div data-composer-utility-bar-scroll-area>
            <button type="button" data-composer-navigation-target="workspace-project">Project</button>
          </div>
          <div data-composer-body><div data-composer-input><div contenteditable="true">Draft</div></div></div>
        </div>
      </form>
    </div>
  </div>`;
const thread = `
  <div class="thread-scroll-container">
    <div data-thread-scroll-footer="true">
      <div data-thread-composer-backdrop>
        <div data-codex-composer-root data-composer-placement="thread">
          <div data-composer-surface-variant="" data-composer-radius-variant="">
            <div data-composer-body><div data-codex-composer="true" contenteditable="true">Draft</div></div>
          </div>
        </div>
      </div>
    </div>
  </div>`;
const html = `<!doctype html>
<meta charset="utf-8"><style>
  body { margin: 0; }
  [data-app-shell-frame] { display:flex; height:100vh; background:black; }
  [data-sidebar-navigation-root] { width:180px; background:black; }
  main { flex:1; }
  [data-app-shell-fade], .MainContentTopFade-test { background:linear-gradient(black,transparent); height:24px; }
  [data-app-shell-surface-backing]::before { content:""; background:black; }
  [data-app-shell-surface-backing]::after { content:""; outline:1px solid black; }
  [data-thread-scroll-footer]::before, [data-thread-scroll-footer]::after,
  .native-footer::before, .native-footer::after {
    content:""; height:11px; position:absolute; background:linear-gradient(transparent, black);
  }
  header.absolute { position:absolute; height:24px; background:black; }
  [data-composer-body] { background:black; padding:10px; }
</style>
<div data-app-shell-frame>
  <header class="absolute" data-app-shell-titlebar>Task</header>
  <div data-sidebar-navigation-root>Sidebar</div>
  <div data-app-shell-surface-backing></div>
  <main data-app-shell-main-surface data-app-shell-active-page="false">${home}</main>
  <main data-app-shell-main-surface data-app-shell-active-page="true">
    <div data-app-shell-fade></div><div class="other MainContentTopFade-test"></div>
    <section data-app-shell-main-pane>${home}</section>
    <aside data-app-shell-focus-area="right-panel">${thread}</aside>
  </main>
</div>
<output id="result"></output>
<script>
((location) => {
  const q = (selector) => document.querySelector(selector);
  const probe = () => ${probeExpression};
  const install = () => ${payload};
  const verify = () => ${verifyExpression};
  const ensure = () => window.__AI_THEMESTORE_STATE__.ensure();
  const check = (ok, message) => { if (!ok) throw Error(message); };
  try {
    const main = q('[data-app-shell-active-page="true"]');
    const pane = q('[data-app-shell-main-pane]');
    const sidebar = q('[data-sidebar-navigation-root]');
    check(probe().codex, "feed not detected");
    install();
    check(verify().pass && verify().kind === "home", "feed verification");
    const oldArt = window.__AI_THEMESTORE_STATE__.artUrl;
    const switchToNeon = () => ${alternate};
    switchToNeon();
    check(document.documentElement.dataset.themestoreTheme === "cyber-neon", "theme selection");
    check(window.__AI_THEMESTORE_STATE__.artUrl !== oldArt && !verify().pass, "stale theme");
    check((${verificationForTheme("cyber-neon")}).pass, "theme switch verification");
    const media = window.matchMedia;
    window.matchMedia = (query) => query.includes("prefers-reduced-motion")
      ? { matches: true, addEventListener() {}, removeEventListener() {} } : media.call(window, query);
    const switchToMotion = () => ${catalog};
    switchToMotion();
    const verifyMotion = () => ${verificationForTheme("online-city", true)};
    const video = q("#ai-themestore-motion");
    check(verifyMotion().pass && verifyMotion().motion.reducedMotion && video.paused, "reduced motion poster");
    check(!(${verificationForTheme("online-city")}).pass, "video accepted as static");
    check(getComputedStyle(document.documentElement).getPropertyValue("--themestore-glow").trim() === "#efad34", "catalog color");
    window.matchMedia = media;
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches && !document.hidden) {
      check(!verifyMotion().pass, "paused video accepted in foreground");
    }
    install();
    check(!q("#ai-themestore-motion") && !video.src && !video.poster, "video cleanup");
    check(!document.documentElement.style.getPropertyValue("--themestore-palette-accent"), "catalog color cleanup");
    check(main.classList.contains("themestore-main-surface"), "inactive main selected");
    check(!q("aside .themestore-composer"), "side chat selected");
    check(getComputedStyle(q("[data-app-shell-surface-backing]"), "::before").backgroundColor === "rgba(0, 0, 0, 0)", "backing");
    check(getComputedStyle(q("[data-app-shell-surface-backing]"), "::after").outlineStyle === "none", "backing outline");
    const titlebar = getComputedStyle(q("header"));
    check(titlebar.position === "absolute" && titlebar.height === "24px" && titlebar.backgroundImage !== "none", "titlebar");
    const button = q("[data-app-shell-main-pane] button");
    const box = button.getBoundingClientRect();
    check(document.elementFromPoint(box.x + 5, box.y + 5) === button, "project click blocked");
    const fade = q("[data-app-shell-fade]");
    fade.style.setProperty("background", "black", "important");
    check(!verify().pass, "opaque fade passed");
    fade.style.removeProperty("background");
    sidebar.hidden = true;
    pane.innerHTML = ${JSON.stringify(thread)};
    ensure();
    check(verify().pass && verify().kind === "task" && !verify().sidebar, "collapsed task");
    check(!q(".themestore-home") && !q(".themestore-hero"), "stale home");
    for (const pseudo of ["::before", "::after"]) {
      const style = getComputedStyle(pane.querySelector("[data-thread-scroll-footer]"), pseudo);
      check(style.backgroundImage === "none" && style.content !== "none" && style.height === "11px", "footer");
    }
    const footer = pane.querySelector("[data-thread-scroll-footer]");
    const wrapper = document.createElement("div");
    wrapper.className = "native-footer";
    wrapper.id = "task-footer";
    footer.replaceWith(wrapper);
    wrapper.appendChild(footer);
    const unrelated = document.createElement("div");
    unrelated.className = "native-footer";
    wrapper.after(unrelated);
    ensure();
    check(verify().pass, "wrapped footer");
    for (const pseudo of ["::before", "::after"]) {
      const style = getComputedStyle(wrapper, pseudo);
      check(style.backgroundImage === "none" && style.content !== "none" && style.height === "11px", "footer wrapper");
      check(getComputedStyle(unrelated, pseudo).backgroundImage !== "none", "unrelated sibling modified");
      const override = document.createElement("style");
      const paint = pseudo === "::before" ? "linear-gradient(transparent,black)" : "black";
      override.textContent = "#task-footer" + pseudo + " { background:" + paint + " !important; }";
      document.head.appendChild(override);
      const failed = verify();
      check(!failed.pass && !failed.footerClear, "footer wrapper regression missed");
      override.remove();
      check(verify().pass, "footer wrapper did not recover");
    }
    check(getComputedStyle(pane.querySelector("[data-composer-body]")).backgroundColor === "rgba(0, 0, 0, 0)", "composer body");
    pane.querySelector("[data-composer-placement]").setAttribute("data-composer-placement", "home");
    pane.insertAdjacentHTML("afterbegin", '<div class="flex min-h-28"><div class="heading-xl">New chat</div></div>');
    ensure();
    check(verify().pass && verify().kind === "home" && verify().hero, "work home");
    pane.insertAdjacentHTML("afterbegin", '<div class="@container/home-mode-toggle">Chat / Work</div>');
    ensure();
    check(verify().pass && !verify().hero && !q(".themestore-hero"), "native mode switch");
    sidebar.hidden = false;
    pane.innerHTML = '<nav aria-label="Settings">Settings</nav>';
    ensure();
    check(verify().pass && verify().kind === "secondary", "settings");
    pane.innerHTML = '<div data-settings-search-root>设置</div>';
    ensure();
    check(verify().pass && verify().kind === "secondary", "localized settings");
    pane.innerHTML = '<div class="thread-scroll-container">Missing editor</div>';
    ensure();
    check(!probe().codex && !verify().pass && !q(".ai-themestore"), "broken task passed");
    main.className = "main-surface";
    main.removeAttribute("data-app-shell-main-surface");
    pane.innerHTML = '<div role="main"><div><div><div><span data-testid="home-icon"></span>Title</div></div></div>' +
      '<div class="group/home-suggestions"></div><div class="composer-surface-chrome">Editor</div></div>';
    ensure();
    check(verify().pass && verify().hero && !verify().cards.length, "legacy home without cards");
    const cards = pane.querySelector('[class~="group/home-suggestions"]');
    cards.innerHTML = "<button>One</button>";
    check(!verify().pass, "broken legacy suggestions passed");
    cards.innerHTML += "<button>Two</button>";
    check(verify().pass, "legacy card count");
    install();
    check(document.querySelectorAll("#ai-themestore-chrome").length === 1 && verify().pass, "duplicate skin");
    window.__AI_THEMESTORE_STATE__.cleanup();
    check(!q("[data-themestore-theme], [data-themestore-shell], [data-themestore-media]"), "theme attribute cleanup");
    check(!q(".ai-themestore, .themestore-main-surface, .themestore-composer, .themestore-sidebar, .themestore-home, .themestore-hero, #ai-themestore-style, #ai-themestore-chrome"), "restore");
    check(!verify().pass, "removed skin passed");
    q("#result").textContent = "PASS";
  } catch (error) { q("#result").textContent = error.message; }
})({ href: "app://-/index.html?desktopRpcLevel=1" });
</script>`;

const temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), "themestore-edge-"));
try {
  const page = path.join(temporaryRoot, "fixture.html");
  await fs.writeFile(page, html);
  for (const size of ["1280,820", "800,600"]) {
    const { stdout } = await promisify(execFile)(edge, [
      "--headless", "--no-first-run", "--disable-background-networking", "--disable-sync",
      `--user-data-dir=${path.join(temporaryRoot, "profile")}`, `--window-size=${size}`,
      "--dump-dom", pathToFileURL(page).href,
    ], { timeout: 30000 });
    assert.equal(stdout.match(/<output id="result">([^<]*)<\/output>/)?.[1], "PASS", size);
  }
} finally {
  await fs.rm(temporaryRoot, { recursive: true, force: true, maxRetries: 3 });
}
console.log("PASS: Edge home, task, settings, legacy, fade, project interaction and restore at two sizes.");
