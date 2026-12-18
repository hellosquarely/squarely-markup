/*!
 * SquarelyMarkUp v3.8
 * Live site feedback pins for Squarespace.
 * One script tag in Code Injection > Footer covers every page of the site.
 * Dormant for real visitors. Activates via ?markup=TOKEN, or automatically
 * for a logged in Squarespace admin. Turn off in page, or with ?markup=off
 */
(function () {
  "use strict";

  var S = document.currentScript || (function () {
    var all = document.getElementsByTagName("script");
    return all[all.length - 1];
  })();
  var D = (S && S.dataset) || {};

  /* Config may come from window.SMK (preferred, nothing to misparse)
     or from data- attributes on the script tag. */
  var G = window.SMK || {};

  function log(msg) { try { console.log("[SquarelyMarkUp] " + msg); } catch (e) {} }

  var CFG = {
    url: G.url || D.supabaseUrl || "",
    key: G.key || D.supabaseKey || "",
    site: G.site || D.siteKey || "",
    token: G.token || D.token || "",
    teamToken: G.team || D.teamToken || "",
    table: G.table || D.table || "smk_comments",
    bucket: G.bucket || D.bucket || "smk",
    accent: G.accent || D.accent || "#FFC300",
    accentText: G.accentText || D.accentText || "#12151C",
    sendColor: G.sendColor || D.sendColor || "#0E7C66",
    mobileWidth: parseInt(G.mobileWidth || D.mobileWidth || "390", 10)
  };

  if (!CFG.url || !CFG.key || !CFG.site || !CFG.token) {
    log("config missing. url=" + !!CFG.url + " key=" + !!CFG.key +
        " site=" + JSON.stringify(CFG.site) + " token=" + JSON.stringify(CFG.token) +
        ". Set window.SMK before this script, or fix the data- attributes.");
    return;
  }

  /* Activation. data-mode="both" (default) | "token" | "admin" */
  var MODE = (D.mode || "both").toLowerCase();

  var HOSTS = (D.hosts || "*").split(",")
    .map(function (s) { return s.trim().toLowerCase(); }).filter(Boolean);
  var here = location.hostname.toLowerCase();
  var hostOk = HOSTS.some(function (p) {
    if (p === "*") return true;
    if (p.slice(0, 2) === "*.") {
      var base = p.slice(2);
      return here === base || here.slice(-(base.length + 1)) === "." + base;
    }
    return here === p;
  });
  if (!hostOk) { log("host " + here + " not in allowed list"); return; }

  var QS = new URLSearchParams(location.search);
  var FRAME = QS.get("smkframe") === "1";

  var framed = true;
  try { framed = window.self !== window.top; } catch (e) { framed = true; }
  /* Refuse the Squarespace page editor iframe, but allow our own mobile frame. */
  if (framed && !FRAME && D.allowFrame !== "true" && G.allowFrame !== true) {
    log("running inside an iframe (the Squarespace editor). Add allowFrame:true to override.");
    return;
  }

  var FLAG = "smk:on:" + CFG.site;
  var HIDE = "smk:hide:" + CFG.site;
  var PINS = "smk:pins:" + CFG.site;
  var TEAM = "smk:team:" + CFG.site;
  var MINE = "smk:mine:" + CFG.site;
  var DRAW = "smk:drawer:" + CFG.site;
  var DRAWW = "smk:drawerw";
  var JUMP = "smk:jump:" + CFG.site;
  var EDIT_WINDOW = 10 * 60 * 1000;
  var ls = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
    del: function (k) { try { localStorage.removeItem(k); } catch (e) {} }
  };

  function isAdmin() {
    try {
      var c = window.Static && window.Static.SQUARESPACE_CONTEXT;
      if (c && c.authenticatedAccount) return true;
    } catch (e) {}
    try {
      var cl = document.documentElement.className + " " + (document.body ? document.body.className : "");
      if (/sqs-edit-mode|sqs-is-authenticated|squarespace-authenticated/.test(cl)) return true;
    } catch (e) {}
    return false;
  }

  var q = QS.get("markup");
  if (q === "off") { ls.del(FLAG); ls.del(TEAM); ls.set(HIDE, "1"); return; }

  if (q && CFG.teamToken && q === CFG.teamToken) {
    /* Your own permanent link. Never rotates, works logged in or out. */
    ls.del(HIDE); ls.set(FLAG, "1"); ls.set(TEAM, "1");
  } else if (q && q === CFG.token) {
    ls.del(HIDE); ls.set(FLAG, "1"); ls.del(TEAM);
  } else if (q === "on") {
    ls.del(HIDE); ls.set(FLAG, "1");
  }

  var isTeam = ls.get(TEAM) === "1";
  var byToken = ls.get(FLAG) === "1" && (MODE !== "admin" || isTeam);
  var byAdmin = MODE !== "token" && ls.get(HIDE) !== "1" && isAdmin();
  var ADMIN = isTeam || (byAdmin && !byToken);
  if (!byToken && !byAdmin) {
    log("not active. url token=" + JSON.stringify(q) +
        " | expected client=" + JSON.stringify(CFG.token) +
        " team=" + JSON.stringify(CFG.teamToken) +
        " | stored=" + JSON.stringify(ls.get(FLAG)) +
        " hidden=" + JSON.stringify(ls.get(HIDE)));
    return;
  }
  log("active" + (ADMIN ? " (admin)" : "") + " on " + location.pathname);

  /* Mobile preview: the outer page becomes a shell holding the real page in a
     narrow same origin iframe, so the site's own media queries actually fire. */
  if (QS.get("smkview") === "mobile" && !framed) {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mobileShell);
    else mobileShell();
    return;
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();

  /* ---------------- data ---------------- */
  function api(method, qs, body) {
    var opts = {
      method: method,
      headers: {
        apikey: CFG.key,
        Authorization: "Bearer " + CFG.key,
        "Content-Type": "application/json",
        Prefer: method === "POST" ? "return=representation" : "return=minimal"
      }
    };
    if (body) opts.body = JSON.stringify(body);
    return fetch(CFG.url + "/rest/v1/" + CFG.table + (qs || ""), opts).then(function (r) {
      if (!r.ok) throw new Error(r.status + " " + r.statusText);
      return r.status === 204 ? null : r.json();
    });
  }

  function upload(file) {
    var bits = (file.name || "file").split(".");
    var ext = bits.length > 1 ? bits.pop().toLowerCase().replace(/[^a-z0-9]/g, "") : "bin";
    var path = CFG.site + "/" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7) + "." + ext;
    return fetch(CFG.url + "/storage/v1/object/" + CFG.bucket + "/" + path, {
      method: "POST",
      headers: {
        apikey: CFG.key,
        Authorization: "Bearer " + CFG.key,
        "Content-Type": file.type || "application/octet-stream",
        "x-upsert": "true"
      },
      body: file
    }).then(function (r) {
      if (!r.ok) throw new Error("upload " + r.status);
      return {
        url: CFG.url + "/storage/v1/object/public/" + CFG.bucket + "/" + path,
        name: (file.name || "file").slice(0, 90),
        type: file.type || "",
        size: file.size
      };
    });
  }

  var PATH = location.pathname.replace(/\/+$/, "") || "/";
  var MAXFILE = 15 * 1024 * 1024;
  var items = [], allItems = [], pinning = false, staged = [], scope = FRAME ? "mobile" : "global";
  var listScope = "page", listFilter = "open";
  var host, root, layer, fab, count, sheet, popover, banner;

  /* ---------------- mobile shell ---------------- */
  function mobileShell() {
    var w = CFG.mobileWidth;
    document.documentElement.style.overflow = "hidden";
    var h = document.createElement("div");
    h.id = "smk-mobile";
    h.style.cssText = "position:fixed;inset:0;z-index:2147483600;background:#12151C;display:flex;flex-direction:column";
    h.innerHTML =
      '<div style="display:flex;align-items:center;gap:8px;padding:9px 12px;color:#fff;' +
        'font:650 13px -apple-system,BlinkMacSystemFont,sans-serif;flex:0 0 auto">' +
        '<span style="font:700 10px ui-monospace,monospace;letter-spacing:.08em;color:#FFC300">MOBILE PREVIEW</span>' +
        '<span style="flex:1"></span>' +
        '<button id="smkx" style="background:#FFC300;color:#12151C;border:none;border-radius:16px;' +
          'padding:7px 13px;font:650 13px inherit;cursor:pointer">Exit</button></div>' +
      '<div style="flex:1 1 auto;display:flex;justify-content:center;overflow:hidden;padding-bottom:10px">' +
        '<iframe id="smkf" style="width:' + w + 'px;max-width:100%;height:100%;border:none;' +
          'background:#fff;border-radius:10px;box-shadow:0 10px 40px rgba(0,0,0,.5)"></iframe></div>' +
'';
    document.body.appendChild(h);
    var f = h.querySelector("#smkf");
    f.src = location.pathname + "?smkframe=1";
    h.querySelector("#smkx").onclick = function () { location.href = location.pathname; };

  }

  /* ---------------- anchoring ---------------- */
  function selectorFor(el) {
    if (!el || el === document.body || el.nodeType !== 1) return "body";
    var parts = [], n = el, depth = 0;
    while (n && n.nodeType === 1 && depth < 8) {
      if (n.dataset && n.dataset.blockId) { parts.unshift('[data-block-id="' + n.dataset.blockId + '"]'); break; }
      if (n.dataset && n.dataset.sectionId) { parts.unshift('[data-section-id="' + n.dataset.sectionId + '"]'); break; }
      if (n.id && !/^\d/.test(n.id) && document.querySelectorAll("#" + cssEsc(n.id)).length === 1) {
        parts.unshift("#" + cssEsc(n.id)); break;
      }
      var p = n.parentElement;
      if (!p || p === document.documentElement) { parts.unshift(n.tagName.toLowerCase()); break; }
      parts.unshift(n.tagName.toLowerCase() + ":nth-child(" + (Array.prototype.indexOf.call(p.children, n) + 1) + ")");
      n = p; depth++;
    }
    return parts.join(" > ");
  }
  function cssEsc(s) { return window.CSS && CSS.escape ? CSS.escape(s) : s.replace(/[^a-zA-Z0-9_-]/g, "\\$&"); }
  function docHeight() { return Math.max(document.body.scrollHeight, document.documentElement.scrollHeight); }

  function docPos(c) {
    var el = null;
    try { el = c.selector ? document.querySelector(c.selector) : null; } catch (e) {}
    if (el) {
      var r = el.getBoundingClientRect();
      if (r.width || r.height) {
        return { x: r.left + window.scrollX + r.width * (c.rx || 0),
                 y: r.top + window.scrollY + r.height * (c.ry || 0) };
      }
    }
    return { x: (c.dx || 0) * document.documentElement.scrollWidth,
             y: (c.dy || 0) * docHeight() };
  }

  /* ---------------- boot ---------------- */
  function boot() {
    host = document.createElement("div");
    host.id = "smk-host";
    host.style.cssText = "position:absolute;top:0;left:0;width:0;height:0;z-index:2147483000";
    document.body.appendChild(host);
    root = host.attachShadow ? host.attachShadow({ mode: "open" }) : host;
    root.innerHTML = css() + shell();

    layer = root.getElementById("layer");
    fab = root.getElementById("fab");
    count = root.getElementById("count");
    sheet = root.getElementById("sheet");
    popover = root.getElementById("pop");
    banner = root.getElementById("banner");

    fab.addEventListener("click", function () { setPinning(!pinning); });
    root.getElementById("listBtn").addEventListener("click", toggleSheet);
    root.getElementById("closeSheet").addEventListener("click", function () { openDrawer(false); });
    setDrawerWidth(parseInt(ls.get(DRAWW) || "380", 10));
    wireGrip();
    if (ls.get(DRAW) === "1") openDrawer(true, false);
    root.getElementById("quit").addEventListener("click", function () {
      ls.del(FLAG); ls.del(TEAM); ls.set(HIDE, "1");
      (FRAME ? window.top : window).location.href = location.pathname;
    });
    root.getElementById("eye").addEventListener("click", function () {
      setPins(ls.get(PINS) === "0");
    });
    setPins(ls.get(PINS) !== "0");
    root.getElementById("mob").addEventListener("click", function () {
      if (FRAME) window.top.location.href = location.pathname;
      else location.href = location.pathname + "?smkview=mobile";
    });
    if (ADMIN) sheet.classList.add("admin");
    var lb = root.getElementById("lnk");
    if (ADMIN) lb.addEventListener("click", toggleLinks);
    else lb.style.display = "none";
    root.getElementById("send").textContent = sendLabel();
    root.getElementById("send").addEventListener("click", submitAll);
    root.getElementById("tabs").addEventListener("click", function (e) {
      var b = e.target.closest("button");
      if (!b) return;
      if (b.dataset.sc2) { listScope = b.dataset.sc2; markActive(); if (listScope === "site") pullAll(true); }
      if (b.dataset.fl) listFilter = b.dataset.fl;
      drawList();
    });
    if (FRAME) root.getElementById("mob").textContent = "Exit mobile";

    document.addEventListener("click", onDocClick, true);
    document.addEventListener("click", function (e) {
      if (pinning || popover.style.display !== "block") return;
      var t = e.target;
      if (t && t.closest && t.closest("#smk-host")) return;
      hidePop();
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") { setPinning(false); hidePop(); }
    });
    window.addEventListener("resize", place);
    window.addEventListener("load", place);
    setInterval(place, 1200);
    /* v3.8 egress guard: poll at most once a minute, only while the tab is
       visible and the reviewer has interacted in the last 10 minutes.
       Forgotten tabs go quiet instead of polling Supabase overnight. */
    ["pointerdown", "keydown", "scroll", "touchstart"].forEach(function (ev) {
      window.addEventListener(ev, markActive, { passive: true });
    });
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) { markActive(); pull(); }
    });
    window.addEventListener("focus", function () { markActive(); pull(); });
    setInterval(function () {
      if (document.hidden) return;
      if (Date.now() - lastActive > 10 * 60 * 1000) return;
      pull();
    }, 60000);
    try { drawList(); } catch (e) { panelError("panel: " + e.message); }
    pull();
  }

  function panelError(msg) {
    log("ERROR " + msg);
    var box = root && root.getElementById("rows");
    if (box) box.innerHTML = '<div class="none" style="color:#C62B2B;text-align:left">' +
      esc(msg) + '</div>';
  }

  var lastActive = Date.now(), lastPullAll = 0;
  function markActive() { lastActive = Date.now(); }

  function pull() {
    api("GET", "?site_key=eq." + encodeURIComponent(CFG.site) +
                "&path=eq." + encodeURIComponent(PATH) + "&order=created_at.asc")
      .then(function (rows) {
        items = rows || [];
        try { draw(); } catch (e) { panelError("draw: " + e.message); }
        var j = ls.get(JUMP);
        if (j) {
          ls.del(JUMP);
          for (var k = 0; k < items.length; k++) {
            if (String(items[k].id) === String(j)) {
              (function (idx) {
                setTimeout(function () {
                  var p = docPos(items[idx]);
                  window.scrollTo({ top: Math.max(0, p.y - window.innerHeight / 2), behavior: "smooth" });
                  setTimeout(function () { openPin(idx); }, 500);
                }, 400);
              })(k);
              break;
            }
          }
        }
      })
      .catch(function (e) { panelError("load: " + e.message); toast("Cannot reach the comment store."); });
    pullAll();
  }

  function pullAll(force) {
    /* Whole-site list is the heavy query (body + body_html for every page).
       Only refetch it when the reviewer is viewing Whole site, or every
       5 minutes to keep the waiting-on-you badge roughly current. */
    if (!force && listScope !== "site" && Date.now() - lastPullAll < 5 * 60 * 1000) return;
    lastPullAll = Date.now();
    api("GET", "?site_key=eq." + encodeURIComponent(CFG.site) +
                "&select=id,path,url,page_title,body,body_html,status,replies,dy" +
                "&order=path.asc,dy.asc")
      .then(function (rows) {
        allItems = rows || [];
        try { drawList(); badge(); } catch (e) { panelError("list: " + e.message); }
      })
      .catch(function (e) { panelError("site load: " + e.message); });
  }

  function badge() {
    var n = allItems.filter(needsYou).length;
    var el = root.getElementById("needs");
    if (!el) return;
    el.textContent = n;
    el.style.display = n ? "grid" : "none";
  }

  /* ---------------- pinning ---------------- */
  function setPins(on) {
    ls.set(PINS, on ? "1" : "0");
    if (layer) layer.style.display = on ? "block" : "none";
    var b = root.getElementById("eye");
    if (b) { b.textContent = on ? "Hide pins" : "Show pins"; b.classList.toggle("off", !on); }
    if (!on) hidePop();
  }

  function setPinning(on) {
    pinning = on;
    document.documentElement.style.cursor = on ? "crosshair" : "";
    fab.classList.toggle("on", on);
    fab.textContent = on ? "Cancel" : "Add comment";
    banner.style.display = on ? "block" : "none";
    if (on) { openDrawer(false, false); hidePop(); }
    else restoreDrawer();
  }

  function onDocClick(e) {
    if (!pinning) return;
    if (e.target && e.target.id === "smk-host") return;
    if (e.target && e.target.closest && e.target.closest("#smk-host")) return;
    e.preventDefault(); e.stopPropagation();
    setPinning(false);

    var el = e.target, r = el.getBoundingClientRect();
    staged = [];
    scope = FRAME ? "mobile" : "global";
    var draft = {
      site_key: CFG.site,
      path: PATH,
      url: location.href.split("?")[0],
      page_title: (document.title || "").slice(0, 120),
      selector: selectorFor(el),
      rx: r.width ? (e.clientX - r.left) / r.width : 0.5,
      ry: r.height ? (e.clientY - r.top) / r.height : 0.5,
      dx: (e.clientX + window.scrollX) / document.documentElement.scrollWidth,
      dy: (e.clientY + window.scrollY) / docHeight(),
      vw: window.innerWidth,
      viewport: window.innerWidth < 768 ? "mobile" : "desktop",
      ua: navigator.userAgent.slice(0, 200),
      author: ADMIN ? "Squarely" : "Client",
      body: "", status: "open", replies: [], attachments: [], scope: scope
    };
    compose(draft, e.clientX + window.scrollX, e.clientY + window.scrollY);
  }

  function scopeBar() {
    return '<div class="sc">' + ["global", "desktop", "mobile"].map(function (v) {
      return '<button data-sc="' + v + '"' + (v === scope ? ' class="on"' : '') + '>' +
             (v === "global" ? "All devices" : v === "desktop" ? "Desktop" : "Mobile") + '</button>';
    }).join("") + '</div>';
  }

  function compose(draft, x, y) {
    showPop(x, y,
      '<div class="ph">New comment</div>' +
      '<div class="tb">' +
        '<button data-cmd="bold" title="Bold"><b>B</b></button>' +
        '<button data-cmd="italic" title="Italic"><i>I</i></button>' +
        '<button data-cmd="underline" title="Underline"><u>U</u></button>' +
        '<button data-cmd="insertUnorderedList" title="List">&#8226;</button>' +
        '<button data-cmd="link" title="Link">&#128279;</button>' +
        '<button data-cmd="removeFormat" title="Clear">&#10005;</button>' +
      '</div>' +
      '<div id="pt" class="rte" contenteditable="true" data-ph="What needs to change here?"></div>' +
      scopeBar() +
      '<div class="att" id="att"></div>' +
      '<button class="attbtn" id="pf">Attach image or file</button>' +
      '<input type="file" id="pfi" multiple style="display:none">' +
      '<div class="pr"><button id="pc" class="ghost">Cancel</button>' +
      '<button id="ps" class="solid">Add comment</button></div>');

    setTimeout(function () { var t = root.getElementById("pt"); if (t) t.focus(); }, 40);
    wireScope();
    wireToolbar();

    var fi = root.getElementById("pfi");
    root.getElementById("pf").onclick = function () { fi.click(); };
    fi.onchange = function () {
      Array.prototype.forEach.call(fi.files, function (f) {
        if (f.size > MAXFILE) { toast(f.name + " is over 15MB"); return; }
        staged.push(f);
      });
      fi.value = "";
      drawStaged();
    };

    root.getElementById("pc").onclick = function () { staged = []; hidePop(); };
    root.getElementById("ps").onclick = function () {
      var ed = root.getElementById("pt");
      var html = clean(ed.innerHTML);
      var txt = plain(html);
      if (!txt && !staged.length) return;
      draft.body = txt || "(see attachment)";
      draft.body_html = txt ? html : "";
      draft.scope = scope;
      var btn = root.getElementById("ps");
      btn.disabled = true;
      btn.textContent = staged.length ? "Uploading..." : "Saving...";

      Promise.all(staged.map(upload)).then(function (files) {
        draft.attachments = files;
        return api("POST", "", draft);
      }).then(function (rows) {
        var saved = rows && rows[0] ? rows[0] : draft;
        if (saved && saved.id) rememberOwn(saved.id);
        items.push(saved);
        staged = []; hidePop(); setPins(true); draw(); toast("Comment added");
      }).catch(function (e) {
        btn.disabled = false; btn.textContent = "Add comment";
        toast("Could not save: " + e.message);
      });
    };
  }

  function wireToolbar() {
    Array.prototype.forEach.call(root.querySelectorAll("[data-cmd]"), function (b) {
      b.onmousedown = function (e) { e.preventDefault(); };
      b.onclick = function (e) {
        e.preventDefault();
        var ed = root.getElementById("pt");
        if (ed) ed.focus();
        if (b.dataset.cmd === "link") {
          var u = window.prompt("Link address", "https://");
          if (u) document.execCommand("createLink", false, u);
          return;
        }
        document.execCommand(b.dataset.cmd, false, null);
      };
    });
  }

  function wireScope() {
    Array.prototype.forEach.call(root.querySelectorAll("[data-sc]"), function (b) {
      b.onclick = function () {
        scope = b.dataset.sc;
        Array.prototype.forEach.call(root.querySelectorAll("[data-sc]"), function (x) { x.classList.remove("on"); });
        b.classList.add("on");
      };
    });
  }

  function drawStaged() {
    var box = root.getElementById("att");
    if (!box) return;
    box.innerHTML = staged.map(function (f, i) {
      return '<span class="chip2">' + esc(f.name.slice(0, 22)) + '<button data-x="' + i + '">&times;</button></span>';
    }).join("");
    Array.prototype.forEach.call(box.querySelectorAll("[data-x]"), function (b) {
      b.onclick = function () { staged.splice(+b.dataset.x, 1); drawStaged(); };
    });
  }

  /* ---------------- render ---------------- */
  function draw() {
    layer.innerHTML = "";
    if (!Array.isArray(items)) items = [];
    items.forEach(function (c, i) {
      var p = document.createElement("button");
      var wait = needsYou(c), theirs = withThem(c);
      p.className = "pin" + (c.status === "done" ? " done" : wait ? " wait" : theirs ? " theirs" : "") +
                    (c.scope === "mobile" ? " m" : c.scope === "desktop" ? " d" : "");
      if (c.status === "done") p.innerHTML = TICK;
      else if (wait || theirs) p.innerHTML = (i + 1) + '<span class="rc">' + replyCount(c) + '</span>';
      else p.textContent = i + 1;
      p.title = c.status === "done" ? "Resolved"
              : wait ? "Waiting on you, " + replyCount(c) + " repl" + (replyCount(c) > 1 ? "ies" : "y")
              : theirs ? (ADMIN ? "Replied, waiting on the client" : "Replied, waiting on Squarely")
              : "Open, no reply yet";
      p.onclick = function (ev) { ev.stopPropagation(); openPin(i); };
      p.onmouseenter = function () { if (popover.style.display !== "block") highlight(c); };
      p.onmouseleave = function () { if (popover.style.display !== "block") clearHighlight(); };
      layer.appendChild(p);
    });
    place();
    var open = items.filter(function (c) { return c.status !== "done"; }).length;
    count.textContent = open;
    count.style.display = open ? "grid" : "none";
    try { drawList(); } catch (e) { panelError("list: " + e.message); }
    var pending = ADMIN
      ? items.filter(function (c) {
          if (c.notified_at) return false;
          if (c.status === "done") return true;
          return (c.replies || []).some(function (r) { return /squarely/i.test(r.author || ""); });
        }).length
      : items.filter(function (c) { return !c.submitted_at; }).length;
    var sb = root.getElementById("send");
    if (sb && !sb.disabled) sb.style.display = pending ? "flex" : "none";
  }

  function place() {
    if (!layer) return;
    if (linkMode) drawLinks();
    for (var i = 0; i < layer.children.length; i++) {
      var el = layer.children[i], c = items[i];
      if (!c) continue;
      var p = docPos(c);
      el.style.left = p.x + "px";
      el.style.top = p.y + "px";
    }
  }

  function lastReply(c) {
    var r = c.replies || [];
    return r.length ? r[r.length - 1] : null;
  }
  /* Waiting on whoever is looking: still open, and the last word came from
     the other side. The client sees it when Squarely replied last, and
     Squarely sees it when the client replied last. */
  function needsYou(c) {
    if (c.status === "done") return false;
    var r = lastReply(c);
    if (!r) return false;
    var fromUs = /squarely/i.test(r.author || "");
    return ADMIN ? !fromUs : fromUs;
  }
  function replyCount(c) { return (c.replies || []).length; }
  /* Open, replied to, but the ball is in the other person's court. */
  function withThem(c) {
    if (c.status === "done") return false;
    var r = lastReply(c);
    if (!r) return false;
    return !needsYou(c);
  }

  function scopeLabel(s) { return s === "mobile" ? "Mobile" : s === "desktop" ? "Desktop" : "All devices"; }

  function attHtml(list) {
    return (list || []).map(function (a) {
      if (/^image\//.test(a.type || "")) {
        return '<a class="thumb" href="' + esc(a.url) + '" target="_blank" rel="noopener">' +
               '<img src="' + esc(a.url) + '" alt=""></a>';
      }
      return '<a class="file" href="' + esc(a.url) + '" target="_blank" rel="noopener">' + esc(a.name) + '</a>';
    }).join("");
  }

  function openPin(i) {
    var c = items[i], p = docPos(c);
    highlight(c);
    var reps = (c.replies || []).map(function (r) {
      var mine = /squarely/i.test(r.author || "");
      return '<div class="rep' + (mine ? " me" : "") + '"><b>' + esc(r.author) + '</b> ' + esc(r.text) + '</div>';
    }).join("");
    showPop(p.x, p.y,
      '<div class="ph"><span class="tag' + (c.status === "done" ? " done" : "") + '">' +
        (c.status === "done" ? TICK : (i + 1)) + '</span> ' +
        esc(c.author) + (c.round ? ' <span class="rnd">Round ' + c.round + '</span>' : '') +
        '<span class="scp">' + scopeLabel(c.scope) + '</span></div>' +
      '<div class="pb">' + bodyHtml(c) + '</div>' +
      (c.attachments && c.attachments.length ? '<div class="atts">' + attHtml(c.attachments) + '</div>' : '') +
      (c.status === "done" ? '<div class="dn">Done' + (c.resolved_by ? " by " + esc(c.resolved_by) : "") + '</div>' : '') +
      reps +
      (canEdit(c) ? '<button id="pe" class="editlink">Edit this comment (' + minsLeft(c) + ' min left)</button>' : '') +
      '<textarea id="pr" placeholder="Reply"></textarea>' +
      '<div class="pr">' +
      (ADMIN
        ? '<button id="pd" class="ghost danger">Delete</button>' +
          '<button id="pk" class="ghost">' + (c.status === "done" ? "Reopen" : "Resolve") + '</button>'
        : '') +
      '<button id="pp" class="solid">Reply</button></div>');

    if (ADMIN) {
    root.getElementById("pk").onclick = function () {
      var on = c.status !== "done";
      var patch = on
        ? { status: "done", resolved_at: new Date().toISOString(),
            resolved_by: ADMIN ? "Squarely" : "Client", notified_at: null }
        : { status: "open", resolved_at: null, resolved_by: null, notified_at: null };
      api("PATCH", "?id=eq." + c.id, patch).then(function () {
        c.status = patch.status; c.resolved_by = patch.resolved_by;
        hidePop(); draw();
      });
    };
    root.getElementById("pd").onclick = function () {
      api("DELETE", "?id=eq." + c.id).then(function () {
        items = items.filter(function (x) { return x.id !== c.id; });
        hidePop(); draw();
      });
    };
    }
    if (canEdit(c)) {
      root.getElementById("pe").onclick = function () { editComment(c, p); };
    }
    root.getElementById("pp").onclick = function () {
      var txt = root.getElementById("pr").value.trim();
      if (!txt) return;
      var reps2 = (c.replies || []).concat([{ author: ADMIN ? "Squarely" : "Client", text: txt, at: Date.now() }]);
      var patch = { replies: reps2 };
      if (ADMIN) patch.notified_at = null;
      api("PATCH", "?id=eq." + c.id, patch).then(function () {
        c.replies = reps2; if (ADMIN) c.notified_at = null;
        hidePop(); draw(); toast("Reply posted");
      });
    };
  }

  function editComment(c, p) {
    showPop(p.x, p.y,
      '<div class="ph">Edit your comment</div>' +
      '<div class="tb">' +
        '<button data-cmd="bold" title="Bold"><b>B</b></button>' +
        '<button data-cmd="italic" title="Italic"><i>I</i></button>' +
        '<button data-cmd="underline" title="Underline"><u>U</u></button>' +
        '<button data-cmd="insertUnorderedList" title="List">&#8226;</button>' +
        '<button data-cmd="link" title="Link">&#128279;</button>' +
        '<button data-cmd="removeFormat" title="Clear">&#10005;</button>' +
      '</div>' +
      '<div id="pt" class="rte" contenteditable="true"></div>' +
      '<div class="pr"><button id="ec" class="ghost">Cancel</button>' +
      '<button id="es" class="solid">Save changes</button></div>');

    var ed = root.getElementById("pt");
    ed.innerHTML = bodyHtml(c);
    wireToolbar();
    setTimeout(function () { ed.focus(); }, 40);

    root.getElementById("ec").onclick = hidePop;
    root.getElementById("es").onclick = function () {
      if (!canEdit(c)) { toast("The edit window has closed."); hidePop(); return; }
      var html = clean(ed.innerHTML);
      var txt = plain(html);
      if (!txt) { toast("The comment cannot be empty."); return; }
      var b = root.getElementById("es");
      b.disabled = true; b.textContent = "Saving...";
      api("PATCH", "?id=eq." + c.id, {
        body: txt, body_html: html, edited_at: new Date().toISOString()
      }).then(function () {
        c.body = txt; c.body_html = html; c.edited_at = new Date().toISOString();
        hidePop(); draw(); toast("Comment updated");
      }).catch(function (e) {
        b.disabled = false; b.textContent = "Save changes";
        toast("Could not save: " + e.message);
      });
    };
  }

  function drawList() {
    var box = root.getElementById("rows");
    var tabs = root.getElementById("tabs");
    if (!box || !tabs) return;

    var source = listScope === "site" ? allItems : items;
    var n = {
      all:    source.length,
      open:   source.filter(function (c) { return c.status !== "done"; }).length,
      needs:  source.filter(needsYou).length,
      theirs: source.filter(withThem).length,
      done:   source.filter(function (c) { return c.status === "done"; }).length
    };

    function chip(key, label, cls) {
      return '<button data-fl="' + key + '" class="flt ' + (cls || "") +
             (listFilter === key ? " on" : "") + '">' + label +
             '<span class="cnt">' + n[key] + '</span></button>';
    }

    tabs.innerHTML =
      '<div class="seg2">' +
        '<button data-sc2="page" class="' + (listScope === "page" ? "on" : "") + '">This page</button>' +
        '<button data-sc2="site" class="' + (listScope === "site" ? "on" : "") + '">Whole site</button>' +
      '</div>' +
      '<div class="flts">' +
        chip("open", "Open") +
        chip("needs", "Waiting on you", "red") +
        chip("theirs", ADMIN ? "With client" : "With Squarely") +
        chip("done", "Done") +
        chip("all", "All") +
      '</div>';

    var list = source.filter(function (c) {
      if (listFilter === "all") return true;
      if (listFilter === "needs") return needsYou(c);
      if (listFilter === "theirs") return withThem(c);
      if (listFilter === "done") return c.status === "done";
      return c.status !== "done";
    });

    if (!list.length) {
      var msg = listFilter === "theirs" ? (ADMIN ? "Nothing is with the client." : "Nothing is with Squarely.")
        : listFilter === "needs" ? "Nothing is waiting on you."
        : listFilter === "done" ? "Nothing resolved yet."
        : listScope === "site" ? "No comments on this site yet."
        : "Nothing on this page. Try Whole site.";
      box.innerHTML = '<div class="none">' + msg + '</div>';
      return;
    }

    function rowHtml(c) {
      var i = items.indexOf(c);
      var num = i >= 0 ? (i + 1) : "";
      var wait = needsYou(c);
      var r = lastReply(c);
      var here = c.path === PATH;
      return '<div class="row' + (c.status === "done" ? " done" : "") +
             (here ? "" : " away") + '" data-id="' + c.id + '">' +
        '<span class="tag' + (c.status === "done" ? " done" : "") + '">' +
          (c.status === "done" ? TICK : (num || "&bull;")) + '</span>' +
        '<div style="flex:1">' +
          (wait ? '<span class="wait">Waiting on you</span>' : '') +
          '<div class="rb">' + bodyHtml(c) + '</div>' +
          (wait && r ? '<div class="lastrep"><b>Squarely:</b> ' + esc(r.text) + '</div>' : '') +
        '</div>' + (here ? '' : '<span class="go2" title="On another page">&#8599;</span>') + '</div>';
    }

    if (listScope === "site") {
      /* Group by page so a long site-wide list stays readable. */
      var order = [], byPage = {};
      list.forEach(function (c) {
        var k = c.path || "/";
        if (!byPage[k]) { byPage[k] = []; order.push(k); }
        byPage[k].push(c);
      });
      order.sort(function (a, b) {
        if (a === PATH) return -1;
        if (b === PATH) return 1;
        if (a === "/") return -1;
        if (b === "/") return 1;
        return a.localeCompare(b);
      });
      box.innerHTML = order.map(function (k) {
        var g = byPage[k];
        return '<div class="pgh' + (k === PATH ? " now" : "") + '">' +
            esc(g[0].page_title || k) +
            (k === PATH ? '<span class="hre">this page</span>' : '') +
            '<span style="flex:1"></span><span class="pgn">' + g.length + '</span>' +
          '</div>' + g.map(rowHtml).join("");
      }).join("");
    } else {
      box.innerHTML = list.map(rowHtml).join("");
    }

    Array.prototype.forEach.call(box.querySelectorAll(".row"), function (row) {
      row.onclick = function () {
        var id = row.dataset.id, i = -1;
        for (var k = 0; k < items.length; k++) if (String(items[k].id) === String(id)) i = k;
        if (i === -1) {
          var c = allItems.filter(function (x) { return String(x.id) === String(id); })[0];
          if (c && c.url) { ls.set(JUMP, String(c.id)); location.href = c.url; }
          return;
        }
        var p = docPos(items[i]);
        if (window.innerWidth <= 640) openDrawer(false, false);
        window.scrollTo({ top: Math.max(0, p.y - window.innerHeight / 2), behavior: "smooth" });
        setTimeout(function () { openPin(i); }, 420);
      };
    });
  }

  /* Client link sends their comments to Squarely.
     Team link sends the resolved items back to the client instead. */
  function sendLabel() { return ADMIN ? "Notify client" : "Send"; }

  function submitAll() {
    var b = root.getElementById("send");
    if (b.disabled) return;
    if (ADMIN && !window.confirm("Email the client about the items you have resolved on this site?")) return;
    b.disabled = true; b.textContent = "Sending...";
    fetch(CFG.url + "/functions/v1/" + (ADMIN ? "smk-client-notify" : "smk-notify"), {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + CFG.key, apikey: CFG.key },
      body: JSON.stringify({ site_key: CFG.site })
    }).then(function (r) { return r.json(); }).then(function (d) {
      if (d.error) throw new Error(d.error);
      if (ADMIN) {
        b.textContent = d.sent ? "Client notified" : "Nothing new";
        toast(d.sent ? "Client emailed about " + d.sent + " resolved item" + (d.sent > 1 ? "s" : "") + "."
                     : "Nothing newly resolved to tell them about.");
      } else {
        b.textContent = d.sent ? "Sent" : "Nothing new";
        toast(d.sent ? "Sent to Squarely. " + d.sent + " comment" + (d.sent > 1 ? "s" : "") + "."
                     : "Everything has already been sent.");
      }
      setTimeout(function () { b.disabled = false; b.textContent = sendLabel(); pull(); }, 5000);
    }).catch(function (e) {
      b.disabled = false; b.textContent = sendLabel();
      toast("Could not send: " + e.message);
    });
  }

  /* ---------------- link audit ---------------- */
  var linkMode = false, linkRows = [], linkStatus = {};

  function linkProblem(a) {
    var href = a.getAttribute("href");
    if (href === null || href.trim() === "") return "No link set";
    var h = href.trim();
    if (h === "#") return "Empty anchor";
    if (/^javascript:\s*(void\(0\)|;)?$/i.test(h)) return "Dead link";
    if (/^https?:\/\/$/i.test(h)) return "Incomplete URL";
    return null;
  }

  function linkKind(a) {
    var h = (a.getAttribute("href") || "").trim();
    if (/^mailto:/i.test(h)) return "email";
    if (/^tel:/i.test(h)) return "phone";
    if (/^#/.test(h)) return "anchor";
    try {
      var u = new URL(h, location.href);
      return u.host === location.host ? "internal" : "external";
    } catch (e) { return "other"; }
  }

  /* Skip anything hidden, and skip huge wrapper links that would draw a box
     around half the page. */
  function usableLink(a, r) {
    if (a.closest("#smk-host")) return false;
    if (!r.width || !r.height) return false;
    if (a.getAttribute("aria-hidden") === "true") return false;
    var cs = window.getComputedStyle(a);
    if (cs.visibility === "hidden" || cs.display === "none" || parseFloat(cs.opacity) < 0.05) return false;
    if (!a.offsetParent && cs.position !== "fixed") return false;
    if (r.width > window.innerWidth * 0.92 && r.height > 260) return false;
    return true;
  }

  var CHROME_SEL = 'header, nav, footer, [role="banner"], [role="contentinfo"], ' +
    '.Header, .Footer, #header, #footer, .header, .footer, .header-nav, .Mobile-bar, ' +
    '.Mobile-overlay, .sqs-announcement-bar, .preFooter, .sqs-slide-container';

  function isChrome(a) {
    try { return !!a.closest(CHROME_SEL); } catch (e) { return false; }
  }

  function scanLinks() {
    linkRows = [];
    var seen = [];
    Array.prototype.forEach.call(document.querySelectorAll("a"), function (a) {
      var r = a.getBoundingClientRect();
      if (!usableLink(a, r)) return;
      var h = (a.getAttribute("href") || "").trim();
      var row = {
        el: a,
        href: h,
        label: (a.textContent || "").replace(/\s+/g, " ").trim().slice(0, 70) ||
               (a.querySelector("img") ? "(image link)" : "(no text)"),
        newTab: a.getAttribute("target") === "_blank",
        kind: linkKind(a),
        problem: linkProblem(a),
        chrome: isChrome(a)
      };
      linkRows.push(row);
      if (row.kind === "internal" && !row.problem) {
        try {
          var abs = new URL(h, location.href).href.split("#")[0];
          if (seen.indexOf(abs) === -1) seen.push(abs);
          row.abs = abs;
        } catch (e) {}
      }
    });
    checkInternal(seen.slice(0, 60));
  }

  function checkInternal(urls) {
    urls.forEach(function (u) {
      if (linkStatus[u] !== undefined) return;
      linkStatus[u] = "checking";
      fetch(u, { method: "GET", redirect: "follow" })
        .then(function (r) { linkStatus[u] = r.ok ? "ok" : r.status; })
        .catch(function () { linkStatus[u] = "fail"; })
        .then(function () { if (linkMode) { drawLinks(); drawLinkPanel(); } });
    });
  }

  function isBad(row) {
    return !!(row.problem || (row.abs && typeof linkStatus[row.abs] === "number"));
  }

  function drawLinks() {
    var old = root.getElementById("linklayer");
    if (old) old.remove();
    if (!linkMode) return;

    var wrap = document.createElement("div");
    wrap.id = "linklayer";

    linkRows.forEach(function (row, i) {
      var r = row.el.getBoundingClientRect();
      if (!r.width && !r.height) return;
      var bad = isBad(row);

      var o = document.createElement("div");
      o.className = "lo" + (bad ? " bad" : row.kind === "external" ? " ext" : "");
      o.style.left = (r.left + window.scrollX) + "px";
      o.style.top = (r.top + window.scrollY) + "px";
      o.style.width = r.width + "px";
      o.style.height = r.height + "px";
      wrap.appendChild(o);

      var cls = bad ? " bad" : row.kind === "external" ? " ext" : "";
      var tip = row.label + "\n" + (row.href || "(no link)") +
                (row.newTab ? "\nOpens in a new tab" : "\nOpens in the same tab");

      if (row.chrome) {
        var n = document.createElement("button");
        n.className = "ln" + cls;
        n.textContent = i + 1;
        n.style.left = (r.left + window.scrollX) + "px";
        n.style.top = (r.top + window.scrollY) + "px";
        n.title = tip;
        n.onclick = function (e) { e.stopPropagation(); showLinkRow(i); };
        wrap.appendChild(n);
      } else {
        var lab = document.createElement("button");
        lab.className = "lb" + cls;
        var text = row.problem ? row.problem
          : (row.abs && typeof linkStatus[row.abs] === "number") ? (linkStatus[row.abs] + " error")
          : (row.href || "#").replace(/^https?:\/\//, "");
        lab.innerHTML = '<span class="lnum">' + (i + 1) + '</span>' + esc(text.slice(0, 46)) +
                        (row.newTab ? '<span class="nt">&#8599;</span>' : "");
        lab.title = tip;
        lab.style.left = (r.left + window.scrollX) + "px";
        var above = r.top + window.scrollY - 19;
        lab.style.top = (above < window.scrollY + 4 ? r.bottom + window.scrollY + 3 : above) + "px";
        lab.onclick = function (e) { e.stopPropagation(); showLinkRow(i); };
        wrap.appendChild(lab);
      }
    });

    layer.appendChild(wrap);
  }

  function showLinkRow(i) {
    var panel = root.getElementById("lpanel");
    if (!panel) return;
    panel.classList.add("open");
    var row = panel.querySelector('[data-li="' + i + '"]');
    if (row) {
      Array.prototype.forEach.call(panel.querySelectorAll(".lr"), function (x) { x.classList.remove("hit"); });
      row.classList.add("hit");
      row.scrollIntoView({ block: "center" });
    }
  }

  var chromeOpen = false;

  function rowsHtml(list) {
    return list.map(function (row) {
      var i = linkRows.indexOf(row);
      var status = row.problem ? row.problem
        : (row.abs && typeof linkStatus[row.abs] === "number") ? linkStatus[row.abs] + " error"
        : (row.abs && linkStatus[row.abs] === "ok") ? "ok" : "";
      return '<div class="lr' + (isBad(row) ? " bad" : "") + '" data-li="' + i + '">' +
        '<span class="ln sm' + (isBad(row) ? " bad" : row.kind === "external" ? " ext" : "") + '">' + (i + 1) + '</span>' +
        '<div><div class="ltxt">' + esc(row.label) + '</div>' +
        '<div class="lhref">' + esc(row.href || "(no link)") + '</div>' +
        '<div class="lmeta">' + row.kind +
          (row.newTab ? ' &middot; new tab' : ' &middot; same tab') +
          (status ? ' &middot; <b>' + esc(String(status)) + '</b>' : '') +
        '</div></div></div>';
    }).join("");
  }

  function drawLinkPanel() {
    var panel = root.getElementById("lpanel");
    if (!panel) return;
    var bad = linkRows.filter(isBad).length;
    var tabs = linkRows.filter(function (r) { return r.newTab; }).length;
    var ext = linkRows.filter(function (r) { return r.kind === "external"; }).length;

    panel.innerHTML =
      '<div class="lph"><b>Links on this page</b><span style="flex:1"></span>' +
        '<button id="lclose" class="lnk">Close</button></div>' +
      '<div class="lsum">' +
        '<span><b>' + linkRows.length + '</b> total</span>' +
        '<span class="' + (bad ? "r" : "") + '"><b>' + bad + '</b> need attention</span>' +
        '<span><b>' + ext + '</b> external</span>' +
        '<span><b>' + tabs + '</b> new tab</span>' +
      '</div><div class="lrows">' +
        rowsHtml(linkRows.filter(function (r) { return !r.chrome; })) +
        (linkRows.some(function (r) { return r.chrome; })
          ? '<button id="lchrome" class="lacc">' + (chromeOpen ? "&#9662;" : "&#9656;") +
            ' Navigation and footer <span class="cnt2">' +
            linkRows.filter(function (r) { return r.chrome; }).length + '</span>' +
            (linkRows.filter(function (r) { return r.chrome && isBad(r); }).length
              ? '<span class="badn">' + linkRows.filter(function (r) { return r.chrome && isBad(r); }).length +
                ' need attention</span>' : '') + '</button>' +
            (chromeOpen ? rowsHtml(linkRows.filter(function (r) { return r.chrome; })) : "")
          : "") +
      '</div>';

    root.getElementById("lclose").onclick = function () { toggleLinks(); };
    var ca = root.getElementById("lchrome");
    if (ca) ca.onclick = function () { chromeOpen = !chromeOpen; drawLinkPanel(); };
    Array.prototype.forEach.call(panel.querySelectorAll(".lr"), function (r) {
      r.onclick = function () {
        var row = linkRows[+r.dataset.li];
        if (!row) return;
        var b = row.el.getBoundingClientRect();
        window.scrollTo({ top: Math.max(0, b.top + window.scrollY - window.innerHeight / 2), behavior: "smooth" });
      };
    });
  }

  function toggleLinks() {
    linkMode = !linkMode;
    var b = root.getElementById("lnk");
    if (b) { b.textContent = linkMode ? "Hide links" : "Links"; b.classList.toggle("off", linkMode); }
    var panel = root.getElementById("lpanel");
    if (linkMode) {
      sheet.classList.remove("open");
      hidePop();
      scanLinks(); drawLinks(); drawLinkPanel();
      panel.classList.add("open");
    } else {
      panel.classList.remove("open");
      panel.innerHTML = "";
      drawLinks();
    }
  }

  function highlight(c) {
    clearHighlight();
    var el = null;
    try { el = c.selector ? document.querySelector(c.selector) : null; } catch (e) {}
    if (!el) return;
    var r = el.getBoundingClientRect();
    if (!r.width && !r.height) return;
    var box = document.createElement("div");
    box.className = "hl";
    box.style.left = (r.left + window.scrollX) + "px";
    box.style.top = (r.top + window.scrollY) + "px";
    box.style.width = r.width + "px";
    box.style.height = r.height + "px";
    box.id = "hlbox";
    layer.appendChild(box);
  }
  function clearHighlight() {
    var b = root.getElementById("hlbox");
    if (b) b.remove();
  }

  /* Bring the drawer back once nothing is covering the page. */
  function restoreDrawer() {
    if (pinning) return;
    if (popover && popover.style.display === "block") return;
    if (ls.get(DRAW) === "1") openDrawer(true, false);
  }

  function openDrawer(on, remember) {
    sheet.classList.toggle("open", on);
    var d = root.getElementById("dock");
    if (d) d.classList.toggle("shift", on && window.innerWidth > 640);
    if (remember !== false) ls.set(DRAW, on ? "1" : "0");
    if (on) drawList();
  }
  function toggleSheet() { openDrawer(!sheet.classList.contains("open")); hidePop(); }

  function setDrawerWidth(w) {
    w = Math.max(300, Math.min(w, Math.min(720, window.innerWidth - 60)));
    host.style.setProperty("--dw", w + "px");
    ls.set(DRAWW, String(w));
  }

  function wireGrip() {
    var g = root.getElementById("grip");
    if (!g) return;
    var dragging = false;
    g.addEventListener("mousedown", function (e) {
      dragging = true;
      e.preventDefault();
      document.body.style.userSelect = "none";
    });
    window.addEventListener("mousemove", function (e) {
      if (!dragging) return;
      setDrawerWidth(window.innerWidth - e.clientX);
    });
    window.addEventListener("mouseup", function () {
      if (!dragging) return;
      dragging = false;
      document.body.style.userSelect = "";
    });
    g.addEventListener("dblclick", function () { setDrawerWidth(380); });
  }

  function showPop(x, y, html) {
    popover.innerHTML = '<button class="closex" title="Close">&#10005;</button>' + html;
    var cx = popover.querySelector(".closex");
    if (cx) cx.onclick = function (e) { e.stopPropagation(); hidePop(); };
    popover.style.display = "block";
    var w = Math.min(310, window.innerWidth - 20);
    var pad = (sheet && sheet.classList.contains("open") && window.innerWidth > 640)
      ? (sheet.getBoundingClientRect().width + 12) : 8;
    var maxLeft = Math.max(8, window.scrollX + window.innerWidth - pad - w);
    popover.style.left = Math.min(Math.max(8, x - w / 2), maxLeft) + "px";
    popover.style.top = (y + 14) + "px";
    popover.style.width = w + "px";
    var r = popover.getBoundingClientRect();
    if (r.bottom > window.innerHeight + window.scrollY - 10) {
      popover.style.top = Math.max(8, y - r.height - 14) + "px";
    }
  }
  function hidePop() {
    popover.style.display = "none"; popover.innerHTML = ""; clearHighlight();
    restoreDrawer();
  }

  function toast(msg) {
    var t = root.getElementById("toast");
    t.textContent = msg; t.classList.add("on");
    clearTimeout(toast.t);
    toast.t = setTimeout(function () { t.classList.remove("on"); }, 3200);
  }

  var TICK = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" ' +
    'stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12.5l5.2 5.2L20 7"/></svg>';

  var OKTAG = { B:1, STRONG:1, I:1, EM:1, U:1, A:1, BR:1, DIV:1, P:1, SPAN:1, UL:1, OL:1, LI:1 };

  function clean(html) {
    var d = document.createElement("div");
    d.innerHTML = String(html || "");
    (function walk(n) {
      Array.prototype.slice.call(n.childNodes).forEach(function (c) {
        if (c.nodeType === 1) {
          if (!OKTAG[c.tagName]) {
            while (c.firstChild) n.insertBefore(c.firstChild, c);
            n.removeChild(c);
            return;
          }
          Array.prototype.slice.call(c.attributes).forEach(function (a) {
            if (c.tagName === "A" && a.name.toLowerCase() === "href") {
              if (!/^(https?:|mailto:)/i.test(a.value)) c.removeAttribute("href");
            } else {
              c.removeAttribute(a.name);
            }
          });
          if (c.tagName === "A") { c.setAttribute("target", "_blank"); c.setAttribute("rel", "noopener"); }
          walk(c);
        } else if (c.nodeType !== 3) {
          n.removeChild(c);
        }
      });
    })(d);
    return d.innerHTML;
  }

  function plain(html) {
    var d = document.createElement("div");
    d.innerHTML = String(html || "");
    return (d.textContent || "").replace(/\s+/g, " ").trim();
  }

  function bodyHtml(c) {
    return c.body_html ? clean(c.body_html) : esc(c.body).replace(/\n/g, "<br>");
  }

  function ownIds() {
    try { return JSON.parse(ls.get(MINE) || "[]"); } catch (e) { return []; }
  }
  function rememberOwn(id) {
    var a = ownIds();
    a.push(id);
    if (a.length > 400) a = a.slice(-400);
    ls.set(MINE, JSON.stringify(a));
  }
  function canEdit(c) {
    if (!c || !c.id) return false;
    if (ownIds().indexOf(c.id) === -1) return false;
    var age = Date.now() - new Date(c.created_at || 0).getTime();
    return age >= 0 && age < EDIT_WINDOW;
  }
  function minsLeft(c) {
    var left = EDIT_WINDOW - (Date.now() - new Date(c.created_at || 0).getTime());
    return Math.max(1, Math.ceil(left / 60000));
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }

  function shell() {
    return '<div id="layer"></div><div id="pop"></div>' +
      '<div id="banner">Click the spot you want to comment on</div>' +
      '<div id="dock">' +
        '<button id="lnk" class="chip sm">Links</button>' +
        '<button id="eye" class="chip sm">Hide pins</button>' +
        '<button id="mob" class="chip sm">Mobile</button>' +
        '<button id="listBtn" class="chip">Comments<span id="count">0</span><span id="needs">0</span></button>' +
        '<button id="fab" class="chip go">Add comment</button>' +
        '<button id="send" class="chip send">Send</button></div>' +
      '<div id="sheet">' +
        '<div id="grip" title="Drag to resize"></div>' +
        '<div class="sh"><b>Comments</b><span class="brand">SquarelyMarkUp</span><span class="adm">admin</span>' +
          '<span style="flex:1"></span>' +
          '<button id="quit" class="lnk">Exit review</button>' +
          '<button id="closeSheet" class="lnk x" title="Close">&#10005;</button></div>' +
        '<div id="tabs"></div>' +
        '<div id="rows"></div></div><div id="lpanel"></div><div id="toast"></div>';
  }

  function css() {
    return '<style>' +
      ':host{--acc:' + CFG.accent + ';--acc-t:' + CFG.accentText + ';--send:' + CFG.sendColor + '}' +
      ':host,*{box-sizing:border-box}' +
      'button{font:inherit;cursor:pointer;border:none;background:none}' +
      '#layer,#pop,#dock,#sheet,#banner,#toast{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:#12151C}' +
      '#layer{position:absolute;top:0;left:0}' +
      '.pin{position:absolute;transform:translate(-50%,-100%);width:28px;height:34px;display:grid;place-items:center;' +
        'font:700 12px ui-monospace,Menlo,monospace;color:var(--acc-t);padding-bottom:6px;' +
        'filter:drop-shadow(0 2px 5px rgba(18,21,28,.4));pointer-events:auto;transition:transform .12s}' +
      '.pin::before{content:"";position:absolute;inset:0;background:var(--acc);' +
        'clip-path:polygon(50% 100%,0% 62%,0% 0%,100% 0%,100% 62%);border-radius:7px 7px 0 0;z-index:-1}' +
      '.pin::after{content:"";position:absolute;top:-3px;right:-3px;width:9px;height:9px;border-radius:50%;' +
        'border:1.5px solid #fff;display:none}' +
      '.pin.m::after{display:block;background:#2B44E8}' +
      '.pin.d::after{display:block;background:#5A6172}' +
      '.pin:hover{transform:translate(-50%,-100%) scale(1.15)}' +
      '.pin.done{color:#fff}.pin.done::before{background:#0E7C66}' +
      '.pin.wait{color:#fff}.pin.wait::before{background:#C62B2B}' +
      '.pin.wait{animation:smkpulse 2.4s ease-in-out infinite}' +
      '.pin.theirs{filter:drop-shadow(0 2px 5px rgba(198,43,43,.45))}' +
      '@keyframes smkpulse{0%,100%{filter:drop-shadow(0 2px 5px rgba(198,43,43,.5))}' +
        '50%{filter:drop-shadow(0 2px 11px rgba(198,43,43,.95))}}' +
      '.pin.theirs{color:#fff}.pin.theirs::before{background:#C62B2B}' +
      '.pin .rc{position:absolute;top:-6px;left:-6px;min-width:16px;height:16px;border-radius:9px;' +
        'background:#fff;color:#C62B2B;font:700 10px ui-monospace,monospace;display:grid;' +
        'place-items:center;padding:0 4px;border:1.5px solid #C62B2B}' +
      '.pin svg{margin-top:-2px}' +
      '#pop{position:absolute;display:none;background:#fff;border:1px solid #DDE1E8;border-radius:12px;padding:12px;' +
        'box-shadow:0 12px 34px rgba(18,21,28,.22);pointer-events:auto}' +
      '.ph{font-size:13px;font-weight:700;margin-bottom:8px;display:flex;align-items:center;gap:7px;padding-right:22px}' +
      '.closex{position:absolute;top:7px;right:7px;width:26px;height:26px;border-radius:7px;' +
        'color:#9AA1B1;font-size:13px;line-height:1;display:grid;place-items:center}' +
      '.closex:hover{background:#F2F4F8;color:#12151C}' +
      '.scp{font:600 9.5px ui-monospace,monospace;letter-spacing:.05em;text-transform:uppercase;color:#5A6172;' +
        'border:1px solid #DDE1E8;border-radius:4px;padding:2px 5px;margin-left:auto}' +
      '.pb{font-size:14px;line-height:1.5;margin-bottom:9px;white-space:pre-wrap}' +
      '.rep{font-size:13px;line-height:1.45;padding-left:9px;border-left:2px solid #DDE1E8;margin-bottom:7px}' +
      '.rep.me{border-left-color:#2B44E8;background:#F5F7FF;border-radius:0 6px 6px 0;padding:6px 8px}' +
      '.dn{font:700 10.5px ui-monospace,monospace;letter-spacing:.05em;text-transform:uppercase;' +
        'color:#0E7C66;background:#EDF7F4;border-radius:5px;padding:5px 8px;margin-bottom:9px;display:inline-block}' +
      '#pop textarea{width:100%;border:1px solid #DDE1E8;border-radius:8px;padding:9px;font-size:14px;' +
        'margin-bottom:8px;font-family:inherit;background:#fff;min-height:74px;resize:vertical;line-height:1.45}' +
      '.sc{display:flex;gap:4px;margin-bottom:8px}' +
      '.sc button{flex:1;border:1px solid #DDE1E8;border-radius:7px;padding:7px 4px;font:600 11.5px inherit;color:#5A6172}' +
      '.sc button.on{background:#12151C;color:#fff;border-color:#12151C}' +
      '.attbtn{width:100%;border:1px dashed #9AA1B1;border-radius:8px;padding:9px;' +
        'font:650 12px inherit;color:#5A6172;margin-bottom:8px}' +
      '.att{display:flex;flex-wrap:wrap;gap:5px}.att:not(:empty){margin-bottom:8px}' +
      '.chip2{display:inline-flex;align-items:center;gap:5px;background:#F2F4F8;border-radius:6px;' +
        'padding:4px 7px;font:600 11px ui-monospace,monospace}' +
      '.chip2 button{font-size:14px;line-height:1;color:#C62B2B}' +
      '.atts{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:9px}' +
      '.thumb img{width:62px;height:62px;object-fit:cover;border-radius:7px;border:1px solid #DDE1E8;display:block}' +
      '.file{font:600 11px ui-monospace,monospace;color:#2B44E8;background:#F2F4F8;border-radius:6px;' +
        'padding:6px 8px;text-decoration:none}' +
      '.pr{display:flex;gap:6px}.pr button{flex:1;padding:9px;border-radius:8px;font-size:13px;font-weight:650}' +
      '.pr button[disabled]{opacity:.6}' +
      '.ghost{border:1px solid #DDE1E8;color:#5A6172}.danger{color:#C62B2B}.solid{background:#2B44E8;color:#fff}' +
      '.tag{font:700 11px ui-monospace,monospace;background:var(--acc);color:var(--acc-t);border-radius:5px;' +
        'padding:2px 6px;display:inline-flex;align-items:center;justify-content:center;min-width:20px}' +
      '.tag svg{display:block}' +
      '.rnd{font:700 9.5px ui-monospace,monospace;letter-spacing:.04em;background:#EEF1FF;color:#2B44E8;' +
        'border-radius:4px;padding:2px 5px;margin-left:6px}' +
      '.tb{display:flex;gap:3px;margin-bottom:6px}' +
      '.tb button{width:30px;height:28px;border:1px solid #DDE1E8;border-radius:6px;font-size:12.5px;' +
        'color:#5A6172;display:grid;place-items:center}' +
      '.tb button:hover{background:#F2F4F8;color:#12151C}' +
      '.rte{width:100%;min-height:84px;max-height:190px;overflow-y:auto;border:1px solid #DDE1E8;' +
        'border-radius:8px;padding:9px;font-size:14px;line-height:1.45;margin-bottom:8px;background:#fff;' +
        'text-align:left;outline:none}' +
      '.rte:focus{border-color:#2B44E8}' +
      '.rte:empty::before{content:attr(data-ph);color:#9AA1B1}' +
      '.rte a{color:#2B44E8}' +
      '.editlink{display:block;width:100%;text-align:left;font:650 12px inherit;color:#2B44E8;' +
        'padding:6px 0 9px}' +
      '.editlink:hover{text-decoration:underline}' +
      '.pb a{color:#2B44E8}.pb b,.pb strong{font-weight:700}' +
      '.tag.done{background:#0E7C66;color:#fff}' +
      '#dock{position:fixed;right:14px;bottom:14px;left:14px;display:flex;gap:8px;flex-wrap:wrap;' +
        'justify-content:flex-end;pointer-events:none;z-index:5}' +
      '#dock>button{pointer-events:auto}' +
      '#dock{transition:transform .26s cubic-bezier(.4,0,.2,1)}' +
      '#dock.shift{transform:translateX(calc(var(--dw,380px) * -1))}' +
      '.chip{background:#fff;border:1px solid #DDE1E8;border-radius:22px;padding:11px 16px;font-size:14px;font-weight:650;' +
        'box-shadow:0 6px 20px rgba(18,21,28,.18);display:flex;align-items:center;gap:7px}' +
      '.chip.sm{padding:11px 13px;font-size:13px;color:#5A6172}' +
      '.chip.sm.off{background:#12151C;color:#fff;border-color:#12151C}' +
      '.chip.go{background:var(--acc);color:var(--acc-t);border-color:transparent}' +
      '.chip.go.on{background:#2B44E8;color:#fff;border-color:#2B44E8}' +
      '.chip.send{background:var(--send);color:#fff;border-color:transparent}' +
      '.chip.send[disabled]{opacity:.75;cursor:default}' +
      '#count{background:#12151C;color:#fff;font:700 11px ui-monospace,monospace;min-width:19px;height:19px;' +
        'border-radius:10px;display:grid;place-items:center;padding:0 5px}' +
      '#banner{position:fixed;top:14px;left:50%;transform:translateX(-50%);display:none;background:#2B44E8;color:#fff;' +
        'font-size:13px;font-weight:650;padding:8px 15px;border-radius:20px;pointer-events:none;z-index:6}' +
      '#sheet{position:fixed;top:0;right:0;height:100vh;height:100dvh;width:var(--dw,380px);' +
        'max-width:100vw;background:#fff;border-left:1px solid #DDE1E8;' +
        'box-shadow:-10px 0 36px rgba(18,21,28,.14);display:flex;flex-direction:column;' +
        'pointer-events:auto;z-index:6;overflow:hidden;transform:translateX(101%);' +
        'transition:transform .26s cubic-bezier(.4,0,.2,1)}' +
      '#sheet.open{transform:translateX(0)}' +
      '#grip{position:absolute;left:0;top:0;width:7px;height:100%;cursor:col-resize;z-index:2}' +
      '#grip:hover{background:linear-gradient(90deg,rgba(43,68,232,.22),transparent)}' +
      '.lnk.x{font-size:13px;width:26px;height:26px;border-radius:7px;display:grid;place-items:center}' +
      '.lnk.x:hover{background:#F2F4F8;color:#12151C}' +
      '.pgh{position:sticky;top:0;display:flex;align-items:center;gap:7px;padding:8px 11px;' +
        'background:#F2F4F8;border-bottom:1px solid #DDE1E8;z-index:1;' +
        'font:700 10px ui-monospace,monospace;letter-spacing:.06em;text-transform:uppercase;color:#5A6172}' +
      '.pgh.now{background:#12151C;color:#fff;border-color:#12151C}' +
      '.hre{font-weight:700;background:var(--acc);color:var(--acc-t);border-radius:4px;padding:2px 5px}' +
      '.pgn{font-weight:700;opacity:.65}' +
      '.row.away{opacity:.78}.row.away:hover{opacity:1}' +
      '.go2{flex:0 0 auto;color:#9AA1B1;font-size:13px;align-self:center}' +
      '.sh{display:flex;align-items:center;gap:8px;padding:13px 12px;border-bottom:1px solid #DDE1E8;' +
        'font-size:13px;flex:0 0 auto}' +
      '#tabs{flex:0 0 auto}' +
      '.brand{font:600 9.5px ui-monospace,monospace;letter-spacing:.06em;text-transform:uppercase;color:#9AA1B1}' +
      '.adm{display:none;font:700 9.5px ui-monospace,monospace;letter-spacing:.06em;text-transform:uppercase;' +
        'background:#12151C;color:#FFC300;border-radius:4px;padding:2px 5px}' +
      '#sheet.admin .adm{display:inline-block}' +
      '.lnk{font-size:12px;font-weight:650;color:#5A6172}' +

      '#rows{overflow-y:auto;flex:1 1 auto;padding:0 0 70px;scrollbar-width:thin}' +
      '#rows .row{margin:4px 8px}' +
      '#rows>.row:first-child{margin-top:8px}' +
      '.row{display:flex;gap:9px;padding:9px;border-radius:9px;cursor:pointer;align-items:flex-start}' +
      '.row:hover{background:#F2F4F8}.row.done{opacity:.55}' +
      '.row .scp{margin-left:6px}' +
      '.rb{font-size:13px;line-height:1.45;margin-top:3px}.row b{font-size:12px}' +
      '.none{padding:22px;text-align:center;color:#9AA1B1;font-size:13px}' +
      '#tabs{padding:9px 10px;border-bottom:1px solid #DDE1E8}' +
      '.seg2{display:flex;border:1px solid #DDE1E8;border-radius:8px;overflow:hidden;margin-bottom:7px}' +
      '.seg2 button{flex:1;font:650 12px inherit;padding:7px 9px;color:#5A6172}' +
      '.seg2 button.on{background:#12151C;color:#fff}' +
      '.flts{display:flex;gap:5px;flex-wrap:wrap}' +
      '.flt{display:flex;align-items:center;gap:5px;font:650 11.5px inherit;padding:6px 10px;' +
        'border-radius:15px;color:#5A6172;border:1px solid #DDE1E8;background:#fff}' +
      '.flt .cnt{font:700 10px ui-monospace,monospace;background:#F2F4F8;color:#5A6172;' +
        'border-radius:9px;padding:1px 5px;min-width:16px;text-align:center}' +
      '.flt.on{background:#12151C;color:#fff;border-color:#12151C}' +
      '.flt.on .cnt{background:rgba(255,255,255,.22);color:#fff}' +
      '.flt.red.on{background:#C62B2B;border-color:#C62B2B}' +
      '.wait{display:inline-block;font:700 9.5px ui-monospace,monospace;letter-spacing:.05em;' +
        'text-transform:uppercase;background:#C62B2B;color:#fff;border-radius:4px;padding:2px 6px;margin-bottom:4px}' +
      '.pg{font:600 10px ui-monospace,monospace;color:#9AA1B1;text-transform:uppercase;' +
        'letter-spacing:.05em;margin-bottom:3px}' +
      '.lastrep{font-size:12px;line-height:1.4;color:#2B44E8;margin-top:5px;' +
        'border-left:2px solid #2B44E8;padding-left:8px}' +
      '#needs{display:none;background:#C62B2B;color:#fff;font:700 11px ui-monospace,monospace;' +
        'min-width:19px;height:19px;border-radius:10px;place-items:center;padding:0 5px}' +
      '#linklayer{position:absolute;top:0;left:0}' +
      '.lo{position:absolute;border:1.5px solid rgba(18,21,28,.45);border-radius:3px;pointer-events:none}' +
      '.lo.ext{border-color:rgba(43,68,232,.6)}' +
      '.lo.bad{border-color:#C62B2B;background:rgba(198,43,43,.1)}' +
      '.ln{position:absolute;transform:translate(-45%,-45%);min-width:20px;height:20px;padding:0 5px;' +
        'border-radius:10px;background:#12151C;color:#fff;font:700 11px ui-monospace,monospace;' +
        'display:grid;place-items:center;pointer-events:auto;z-index:4;' +
        'box-shadow:0 1px 4px rgba(18,21,28,.4)}' +
      '.ln.ext{background:#2B44E8}.ln.bad{background:#C62B2B}' +
      '.ln.sm{position:static;transform:none;flex:0 0 auto;box-shadow:none}' +
      '.lb{position:absolute;background:#12151C;color:#fff;font:600 10.5px ui-monospace,monospace;' +
        'padding:3px 7px 3px 3px;border-radius:5px;white-space:nowrap;pointer-events:auto;z-index:4;' +
        'display:flex;align-items:center;gap:5px;max-width:340px;overflow:hidden;' +
        'box-shadow:0 1px 4px rgba(18,21,28,.35)}' +
      '.lb.ext{background:#2B44E8}.lb.bad{background:#C62B2B}' +
      '.lb .lnum{background:rgba(255,255,255,.22);border-radius:4px;padding:1px 5px;font-weight:700}' +
      '.lb .nt{opacity:.85;font-size:11px}' +
      '.lacc{width:100%;display:flex;align-items:center;gap:7px;padding:9px;margin-top:4px;' +
        'border-top:1px solid #DDE1E8;font:650 12px inherit;color:#5A6172;text-align:left}' +
      '.lacc:hover{color:#12151C}' +
      '.cnt2{font:700 10px ui-monospace,monospace;background:#F2F4F8;border-radius:9px;padding:1px 6px}' +
      '.badn{font:700 10px ui-monospace,monospace;background:#FDECEC;color:#C62B2B;' +
        'border-radius:9px;padding:1px 6px;margin-left:auto}' +
      '#lpanel{position:fixed;left:14px;bottom:70px;width:340px;max-width:calc(100vw - 28px);' +
        'max-height:66vh;background:#fff;border:1px solid #DDE1E8;border-radius:12px;' +
        'box-shadow:0 14px 40px rgba(18,21,28,.22);display:none;flex-direction:column;' +
        'pointer-events:auto;z-index:6;overflow:hidden}' +
      '#lpanel.open{display:flex}' +
      '.lph{display:flex;align-items:center;padding:11px 12px;border-bottom:1px solid #DDE1E8;font-size:13px}' +
      '.lsum{display:flex;gap:10px;flex-wrap:wrap;padding:9px 12px;border-bottom:1px solid #DDE1E8;' +
        'font-size:11.5px;color:#5A6172}' +
      '.lsum b{font-family:ui-monospace,monospace;color:#12151C}' +
      '.lsum .r b{color:#C62B2B}' +
      '.lrows{overflow-y:auto;padding:6px}' +
      '.lr{display:flex;gap:9px;padding:8px 9px;border-radius:8px;cursor:pointer;align-items:flex-start}' +
      '.lr:hover{background:#F2F4F8}.lr.hit{background:#FFF6D6}' +
      '.lr.bad{background:#FDECEC}.lr.bad:hover{background:#FBDFDF}' +
      '.ltxt{font-size:12.5px;font-weight:650;line-height:1.35}' +
      '.lhref{font:11px ui-monospace,monospace;color:#2B44E8;word-break:break-all;margin-top:2px}' +
      '.lmeta{font:10.5px ui-monospace,monospace;color:#9AA1B1;margin-top:2px;text-transform:uppercase;' +
        'letter-spacing:.04em}' +
      '.lr.bad .lmeta b{color:#C62B2B}' +
      '.hl{position:absolute;border:2px dashed var(--acc);border-radius:4px;pointer-events:none;' +
        'box-shadow:0 0 0 9999px rgba(18,21,28,.06);z-index:-1}' +
      '#toast{position:fixed;left:50%;bottom:80px;transform:translateX(-50%) translateY(10px);background:#12151C;color:#fff;' +
        'font-size:13px;font-weight:600;padding:10px 15px;border-radius:9px;opacity:0;transition:opacity .2s,transform .2s;' +
        'pointer-events:none;z-index:7;max-width:88vw;text-align:center}' +
      '#toast.on{opacity:1;transform:translateX(-50%) translateY(0)}' +
      '@media(max-width:640px){#sheet{width:100vw}#grip{display:none}' +
        '#dock.shift{transform:none}.chip{padding:10px 13px;font-size:13px}}' +
      '@media(prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}' +
    '</style>';
  }
})();
