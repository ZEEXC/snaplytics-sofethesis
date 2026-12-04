/**
 * App-launch intro (aperture -> flash -> logo assembles -> wordmark wipes in).
 *
 * Two modes, chosen by main.js through the URL:
 *   ?launch=splash   splash.html in the small frameless splash window: plays the intro and holds.
 *                    main.js then grows that window until it covers the app window.
 *   ?launch=handoff  index.html in the app window: shows the intro's final frame (identical to the
 *                    grown splash), then on window.hgLaunchHandoff() flies the logo into the login
 *                    card while the dark scene dissolves into the login screen.
 * Any other page load (logout, reload) shows nothing.
 *
 * Every pixel of the logo comes from assets/splash_wordmark.png; the mark's four bands are
 * clipped pieces of that image, so the assembled logo is exactly the supplied artwork.
 */
(function () {
    "use strict";

    var params = new URLSearchParams(location.search);
    var mode = params.get("launch");
    if (mode !== "splash" && mode !== "handoff") return;
    if (mode === "handoff") {
        // Don't replay on reload.
        params.delete("launch");
        var qs = params.toString();
        history.replaceState(null, "", location.pathname + (qs ? "?" + qs : "") + location.hash);
    }

    var root = document.documentElement;
    if (mode === "handoff") root.classList.add("hg-launching");

    var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var E_OUT = "cubic-bezier(0.22, 1, 0.36, 1)";
    var E_IO = "cubic-bezier(0.65, 0, 0.35, 1)";
    var NS = "http://www.w3.org/2000/svg";

    // ---- Logo artwork: assets/splash_wordmark.png (4096x1714, logo occupies 774..3320 x 527..1188) ----
    var LOGO = { src: "assets/splash_wordmark.png", w: 4096, h: 1714, x: 774, y: 527, cw: 2546, ch: 661 };
    var LOGO_H = 86; // on-stage height of the logo (px, before stage scaling)
    var S = LOGO_H / LOGO.ch;
    var LOGO_W = Math.round(LOGO.cw * S);
    var BG_SIZE = (LOGO.w * S).toFixed(2) + "px " + (LOGO.h * S).toFixed(2) + "px";
    var BG_POS = (-LOGO.x * S).toFixed(2) + "px " + (-LOGO.y * S).toFixed(2) + "px";
    var MARK_FR = 661 / LOGO.cw; // the mark is the left 661px of the logo
    var WORD_FR = 747 / LOGO.cw; // the wordmark starts here

    /** Mark-band clip polygons, in pixels of the mark (the 661x661 square at the logo's left).
     *  Measured from the PNG: the four bands are separated by the 45° gaps x+y=540 and x+y=782,
     *  and the two small bands by x=330. Everything stops at x=700, before the wordmark (starts at 747). */
    function gp(x, y) {
        return (x / LOGO.cw * 100).toFixed(3) + "% " + (y / LOGO.ch * 100).toFixed(3) + "%";
    }
    var BAND_CLIP = {
        A: [[-400, -400], [700, -400], [700, -160], [-400, 940]],
        B: [[330, 210], [700, -160], [700, 82], [330, 452]],
        C: [[330, 210], [330, 452], [-400, 1182], [-400, 940]],
        D: [[700, 82], [700, 1500], [-400, 1500], [-400, 1182]],
    };
    function clipFor(b) {
        return "polygon(" + BAND_CLIP[b].map(function (p) { return gp(p[0], p[1]); }).join(", ") + ")";
    }

    var css = [
        ".hg-launching .heigen-login-card, .hg-launching #login-screen > button { opacity: 0; }",
        ".hgl { position: fixed; inset: 0; z-index: 10000; overflow: hidden; pointer-events: all; cursor: default; user-select: none; }",
        // Splash: the window already has the app window's size; only a 640x400 card in the middle is visible
        ".hgl.is-card { clip-path: inset(calc(50% - 200px) calc(50% - 320px) round 18px); }",
        ".hgl-bg { position: absolute; inset: 0; background: radial-gradient(120% 90% at 50% 50%, #17323d 0%, #0d2029 45%, #07141b 100%); }",
        ".hgl-aurora { position: absolute; width: 60vmax; height: 60vmax; border-radius: 50%; filter: blur(80px); opacity: .55; }",
        ".hgl-aurora.a1 { left: -15vmax; top: -25vmax; background: radial-gradient(circle, rgba(96,130,145,.75), transparent 65%); }",
        ".hgl-aurora.a2 { right: -18vmax; bottom: -30vmax; background: radial-gradient(circle, rgba(79,110,121,.8), transparent 65%); }",
        ".hgl-bokeh { position: absolute; border-radius: 50%; background: radial-gradient(circle, rgba(242,239,230,.55), rgba(242,239,230,0) 70%); pointer-events: none; }",
        // Centre stage: designed at 640x400, scaled with the window
        ".hgl-stage { position: absolute; left: 50%; top: 50%; width: 640px; height: 400px; margin: -200px 0 0 -320px; }",
        ".hgl-core { position: absolute; left: 50%; top: 50%; width: 260px; height: 260px; margin: -130px 0 0 -130px; border-radius: 50%; opacity: 0;",
        "  background: radial-gradient(circle, rgba(242,239,230,.95) 0%, rgba(160,196,206,.55) 22%, rgba(96,130,145,.18) 48%, transparent 70%); }",
        ".hgl-lens { position: absolute; left: 50%; top: 50%; width: 230px; height: 230px; margin: -115px 0 0 -115px; }",
        ".hgl-lens svg { width: 100%; height: 100%; overflow: visible; }",
        ".hgl-lockup { position: absolute; left: 50%; top: 50%; width: " + LOGO_W + "px; height: " + LOGO_H + "px; margin: " + (-LOGO_H / 2) + "px 0 0 " + (-LOGO_W / 2) + "px; }",
        ".hgl-logo { position: absolute; inset: 0; transform-origin: center; filter: drop-shadow(0 6px 18px rgba(0,0,0,.35)); }",
        ".hgl-layer { position: absolute; inset: 0; background: url(" + LOGO.src + ") no-repeat; background-size: " + BG_SIZE + "; background-position: " + BG_POS + "; }",
        ".hgl-band { opacity: 0; }",
        ".hgl-word { clip-path: inset(0 100% 0 " + (WORD_FR * 100).toFixed(3) + "%); }",
        ".hgl-gloss { position: absolute; inset: 0; overflow: hidden; clip-path: inset(0 0 0 " + (WORD_FR * 100).toFixed(3) + "%);",
        "  -webkit-mask: url(" + LOGO.src + ") no-repeat; -webkit-mask-size: " + BG_SIZE + "; -webkit-mask-position: " + BG_POS + "; }",
        ".hgl-gloss i { position: absolute; top: 0; bottom: 0; left: 0; width: 100%; transform: translateX(-110%);",
        "  background: linear-gradient(105deg, transparent 35%, rgba(255,255,255,.95) 50%, transparent 65%); }",
        ".hgl-tag { position: absolute; left: 0; right: 0; top: calc(50% + 70px); text-align: center; opacity: 0;",
        "  font: 600 10.5px/1 'Segoe UI', ui-sans-serif, system-ui, sans-serif; letter-spacing: .42em; text-transform: uppercase; color: rgba(242,239,230,.6); }",
        ".hgl-flash { position: absolute; inset: 0; opacity: 0; pointer-events: none;",
        "  background: radial-gradient(32% 42% at 50% 50%, #fff 0%, rgba(242,239,230,.8) 30%, rgba(242,239,230,0) 75%); }",
    ].join("\n");

    function build() {
        var style = document.createElement("style");
        style.textContent = css;
        document.head.appendChild(style);

        var o = document.createElement("div");
        o.className = "hgl";
        o.setAttribute("aria-hidden", "true");
        o.innerHTML =
            '<div class="hgl-bg"><div class="hgl-aurora a1"></div><div class="hgl-aurora a2"></div></div>' +
            '<div class="hgl-stage">' +
            '  <div class="hgl-core"></div>' +
            '  <div class="hgl-lens"><svg viewBox="-115 -115 230 230">' +
            '    <defs><clipPath id="hglClip"><circle r="100"/></clipPath>' +
            '      <linearGradient id="hglBlade" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2a3d46"/><stop offset=".55" stop-color="#14242c"/><stop offset="1" stop-color="#0a161c"/></linearGradient></defs>' +
            '    <g clip-path="url(#hglClip)" class="hgl-blades"></g>' +
            '    <circle r="101" fill="none" stroke="rgba(242,239,230,0.28)" stroke-width="1.2"/><g class="hgl-ticks"></g>' +
            "  </svg></div>" +
            '  <div class="hgl-lockup"><div class="hgl-logo">' +
            ["A", "B", "C", "D"].map(function (b) { return '<div class="hgl-layer hgl-band" data-b="' + b + '" style="clip-path:' + clipFor(b) + '"></div>'; }).join("") +
            '    <div class="hgl-layer hgl-word"></div>' +
            '    <div class="hgl-gloss"><i></i></div>' +
            "  </div></div>" +
            '  <p class="hgl-tag">Welcome to Héigen Studio</p>' +
            "</div>" +
            '<div class="hgl-flash"></div>';
        document.body.appendChild(o);
        return o;
    }

    function start() {
        var o = build();
        var q = function (sel) { return o.querySelector(sel); };
        var anim = function (el, frames, opts) { return el.animate(frames, Object.assign({ fill: "both" }, opts)); };

        // Scale the 640x400 stage with the window: 1x on the splash card, larger once it fills the window.
        var stage = q(".hgl-stage");
        var fullScale = function () { return Math.max(1, Math.min(1.6, Math.min(innerWidth / 980, innerHeight / 620))); };
        function fit() {
            stage.style.transform = "scale(" + fullScale() + ")";
        }
        if (mode === "splash") {
            o.classList.add("is-card");
            stage.style.transform = "scale(1)";
        } else {
            fit();
            addEventListener("resize", fit);
        }

        // Bokeh
        var seed = 11;
        var rnd = function () { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
        var bokeh = [];
        for (var b = 0; b < 22; b++) {
            var d = document.createElement("span");
            d.className = "hgl-bokeh";
            var size = 8 + rnd() * 34;
            d.style.width = d.style.height = size + "px";
            d.style.left = rnd() * 100 + "%";
            d.style.top = 15 + rnd() * 90 + "%";
            d.style.filter = "blur(" + (rnd() * 3).toFixed(1) + "px)";
            d.style.opacity = "0";
            q(".hgl-bg").appendChild(d);
            bokeh.push({ el: d, drift: 40 + rnd() * 80, dur: 5000 + rnd() * 4000, delay: 300 + rnd() * 900, peak: 0.25 + rnd() * 0.5 });
        }
        bokeh.forEach(function (p) {
            anim(p.el, [
                { opacity: 0, transform: "translateY(0)" },
                { opacity: p.peak, offset: 0.3 },
                { opacity: p.peak * 0.6, offset: 0.7 },
                { opacity: 0, transform: "translateY(-" + p.drift + "px)" },
            ], { duration: p.dur, delay: p.delay, iterations: Infinity, easing: "ease-in-out" });
        });
        anim(q(".a1"), [{ transform: "translate(0,0)" }, { transform: "translate(80px,50px)" }], { duration: 9000, easing: "ease-in-out", direction: "alternate", iterations: Infinity });
        anim(q(".a2"), [{ transform: "translate(0,0)" }, { transform: "translate(-70px,-40px)" }], { duration: 8000, easing: "ease-in-out", direction: "alternate", iterations: Infinity });

        var tag = q(".hgl-tag");
        var logo = q(".hgl-logo");
        var word = q(".hgl-word");
        var bands = {};
        o.querySelectorAll(".hgl-band").forEach(function (el) { bands[el.getAttribute("data-b")] = el; });

        // ---- Iris ----
        var BLADES = 7;
        var blades = [];
        var g = q(".hgl-blades");
        for (var i = 0; i < BLADES; i++) {
            var path = document.createElementNS(NS, "path");
            path.setAttribute("fill", "url(#hglBlade)");
            path.setAttribute("stroke", "rgba(242,239,230,0.22)");
            path.setAttribute("stroke-width", "0.7");
            path.setAttribute("stroke-linejoin", "round");
            g.appendChild(path);
            blades.push(path);
        }
        var ticks = q(".hgl-ticks");
        for (var t = 0; t < 60; t++) {
            var ang = (t * 6 * Math.PI) / 180;
            var long = t % 5 === 0;
            var ln = document.createElementNS(NS, "line");
            ln.setAttribute("x1", 106 * Math.cos(ang));
            ln.setAttribute("y1", 106 * Math.sin(ang));
            ln.setAttribute("x2", (long ? 113 : 109) * Math.cos(ang));
            ln.setAttribute("y2", (long ? 113 : 109) * Math.sin(ang));
            ln.setAttribute("stroke", "rgba(242,239,230," + (long ? 0.45 : 0.2) + ")");
            ln.setAttribute("stroke-width", long ? 1.2 : 0.8);
            ticks.appendChild(ln);
        }
        function drawIris(r, twist) {
            var step = (2 * Math.PI) / BLADES;
            var rv = Math.max(r, 0.01) / Math.cos(step / 2);
            var tw = (twist * Math.PI) / 180;
            var V = [];
            for (var k = 0; k < BLADES; k++) V.push([rv * Math.cos(tw + k * step), rv * Math.sin(tw + k * step)]);
            for (var j = 0; j < BLADES; j++) {
                var v0 = V[j], v1 = V[(j + 1) % BLADES];
                var dx = v1[0] - v0[0], dy = v1[1] - v0[1];
                var len = Math.hypot(dx, dy) || 1;
                dx /= len; dy /= len;
                var mx = (v0[0] + v1[0]) / 2, my = (v0[1] + v1[1]) / 2;
                var ox = -dy, oy = dx;
                if (ox * mx + oy * my < 0) { ox = -ox; oy = -oy; }
                if (r < 0.5) { ox = Math.cos(tw + (j + 0.5) * step); oy = Math.sin(tw + (j + 0.5) * step); }
                var F = 420;
                var pts = [v0, [v0[0] + dx * F, v0[1] + dy * F], [v0[0] + dx * F + ox * F, v0[1] + dy * F + oy * F], [v0[0] + ox * F, v0[1] + oy * F]];
                blades[j].setAttribute("d", "M" + pts.map(function (p) { return p[0].toFixed(2) + " " + p[1].toFixed(2); }).join(" L") + " Z");
            }
        }
        drawIris(0, 0);

        // ---- Intro timeline (ms) ----
        var INTRO_MS = reduce ? 600 : 2700;
        var finite = [];
        var A = function (el, frames, opts) { var a = anim(el, frames, opts); finite.push(a); return a; };
        if (reduce) {
            Object.keys(bands).forEach(function (k) { bands[k].style.opacity = 1; });
            word.style.clipPath = "inset(0 0 0 " + (WORD_FR * 100).toFixed(3) + "%)";
            q(".hgl-lens").style.display = "none";
            A(q(".hgl-lockup"), [{ opacity: 0 }, { opacity: 1 }], { duration: 400 });
            A(tag, [{ opacity: 0 }, { opacity: 1 }], { duration: 400 });
        } else {
            A(q(".hgl-bg"), [{ opacity: 0 }, { opacity: 1 }], { duration: 350, easing: "ease-out" });
            A(q(".hgl-lens"), [
                { opacity: 0, transform: "scale(0.78) rotate(-30deg)" },
                { opacity: 1, transform: "scale(1) rotate(0deg)", offset: 0.3 },
                { opacity: 1, transform: "scale(1.02) rotate(6deg)", offset: 0.72 },
                { opacity: 0, transform: "scale(1.6) rotate(14deg)" },
            ], { duration: 1200, easing: E_IO });

            // Iris clock: a hidden animation drives the blade geometry (one timeline, seekable)
            var clockEl = document.createElement("i");
            clockEl.style.display = "none";
            o.appendChild(clockEl);
            var clock = A(clockEl, [{ opacity: 0 }, { opacity: 1 }], { duration: 1200 });
            var ease = function (x) { return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
            (function tick() {
                var now = Number(clock.currentTime) || 0;
                var k = ease(Math.min(1, Math.max(0, (now - 380) / 520)));
                drawIris(k * 118, -48 * k);
                if (o.isConnected && (now < 1200 || clock.playState === "paused")) requestAnimationFrame(tick);
            })();

            A(q(".hgl-core"), [
                { opacity: 0, transform: "scale(0.25)" },
                { opacity: 0.85, transform: "scale(0.8)", offset: 0.5 },
                { opacity: 0.12, transform: "scale(1.15)" },
            ], { duration: 1150, delay: 420, easing: E_OUT });
            A(q(".hgl-flash"), [{ opacity: 0 }, { opacity: 0.85, offset: 0.14 }, { opacity: 0 }], { duration: 460, delay: 820, easing: "ease-out" });

            // Mark bands slide in along the logo's 45° axis and lock together
            [["A", "translate(-22px,-22px)", 880], ["D", "translate(22px,22px)", 880], ["B", "translate(15px,-15px)", 1010], ["C", "translate(-15px,15px)", 1010]].forEach(function (s) {
                A(bands[s[0]], [{ opacity: 0, transform: s[1] }, { opacity: 1, offset: 0.4 }, { opacity: 1, transform: "translate(0,0)" }], { duration: 560, delay: s[2], easing: E_OUT });
            });
            A(logo, [{ transform: "scale(1)" }, { transform: "scale(1.05)", offset: 0.5 }, { transform: "scale(1)" }], { duration: 380, delay: 1420, easing: E_OUT });
            var wl = (WORD_FR * 100).toFixed(3) + "%";
            A(word, [
                { clipPath: "inset(0 100% 0 " + wl + ")", transform: "translateX(-10px)", filter: "blur(6px)" },
                { clipPath: "inset(0 0% 0 " + wl + ")", transform: "translateX(0)", filter: "blur(0px)" },
            ], { duration: 650, delay: 1350, easing: E_OUT });
            A(tag, [{ opacity: 0, letterSpacing: "0.8em", transform: "translateY(6px)" }, { opacity: 1, letterSpacing: "0.42em", transform: "translateY(0)" }], { duration: 700, delay: 1700, easing: E_OUT });
            A(q(".hgl-gloss i"), [{ transform: "translateX(-110%)" }, { transform: "translateX(110%)" }], { duration: 900, delay: 1900, easing: "ease-in-out" });
        }

        if (mode === "splash") {
            window.hgIntroDone = new Promise(function (r) { setTimeout(r, INTRO_MS); });
            /** Expand the card to fill the window (GPU-animated clip, no window resizing). */
            window.hgGrow = function (ms) {
                var cardY = Math.max(0, (innerHeight - 400) / 2), cardX = Math.max(0, (innerWidth - 640) / 2);
                var from = "inset(" + cardY + "px " + cardX + "px " + cardY + "px " + cardX + "px round 18px)";
                var to = "inset(0px 0px 0px 0px round 0px)";
                o.classList.remove("is-card");
                var dur = reduce ? 1 : ms;
                o.animate([{ clipPath: from }, { clipPath: to }], { duration: dur, easing: E_IO, fill: "both" });
                var grow = stage.animate([{ transform: "scale(1)" }, { transform: "scale(" + fullScale() + ")" }], { duration: dur, easing: E_IO, fill: "both" });
                return grow.finished.then(function () { return true; });
            };
            return;
        }

        // handoff mode: jump straight to the intro's final frame (what the grown splash shows)
        finite.forEach(function (a) { a.finish(); });
        drawIris(118, -48);

        function loginLogo() {
            var card = document.querySelector(".heigen-login-card");
            return card ? card.querySelector('img[alt="Heigen Logo"]') : null;
        }
        function imgReady(img) {
            return new Promise(function (resolve) {
                if (!img || (img.complete && img.naturalWidth)) return resolve();
                img.addEventListener("load", resolve, { once: true });
                img.addEventListener("error", resolve, { once: true });
                setTimeout(resolve, 1200);
            });
        }
        function finish() {
            removeEventListener("resize", fit);
            root.classList.remove("hg-launching");
            o.remove();
        }
        var started = false;
        function handoff() {
            if (started) return;
            started = true;
            var img = loginLogo();
            var card = document.querySelector(".heigen-login-card");
            var D = reduce ? 350 : 850;

            root.classList.remove("hg-launching");
            if (card) {
                card.animate(
                    reduce ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: "translateY(18px) scale(0.98)" }, { opacity: 1, transform: "none" }],
                    { duration: D, delay: reduce ? 0 : 200, easing: E_OUT, fill: "backwards" }
                );
            }
            document.querySelectorAll("#login-screen > button").forEach(function (el) {
                el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: D, delay: 300, fill: "backwards" });
            });
            anim(q(".hgl-bg"), [{ opacity: 1 }, { opacity: 0 }], { duration: D, easing: "ease-in-out" });
            anim(tag, [{ opacity: 1 }, { opacity: 0 }], { duration: 250 });

            var lockup = q(".hgl-lockup");
            var from = lockup.getBoundingClientRect();
            var to = img && img.naturalWidth ? img.getBoundingClientRect() : null;
            if (to && to.width && !reduce) {
                // Fly the logo onto the card's logo, then cross-fade into it
                var s = Math.min(to.width / from.width, to.height / from.height);
                var dx = to.left + to.width / 2 - (from.left + from.width / 2);
                var dy = to.top + to.height / 2 - (from.top + from.height / 2);
                var cs = getComputedStyle(stage).transform;
                var k = cs && cs !== "none" ? new DOMMatrix(cs).a : 1;
                var end = "translate(" + dx / k + "px," + dy / k + "px) scale(" + s + ")";
                img.animate([{ opacity: 0 }, { opacity: 0, offset: 0.62 }, { opacity: 1, offset: 0.86 }, { opacity: 1 }], { duration: D, easing: "ease-out", fill: "backwards" });
                anim(lockup, [
                    { transform: "translate(0,0) scale(1)", opacity: 1 },
                    { opacity: 1, offset: 0.6 },
                    { transform: end, opacity: 0, offset: 0.82 },
                    { transform: end, opacity: 0 },
                ], { duration: D, easing: E_IO });
            } else {
                anim(lockup, [{ opacity: 1 }, { opacity: 0, transform: "scale(1.05)" }], { duration: D * 0.7, easing: "ease-out" });
            }
            setTimeout(finish, D + 60);
        }
        window.hgLaunchHandoff = function () {
            return imgReady(loginLogo()).then(handoff);
        };
        // Safety net: if main.js never calls the hand-off, run it anyway.
        setTimeout(function () { window.hgLaunchHandoff(); }, 12000);
    }

    if (document.body) start();
    else document.addEventListener("DOMContentLoaded", start, { once: true });
})();
