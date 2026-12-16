(() => {
  // ../../sunrice-sites/packages/consent/categories.mjs
  var CATEGORIES = Object.freeze(["functional", "thirdParty", "analytics", "marketing"]);
  var NECESSARY_CATEGORIES = Object.freeze(["functional"]);
  var OPTIONAL_CATEGORIES = Object.freeze(["thirdParty", "analytics", "marketing"]);
  function rejectOptional() {
    return { functional: true, thirdParty: false, analytics: false, marketing: false };
  }
  function acceptAll() {
    return { functional: true, thirdParty: true, analytics: true, marketing: true };
  }
  function normaliseCategories(input) {
    const out = rejectOptional();
    for (const key of OPTIONAL_CATEGORIES) out[key] = input?.[key] === true;
    return out;
  }
  function sameCategories(a, b) {
    return CATEGORIES.every((key) => a?.[key] === true === (b?.[key] === true));
  }
  function isAllowed(categories, wanted) {
    const list = Array.isArray(wanted) ? wanted : [wanted];
    return list.some((name) => name === "functional" || categories?.[name] === true);
  }

  // ../../sunrice-sites/packages/consent/cookie.mjs
  var COOKIE_NAME = "sr_consent";
  var COOKIE_VERSION = 1;
  var COOKIE_MAX_AGE_SECONDS = 365 * 24 * 60 * 60;
  var KEYS = { thirdParty: "tp", analytics: "an", marketing: "mk" };
  function encodeConsent(categories, nowMs = Date.now()) {
    const parts = [`v=${COOKIE_VERSION}`];
    for (const [category, short] of Object.entries(KEYS)) parts.push(`${short}=${categories?.[category] === true ? 1 : 0}`);
    parts.push(`ts=${Math.floor(nowMs / 1e3)}`);
    return parts.join("&");
  }
  function decodeConsent(value, nowMs = Date.now()) {
    if (typeof value !== "string" || !value) return null;
    const map = Object.fromEntries(value.split("&").map((pair) => pair.split("=")));
    if (Number(map.v) !== COOKIE_VERSION) return null;
    const ts = Number(map.ts);
    if (!Number.isFinite(ts) || ts <= 0) return null;
    const savedAt = ts * 1e3;
    if (nowMs - savedAt > COOKIE_MAX_AGE_SECONDS * 1e3 || savedAt - nowMs > 24 * 60 * 60 * 1e3) return null;
    const categories = { functional: true };
    for (const [category, short] of Object.entries(KEYS)) {
      if (map[short] !== "0" && map[short] !== "1") return null;
      categories[category] = map[short] === "1";
    }
    return { categories, savedAt };
  }
  function readCookieValue(header, name = COOKIE_NAME) {
    if (typeof header !== "string") return null;
    for (const piece of header.split(";")) {
      const at = piece.indexOf("=");
      if (at > -1 && piece.slice(0, at).trim() === name) {
        try {
          return decodeURIComponent(piece.slice(at + 1).trim());
        } catch {
          return null;
        }
      }
    }
    return null;
  }
  function readConsent(header, { now = Date.now(), name = COOKIE_NAME } = {}) {
    return decodeConsent(readCookieValue(header, name), now);
  }
  function buildCookieString(categories, options2 = {}) {
    const { now = Date.now(), secure = false, domain, path = "/", sameSite = "Lax", name = COOKIE_NAME } = options2;
    let text = `${name}=${encodeURIComponent(encodeConsent(categories, now))}; Max-Age=${COOKIE_MAX_AGE_SECONDS}; Path=${path}; SameSite=${sameSite}`;
    if (domain) text += `; Domain=${domain}`;
    if (secure) text += "; Secure";
    return text;
  }
  function isSecurePage(doc) {
    return doc?.location?.protocol === "https:";
  }
  function writeConsent(doc, categories, options2 = {}) {
    if (!doc) return false;
    doc.cookie = buildCookieString(categories, { secure: isSecurePage(doc), ...options2 });
    return true;
  }
  function clearConsent(doc, options2 = {}) {
    if (!doc) return false;
    const { domain, path = "/", sameSite = "Lax", name = COOKIE_NAME } = options2;
    doc.cookie = `${name}=; Max-Age=0; Path=${path}; SameSite=${sameSite}${domain ? `; Domain=${domain}` : ""}${isSecurePage(doc) ? "; Secure" : ""}`;
    return true;
  }

  // ../../sunrice-sites/packages/consent/state.mjs
  function createConsent({ document: doc, now = Date.now, cookie = {}, gpc } = {}) {
    const gpcOn = () => typeof gpc === "function" ? gpc() === true : doc?.defaultView?.navigator?.globalPrivacyControl === true;
    const changeListeners = /* @__PURE__ */ new Set();
    const openListeners = /* @__PURE__ */ new Set();
    function fromCookie() {
      const stored = doc ? readConsent(doc.cookie, { now: now(), name: cookie.name }) : null;
      return stored ? { decided: true, categories: stored.categories, savedAt: stored.savedAt } : { decided: false, categories: rejectOptional(), savedAt: null };
    }
    let current = fromCookie();
    const snapshot = (s) => ({ decided: s.decided, categories: { ...s.categories }, savedAt: s.savedAt });
    function emit(previous, next, source) {
      const changed = CATEGORIES.filter((name) => previous.categories[name] === true !== (next.categories[name] === true));
      if (!changed.length && previous.decided === next.decided) return;
      const event = {
        state: snapshot(next),
        previous: snapshot(previous),
        changed,
        granted: changed.filter((name) => next.categories[name] === true),
        revoked: changed.filter((name) => next.categories[name] !== true),
        source
      };
      for (const listener of [...changeListeners]) listener(event);
    }
    function commit(categories, source) {
      const previous = current;
      const next = { decided: true, categories: normaliseCategories(categories), savedAt: now() };
      writeConsent(doc, next.categories, { now: next.savedAt, ...cookie });
      current = next;
      emit(previous, next, source);
      return snapshot(next);
    }
    return {
      /** { decided, categories: { functional, thirdParty, analytics, marketing }, savedAt } */
      state: () => snapshot(current),
      /** True when the visitor has chosen (the banner can stay hidden). */
      hasDecision: () => current.decided,
      /** True when a category, or any one of a list, is granted. Functional is always true. */
      isGranted: (wanted) => isAllowed(current.categories, wanted),
      /** Saves a full choice. Missing categories count as off. */
      set: (categories, source = "set") => commit(categories, source),
      /** Saves a change to some categories and keeps the rest as they are. */
      save: (partial, source = "save") => commit({ ...current.categories, ...partial }, source),
      /** Accept all. With Global Privacy Control on, Marketing stays off: the visitor can still turn it on by hand in the preferences. */
      acceptAll: (source = "acceptAll") => commit(gpcOn() ? { ...acceptAll(), marketing: false } : acceptAll(), source),
      /** True when the browser sends Global Privacy Control (a request not to sell or share data for advertising). */
      gpc: () => gpcOn(),
      /** Reject non-essential. */
      rejectOptional: (source = "rejectOptional") => commit(rejectOptional(), source),
      /** Grants one category and leaves the others as they are (what an embed placeholder button does with 'thirdParty'). */
      grant: (category, source = "grant") => commit({ ...current.categories, [category]: true }, source),
      revoke: (category, source = "revoke") => commit({ ...current.categories, [category]: false }, source),
      /** Forgets the choice: the visitor is asked again. */
      reset(source = "reset") {
        const previous = current;
        clearConsent(doc, cookie);
        current = { decided: false, categories: rejectOptional(), savedAt: null };
        emit(previous, current, source);
      },
      /** Reads the cookie again (another tab may have changed it). Emits a change event when it differs. */
      refresh(source = "refresh") {
        const previous = current;
        const next = fromCookie();
        current = next;
        if (previous.decided !== next.decided || !sameCategories(previous.categories, next.categories)) emit(previous, next, source);
      },
      /**
       * Calls `listener(event)` whenever the choice changes. event = { state, previous, changed, granted, revoked, source }
       * (changed, granted and revoked are lists of category names). With { immediate: true } it is also called once now with
       * source 'init'. Returns a function that stops listening.
       */
      onChange(listener, { immediate = false } = {}) {
        changeListeners.add(listener);
        if (immediate) {
          const s = snapshot(current);
          listener({ state: s, previous: s, changed: [], granted: CATEGORIES.filter((n) => s.categories[n]), revoked: [], source: "init" });
        }
        return () => changeListeners.delete(listener);
      },
      /** Asks the preferences dialog to open (the footer "Cookie preferences" link calls this). */
      openPreferences(source = "link") {
        for (const listener of [...openListeners]) listener(source);
      },
      /** The dialog component listens here. Returns a function that stops listening. */
      onOpenPreferences(listener) {
        openListeners.add(listener);
        return () => openListeners.delete(listener);
      }
    };
  }

  // ../../sunrice-sites/packages/consent/strings/sites/riviana.json
  var riviana_default = {
    meta: {
      variant: "en-AU",
      lang: "en-AU",
      dir: "ltr"
    },
    banner: {
      ariaLabel: "Cookie notice",
      heading: "We use cookies",
      body: "We use cookies to make this site work. With your permission, we also use them for third-party content, analytics (Google Analytics) and marketing. You can change your choice at any time in Cookie preferences."
    },
    dialog: {
      heading: "Cookie preferences",
      closeLabel: "Close cookie preferences",
      saved: "Your cookie preferences have been saved.",
      gpcNote: "Your browser is sending a Global Privacy Control signal, so Marketing stays off when you choose Accept all. You can still turn it on here."
    },
    links: {
      cookiePolicy: "Cookie Policy"
    },
    buttons: {
      acceptAll: "Accept all",
      rejectOptional: "Reject non-essential",
      managePreferences: "Manage preferences",
      save: "Save preferences",
      close: "Close"
    },
    necessary: {
      heading: "Necessary cookies",
      functionalLabel: "Functional",
      functionalDescription: "Needed for the site to work and to remember your cookie choices. These are always on.",
      alwaysOn: "Always on"
    },
    optional: {
      heading: "Optional cookies",
      thirdPartyLabel: "Third-party content",
      thirdPartyDescription: "Lets embedded videos and social feeds from providers such as YouTube, Vimeo and Elfsight load. These providers may set their own cookies.",
      analyticsLabel: "Analytics",
      analyticsDescription: "Uses Google Analytics to count visits and show us which pages people use, so we can improve the site.",
      marketingLabel: "Marketing",
      marketingDescription: "Lets us measure our advertising and reach people who have visited this site. We do not use marketing cookies on this site at the moment, so this setting only applies if that changes."
    },
    switch: {
      on: "On",
      off: "Off"
    },
    footer: {
      cookiePreferences: "Cookie preferences"
    },
    embed: {
      needsConsent: "This content is provided by {provider} and needs your consent to be viewed.",
      allowAndPlay: "Allow and play",
      allowAndShow: "Allow and show",
      allowAndPlayLabel: "Allow third-party content and play the {provider} video",
      allowAndShowLabel: "Allow third-party content and show the {provider} content",
      rememberNote: "This turns on third-party content for the whole site. You can change it at any time in Cookie preferences.",
      genericProvider: "another provider",
      panelLabel: "{provider} content, blocked until you allow third-party content"
    }
  };

  // ../short-grain/consent.css
  var consent_default = '/* Standalone adaptation of sunrice-au/app/components/consent/{Banner,Dialog}.vue */\nbody:has(dialog[open]) .cc-banner { visibility:hidden; pointer-events:none }\n#cookie-status { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%) }\n.cc-banner {\n  --cc-brand: #bc2c13;\n  --cc-ink: #2d3639;\n  --cc-line: #d5d8e2;\n  position: fixed;\n  inset-block-end: 1rem;\n  inset-inline-start: 1rem;\n  z-index: 60;\n  box-sizing: border-box;\n  width: min(35rem, calc(100% - 2rem));\n  max-height: calc(100dvh - 2rem);\n  overflow-y: auto;\n  padding: 1.25rem 1.375rem;\n  border: 1px solid var(--cc-line);\n  border-radius: 1rem;\n  background: #fff;\n  color: var(--cc-ink);\n  box-shadow: 0 12px 40px rgb(0 0 0 / 0.22);\n  font-family: var(--text);\n}\n.cc-title {\n  margin: 0 0 0.75rem;\n  font-family: var(--heading);\n  font-size: 1.25rem;\n  font-weight: 800;\n  line-height: 1.2;\n  text-transform: uppercase;\n}\n.cc-text {\n  margin: 0;\n  font-size: 0.875rem;\n  line-height: 1.6;\n  text-wrap: pretty;\n}\n.cc-policy { margin: 1rem 0 0; font-size: 0.875rem; }\n.cc-link {\n  color: inherit;\n  text-decoration: underline;\n  text-decoration-thickness: 1px;\n  text-underline-offset: 0.25em;\n}\n.cc-link:hover { color: var(--cc-brand); }\n.cc-actions { display: flex; flex-wrap: wrap; gap: 0.75rem; margin-top: 1.25rem; }\n.cc-btn {\n  margin: 0;\n  padding: 0.65rem 1.25rem;\n  border: 1.5px solid var(--cc-line);\n  border-radius: 999px;\n  background: #fff;\n  color: var(--cc-ink);\n  font: 700 0.875rem/1.2 var(--text);\n  text-align: center;\n  cursor: pointer;\n  transition: background-color 150ms ease, border-color 150ms ease;\n}\n.cc-banner .cc-btn { padding: 0.65rem 1.1rem; }\n.cc-btn:hover { background: #f4f5f8; }\n.cc-btn-fill { border-color: var(--cc-brand); background: var(--cc-brand); color: #fff; }\n.cc-btn-fill:hover { border-color: #9c2310; background: #9c2310; }\n.cc-btn:focus-visible, .cc-link:focus-visible { outline: 3px solid var(--cc-ink); outline-offset: 2px; }\n@media (prefers-reduced-motion: no-preference) {\n  .cc-banner { animation: cc-in 240ms ease-out both; }\n}\n@keyframes cc-in { from { opacity: 0; transform: translateY(16px); } }\n\n.cc-dialog {\n  --cc-brand: #bc2c13;\n  --cc-pale: #f3e6e2;\n  --cc-ink: #2d3639;\n  --cc-line: #d5d8e2;\n  box-sizing: border-box;\n  width: min(47rem, calc(100% - 2rem));\n  max-height: calc(100vh - 2rem);\n  max-height: calc(100dvh - 2rem);\n  padding: 0;\n  border: 0;\n  border-radius: 1.5rem;\n  background: #fff;\n  color: var(--cc-ink);\n  font-family: var(--text);\n  box-shadow: 0 20px 60px rgb(0 0 0 / 0.35);\n}\n.cc-dialog:modal { overscroll-behavior: contain; }\n.cc-dialog::backdrop {\n  background: rgb(35 12 8 / 0.62);\n  overflow: hidden;\n  overscroll-behavior: contain;\n}\n/* The card is a column: the heading and the Cookie Policy link stay on top, the buttons stay at the bottom, and only the options scroll. */\n.cc-dialog[open] { display: flex; flex-direction: column; overflow: hidden; }\n.cc-panel { display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; padding: clamp(1.25rem, 4vw, 2.25rem); }\n.cc-head, .cc-policy, .cc-actions { flex: none; }\n.cc-scroll { flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain; margin-inline: -0.5rem; padding-inline: 0.5rem; }\n.cc-actions { padding-block-start: 0.25rem; }\n.cc-head { display: flex; align-items: center; justify-content: space-between; gap: 1rem; }\n.cc-dialog .cc-title {\n  margin: 0;\n  font-family: var(--heading);\n  font-size: clamp(1.375rem, 4.5vw, 1.625rem);\n  font-weight: 700;\n  line-height: 1;\n  text-transform: uppercase;\n}\n.cc-dialog .cc-policy { margin: 1.25rem 0 0; font-size: 0.875rem; }\n.cc-link { color: inherit; text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 0.25em; }\n.cc-link:hover { color: var(--cc-brand); }\n.cc-h3 { margin: 1.75rem 0 1rem; font-size: clamp(1.125rem, 3.5vw, 1.25rem); font-weight: 700; line-height: 1.2; }\n.cc-row {\n  display: grid;\n  grid-template-columns: 3.375rem 1fr;\n  gap: clamp(1rem, 4vw, 2rem);\n  align-items: start;\n  margin: 0 0 1.25rem;\n}\n.cc-copy { display: block; font-size: 0.875rem; line-height: 1.6; text-wrap: pretty; cursor: pointer; }\n.cc-copy strong { font-weight: 700; display:block }\n\n/* The switch: the checkbox itself (role switch), drawn as a track and a knob. */\n.cc-switch {\n  --dir: 1;\n  appearance: none;\n  position: relative;\n  box-sizing: border-box;\n  width: 3.375rem;\n  height: 1.75rem;\n  margin: 0.2rem 0 0;\n  border-radius: 999px;\n  background: var(--cc-ink);\n  cursor: pointer;\n  transition: background-color 150ms ease;\n}\n.cc-switch::before {\n  content: "";\n  position: absolute;\n  inset-block-start: 0.25rem;\n  inset-inline-start: 0.25rem;\n  width: 1.25rem;\n  height: 1.25rem;\n  border-radius: 50%;\n  background: #fff;\n  transition: translate 150ms ease;\n}\n.cc-switch:dir(rtl) { --dir: -1; }\n.cc-switch:checked { background: var(--cc-brand); }\n.cc-switch:checked::before { translate: calc(1.625rem * var(--dir)) 0; }\n.cc-switch:disabled { background: var(--cc-pale); cursor: not-allowed; }\n.cc-switch:focus-visible { outline: 3px solid var(--cc-ink); outline-offset: 3px; }\n\n.cc-dialog .cc-actions { margin-top: 1.5rem; }\n@media (max-height: 44rem) {\n  .cc-panel { padding: 1rem 1.25rem; }\n  .cc-policy,.cc-dialog .cc-policy { margin-top: 0.5rem; }\n  .cc-h3 { margin: 1rem 0 0.625rem; }\n  .cc-row { margin-bottom: 0.875rem; }\n  .cc-actions,.cc-dialog .cc-actions { gap: 0.5rem; margin-top: 0.5rem; }\n  .cc-actions .cc-btn { padding: 0.55rem 1rem; }\n}\n@media print { .cc-dialog { display: none; } }\n.cc-head .cc-btn { padding: 0.35rem 0.95rem; font-size: 0.75rem; }\n@media (prefers-reduced-motion: reduce) {\n  .cc-switch, .cc-switch::before, .cc-btn { transition: none; }\n}\n\n.cc-dialog .cc-title { text-align:start; margin:0; line-height:1.2 }\n.cc-h3 { font-family:var(--text); text-transform:none; top:0 }\n.cc-copy,.cc-btn,.cc-title,.cc-h3 { min-width:0; overflow-wrap:anywhere }\n.cc-dialog .cc-actions { gap:8px }\n.cc-dialog .cc-actions .cc-btn { padding:.65rem 1rem }\n@media (max-width:640px) {\n  .cc-banner,.cc-panel { padding:1rem }\n  .cc-actions,.cc-dialog .cc-actions { gap:.5rem; margin-top:1rem }\n  .cc-actions .cc-btn,.cc-dialog .cc-actions .cc-btn { flex:auto; padding:.65rem .68rem }\n  .cc-policy,.cc-dialog .cc-policy { margin-top:.65rem }\n  .cc-row { gap:.9rem }\n}\n@media (max-height:500px) {\n  .cc-dialog[open] { display:block; overflow-y:auto }\n  .cc-scroll { overflow:visible }\n}\n@media print { .cc-banner,.cc-dialog[open] { display:none } }\n';

  // tools/consent/runtime.mjs
  var config = document.currentScript.dataset;
  var preview = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  var videoSite = config.site === "rozas";
  var consent = createConsent({ document, cookie: { name: preview ? "sr_consent_" + config.site : "sr_consent" } });
  var host = document.createElement("div");
  host.id = "sr-consent";
  var root = host.attachShadow({ mode: "open" });
  var t = riviana_default;
  var themeCss = consent_default.replaceAll(".cc-switch:checked", '.cc-switch[aria-checked="true"]').replace(/([0-9.]+)rem\b/g, (_, n) => Number(n) * 16 + "px");
  var policy = '<p class="cc-policy"><a class="cc-link" href="' + config.policy + '">Privacy policy</a></p>';
  function button(which, fill = false) {
    return '<button type="button" class="cc-btn' + (fill ? " cc-btn-fill" : "") + '" data-cookie="' + which + '">' + t.buttons[which] + "</button>";
  }
  var body = videoSite ? "We use cookies to remember your choices. With your permission, we also load videos from YouTube. You can change your choices at any time in Cookie preferences." : "We use cookies to remember your choices. You can change them at any time in Cookie preferences.";
  root.innerHTML = `<style>${themeCss}
:host{all:initial;--text:Arial,Helvetica,sans-serif;--heading:Arial,Helvetica,sans-serif;font:16px/1.4 var(--text);color:#2d3639;text-align:left;letter-spacing:normal}
[hidden]{display:none!important}
#cookie-status{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
@media print{.cc-banner,.cc-dialog{display:none!important}}
.cc-dialog,.cc-banner{--cc-brand:${config.color};--cc-pale:#a6adb0;isolation:isolate}
.cc-dialog{margin:auto;border-radius:16px;max-width:calc(100vw - 24px)}
.cc-dialog[open] .cc-panel{box-sizing:border-box}
.cc-banner{z-index:2147483600}
.cc-btn-fill:hover{background:var(--cc-brand);filter:brightness(.88)}
.cc-switch{border:0;padding:0;flex-shrink:0}
.cc-head .cc-btn{flex-shrink:0}
.cc-policy,.cc-h3,.cc-title,.cc-text,.cc-copy{letter-spacing:normal;text-transform:none}
.cc-title{font-weight:700}
.cc-banner .cc-actions{gap:8px}
.cc-banner .cc-btn{padding-inline:14px}
@media(max-width:540px){.cc-actions .cc-btn{flex:1 0 auto}.cc-banner{bottom:10px;left:10px;width:calc(100% - 20px);max-height:calc(100dvh - 20px)}}
@media(max-width:368px){.cc-actions .cc-btn{flex:1 0 100%}}
</style><aside hidden aria-label="${t.banner.ariaLabel}" class="cc-banner"><h2 class="cc-title">${t.banner.heading}</h2><p class="cc-text">${body}</p>${policy}<div class="cc-actions">${button("acceptAll", true)}${button("rejectOptional")}${button("managePreferences")}</div></aside><dialog class="cc-dialog" aria-labelledby="sr-title"></dialog><span id="cookie-status" role="status"></span>`;
  document.body.append(host);
  var banner = root.querySelector("aside");
  var dialog = root.querySelector("dialog");
  var options = ["thirdParty", "analytics", "marketing"];
  var descriptions = {
    functional: t.necessary.functionalDescription,
    thirdParty: videoSite ? "Allows embedded YouTube videos to load. YouTube may set cookies when its player is used." : "This site currently has no third-party embeds.",
    analytics: "Analytics cookies are not currently used on this site.",
    marketing: "Marketing cookies are not currently used on this site."
  };
  function open() {
    if (dialog.open) return;
    const values = consent.state().categories;
    const row = (key) => `<div class="cc-row"><button type="button" class="cc-switch" id="sr-${key}" role="switch" aria-checked="${values[key]}" ${key === "functional" ? "disabled" : ""} aria-labelledby="label-${key}" aria-describedby="desc-${key}"></button><label class="cc-copy" for="sr-${key}"><strong id="label-${key}">${(key === "functional" ? t.necessary : t.optional)[key + "Label"]}</strong><span id="desc-${key}">${descriptions[key]}</span></label></div>`;
    dialog.innerHTML = `<div class="cc-panel"><div class="cc-head"><h2 id="sr-title" class="cc-title">${t.dialog.heading}</h2><button type="button" data-cookie="close" class="cc-btn cc-btn-fill" aria-label="${t.dialog.closeLabel}" autofocus>${t.buttons.close}</button></div>${policy}
 <div class="cc-scroll"><h3 class="cc-h3">${t.necessary.heading}</h3>${row("functional")}<h3 class="cc-h3">${t.optional.heading}</h3>${options.map(row).join("")}${consent.gpc() ? '<p class="cc-text">' + t.dialog.gpcNote + "</p>" : ""}</div>
 <div class="cc-actions">${button("save", true)}${button("acceptAll")}${button("rejectOptional")}</div></div>`;
    banner.hidden = true;
    dialog.showModal();
  }
  dialog.addEventListener("close", () => {
    banner.hidden = consent.hasDecision();
  });
  consent.onOpenPreferences(open);
  root.addEventListener("click", (e) => {
    const toggle = e.target.closest('button[role="switch"]');
    if (toggle && !toggle.disabled) {
      toggle.setAttribute("aria-checked", String(toggle.getAttribute("aria-checked") !== "true"));
      return;
    }
    const action = e.target.closest("[data-cookie]")?.dataset.cookie;
    if (!action) return;
    if (action === "managePreferences") return consent.openPreferences();
    if (action === "close") return dialog.close();
    if (action === "save") consent.set(Object.fromEntries(options.map((k) => [k, root.getElementById("sr-" + k).getAttribute("aria-checked") === "true"])), "preferences");
    if (action === "acceptAll") consent.acceptAll();
    if (action === "rejectOptional") consent.rejectOptional();
    if (dialog.open) dialog.close();
    root.getElementById("cookie-status").textContent = t.dialog.saved;
  });
  var footer = document.querySelector("footer#footer,#footer-outer,footer#main-footer,footer.et-l--footer,footer") || document.body;
  var nav = document.createElement("div");
  nav.className = "sr-footer-preferences";
  var prefs = document.createElement("button");
  prefs.type = "button";
  prefs.textContent = t.footer.cookiePreferences;
  prefs.setAttribute("aria-haspopup", "dialog");
  prefs.addEventListener("click", () => consent.openPreferences("footer"));
  nav.append(prefs);
  footer.append(nav);
  var players = [...document.querySelectorAll("[data-sr-youtube]")];
  function showVideos(event) {
    for (const box of players) {
      const id = box.dataset.srYoutube;
      if (!/^[A-Za-z0-9_-]{11}$/.test(id)) continue;
      if (event.state.categories.thirdParty) {
        if (box.querySelector("iframe")) continue;
        const frame = document.createElement("iframe");
        frame.title = box.dataset.title || "YouTube";
        frame.referrerPolicy = "strict-origin-when-cross-origin";
        frame.allowFullscreen = true;
        frame.allow = "accelerometer; autoplay; encrypted-media; picture-in-picture; fullscreen";
        frame.loading = event.source === "embed" ? "eager" : "lazy";
        frame.src = "https://www.youtube-nocookie.com/embed/" + id + "?rel=0" + (event.source === "embed" ? "&autoplay=1" : "");
        box.replaceChildren(frame);
        if (event.source === "embed") frame.focus({ preventScroll: true });
      } else {
        const explanation = document.createElement("p"), btn = document.createElement("button"), note = document.createElement("small");
        explanation.textContent = t.embed.needsConsent.replace("{provider}", "YouTube");
        btn.textContent = t.embed.allowAndPlay;
        btn.type = "button";
        btn.setAttribute("aria-label", t.embed.allowAndPlayLabel.replace("{provider}", "YouTube"));
        btn.addEventListener("click", () => consent.grant("thirdParty", "embed"));
        note.textContent = t.embed.rememberNote;
        box.replaceChildren(explanation, btn, note);
      }
    }
  }
  consent.onChange((event) => {
    banner.hidden = dialog.open || event.state.decided;
    showVideos(event);
  }, { immediate: true });
  window.addEventListener("pageshow", () => consent.refresh());
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) consent.refresh();
  });
})();
