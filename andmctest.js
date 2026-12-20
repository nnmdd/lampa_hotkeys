/*
 * Anti DMCA для Lampa (ES5).
 *
 * 1. Отключает клиентский DMCA-список Lampa (lampa_settings.dcma, disable_features.dmca, Utils.dcma).
 * 2. Снимает клиентскую блокировку по флагу lgbt и blocked в карточках и списках.
 * 3. Если CUB (tmdb.<cub>) или встроенный TMDB-прокси Лампы (apitmdb.<cub>) вернул заглушку
 *    {"blocked":true} (или битый ответ) для карточки /3/movie/<id>, /3/tv/<id> или подресурсов
 *    (credits, season/N, ...), перезапрашивает данные через пользовательский tmdb_proxy_api
 *    (если задан в настройках Lampa) или напрямую с api.themoviedb.org/3/.
 * 4. Страхует отрисовку карточки (parseCountries, обязательные массивы).
 */
(function () {
    'use strict';

    if (window.__lampac_anti_dmca_v2) return;
    window.__lampac_anti_dmca_v2 = true;
    window.__lampac_anti_dmca = true;

    var LOG_PREFIX = '[anti-dmca]';
    var REFETCH_TIMEOUT = 8000;
    var SLOW_FAIL_MS = 3000;
    var FAIL_TTL = 120000;
    var MARK = '__antiDmca';
    var DEFAULT_APPEND = 'content_ratings,release_dates,external_ids,keywords,alternative_titles,images';
    var STRIP_PARAMS = ['email', 'account_email', 'uid', 'token'];
    var TMDB_PATH_RE = /\/3\/(movie|tv)\/(\d+)(\/[^?#]*)?$/;
    var ID_SUBS = ['credits', 'aggregate_credits', 'videos', 'images', 'external_ids', 'keywords', 'release_dates',
        'content_ratings', 'alternative_titles', 'translations', 'reviews', 'lists', 'watch', 'screened_theatrically'];
    var TMDB_DIRECT = 'https://api.themoviedb.org/3/';
    var TMDB_IMG_DIRECT = 'https://image.tmdb.org/';
    var DEFAULT_PROXY = 'https://cdn2.grusoft.ru';
    var FALLBACK_TMDB_KEY = '4ef0d7355d9ffb5151e987764708ce96';

    var installed = { listeners: false, parse: false, utils: false, tmdbProxy: false };
    var lockedSettings = null;
    var failedAt = {};

    // ── утилиты ─────────────────────────────────────────────

    function log(msg) {
        try {
            if (window.console && console.log) console.log(LOG_PREFIX + ' ' + msg);
        } catch (e) {}
    }

    function now() {
        return new Date().getTime();
    }

    function isArray(v) {
        return Array.isArray ? Array.isArray(v) : Object.prototype.toString.call(v) === '[object Array]';
    }

    function isPlainObject(v) {
        return !!v && typeof v === 'object' && !isArray(v);
    }

    function isNumericId(v) {
        if (typeof v === 'number') return v > 0 && v % 1 === 0;
        return typeof v === 'string' && /^\d+$/.test(v) && !/^0+$/.test(v);
    }

    function hasStatusCode(d) {
        return d.status_code !== undefined && d.status_code !== null;
    }

    function hasTitle(d) {
        return !!(d.title || d.name || d.original_title || d.original_name);
    }

    function isBlockedStub(d) {
        if (d.blocked === true) return true;
        if (d.blocked !== false) return false;
        for (var k in d) {
            if (Object.prototype.hasOwnProperty.call(d, k) && k !== 'blocked') return false;
        }
        return true;
    }

    function hostOf(u) {
        return String(u || '').replace(/^[a-z]+:\/\//i, '').toLowerCase().split(/[\/?#]/)[0];
    }

    function tmdbKey() {
        try {
            var T = window.Lampa && window.Lampa.TMDB;
            if (T && typeof T.key === 'function') {
                var k = String(T.key() || '');
                if (k) return k;
            }
        } catch (e) {}
        return FALLBACK_TMDB_KEY;
    }

    function tmdbLang() {
        try {
            var S = window.Lampa && window.Lampa.Storage;
            var v = S && typeof S.field === 'function' ? S.field('tmdb_lang') : '';
            if (v) return String(v);
        } catch (e) {}
        return 'ru';
    }

    function customProxyHost(fieldName) {
        try {
            var S = window.Lampa && window.Lampa.Storage;
            if (!S || typeof S.field !== 'function') return '';
            var raw = String(S.field(fieldName) || '').replace(/^\s+|\s+$/g, '');
            if (!raw) return '';
            if (!/^https?:\/\//i.test(raw)) raw = 'https://' + raw;
            raw = raw.replace(/\/+$/, '');
            var h = hostOf(raw);
            // Прокси CUB (apitmdb.* / tmdb.* / imagetmdb.*) не используем для обхода
            if (/^(api|image)?tmdb\./i.test(h)) return '';
            return raw;
        } catch (e) {
            return '';
        }
    }

    function customTmdbProxyBase() {
        var host = customProxyHost('tmdb_proxy_api');
        return host ? host + '/' + TMDB_DIRECT : '';
    }

    function effectiveProxyHost(fieldName) {
        return customProxyHost(fieldName) || (DEFAULT_PROXY ? DEFAULT_PROXY.replace(/\/+$/, '') : '');
    }

    function isProxyEnabled() {
        try {
            var S = window.Lampa && window.Lampa.Storage;
            if (S && typeof S.field === 'function') return !!S.field('proxy_tmdb');
        } catch (e) {}
        return true;
    }

    function imageLangs(lang) {
        var first = String(lang || 'en').split(/[-_,]/)[0] || 'en';
        var list = [first, 'en', 'null'];
        var out = [];
        for (var i = 0; i < list.length; i++) if (out.indexOf(list[i]) < 0) out.push(list[i]);
        return out.join(',');
    }

    function paramName(part) {
        var k = part.split('=')[0];
        try { k = decodeURIComponent(k); } catch (e) {}
        return k.toLowerCase();
    }

    // ── разбор и сборка адресов ─────────────────────────────

    function parseTmdbUrl(url) {
        if (typeof url !== 'string' || !url) return null;
        var cut = url.search(/[?#]/);
        var path = cut >= 0 ? url.slice(0, cut) : url;
        var m = TMDB_PATH_RE.exec(path);
        if (!m) return null;
        var sub = m[3] ? m[3].replace(/\/+$/, '') : '';
        var query = '';
        if (cut >= 0 && url.charAt(cut) === '?') {
            query = url.slice(cut + 1);
            var hi = query.indexOf('#');
            if (hi >= 0) query = query.slice(0, hi);
        }
        return { url: url, method: m[1], id: m[2], sub: sub, detail: !sub, query: query };
    }

    function buildQuery(info) {
        var parts = info.query ? info.query.split('&') : [];
        var out = [];
        var seen = {};
        var has = function (n) { return Object.prototype.hasOwnProperty.call(seen, n); };
        for (var i = 0; i < parts.length; i++) {
            if (!parts[i]) continue;
            var name = paramName(parts[i]);
            if (STRIP_PARAMS.indexOf(name) >= 0 || has(name)) continue;
            seen[name] = true;
            out.push(parts[i]);
        }
        if (!has('api_key')) {
            var key = tmdbKey();
            if (key) out.push('api_key=' + encodeURIComponent(key));
        }
        if (info.detail) {
            var lang = tmdbLang();
            if (!has('language')) out.push('language=' + encodeURIComponent(lang));
            if (!has('append_to_response')) {
                out.push('append_to_response=' + DEFAULT_APPEND);
                if (!has('include_image_language')) out.push('include_image_language=' + imageLangs(lang));
            }
        }
        return out.length ? '?' + out.join('&') : '';
    }

    function buildRefetchUrls(info) {
        var tail = info.method + '/' + info.id + info.sub + buildQuery(info);
        var urls = [];
        var origHost = hostOf(info.url);

        var customBase = customTmdbProxyBase();
        if (customBase && hostOf(customBase) !== origHost) {
            urls.push(customBase + tail);
        }

        if (DEFAULT_PROXY) {
            var defBase = DEFAULT_PROXY.replace(/\/+$/, '') + '/' + TMDB_DIRECT;
            if (hostOf(defBase) !== origHost && urls.indexOf(defBase + tail) < 0) {
                urls.push(defBase + tail);
            }
        }

        urls.push(TMDB_DIRECT + tail);
        return urls;
    }

    function isTmdbApiPath(url) {
        if (typeof url !== 'string') return false;
        var cut = url.search(/[?#]/);
        return /\/3\//.test(cut >= 0 ? url.slice(0, cut) : url);
    }

    // ── проверка и нормализация данных ──────────────────────

    function isUsableDetail(data) {
        return data.blocked !== true && !hasStatusCode(data) && isNumericId(data.id) && hasTitle(data);
    }

    function isGoodRefetch(json, info) {
        if (!isPlainObject(json) || json.blocked === true || hasStatusCode(json)) return false;
        if (info.detail) return isUsableDetail(json) && String(json.id) === info.id;

        var seg = info.sub.split('/');
        if (seg[1] === 'season') {
            if (seg.length === 3) {
                return isArray(json.episodes) &&
                    (json.season_number === undefined || json.season_number === null || String(json.season_number) === seg[2]);
            }
            return isNumericId(json.id);
        }
        if (ID_SUBS.indexOf(seg[1]) >= 0) return String(json.id) === info.id;
        return json.id !== undefined ? String(json.id) === info.id : isArray(json.results);
    }

    function normalizeCard(card, method) {
        if (!isPlainObject(card) || !isNumericId(card.id) || card.blocked === true) return;
        if (card.blocked !== undefined) delete card.blocked;
        if (card.lgbt !== undefined) delete card.lgbt;
        if (!isArray(card.production_countries)) card.production_countries = [];
        if (!isArray(card.production_companies)) card.production_companies = [];
        if (!isArray(card.genres)) card.genres = [];
        if (!card.title && !card.name) {
            var t = card.original_title || card.original_name || '';
            if (method === 'tv') card.name = t;
            else card.title = t;
        }
    }

    function cleanListItems(results) {
        for (var i = 0; i < results.length; i++) {
            var item = results[i];
            if (!isPlainObject(item)) continue;
            if (item.blocked) delete item.blocked;
            if (item.lgbt) delete item.lgbt;
        }
    }

    function recentlyFailed(key) {
        var t = failedAt[key];
        if (!t) return false;
        if (now() - t < FAIL_TTL) return true;
        delete failedAt[key];
        return false;
    }

    // ── сеть ────────────────────────────────────────────────

    function fetchJson(url, timeout, ok, fail) {
        var finished = false;
        var xhr = null;
        var timer = null;

        function finish(json, err) {
            if (finished) return;
            finished = true;
            if (timer) clearTimeout(timer);
            try {
                if (err) fail(err);
                else ok(json);
            } catch (e) {
                log('callback error: ' + (e && e.message));
                if (!err) {
                    try { fail('exception'); } catch (e2) {}
                }
            }
        }

        timer = setTimeout(function () {
            finish(null, 'timeout');
            try { if (xhr && xhr.abort) xhr.abort(); } catch (e) {}
        }, timeout + 1000);

        var jq = window.jQuery || window.$;
        if (jq && typeof jq.ajax === 'function') {
            try {
                xhr = jq.ajax({
                    url: url,
                    dataType: 'json',
                    timeout: timeout,
                    crossDomain: true,
                    success: function (json) { finish(json); },
                    error: function (x, status) {
                        var code = x && x.status;
                        finish(null, status === 'error' && code ? 'http ' + code : status || 'error');
                    }
                });
                return;
            } catch (e) {
                xhr = null;
            }
        }

        try {
            var req = new XMLHttpRequest();
            xhr = req;
            req.open('GET', url, true);
            try { req.timeout = timeout; } catch (e) {}
            req.onreadystatechange = function () {
                if (req.readyState !== 4) return;
                if (req.status >= 200 && req.status < 300) {
                    var json;
                    try { json = JSON.parse(req.responseText); } catch (e) { return finish(null, 'parse'); }
                    finish(json);
                } else finish(null, 'http ' + req.status);
            };
            req.send(null);
        } catch (e) {
            finish(null, 'xhr');
        }
    }

    function manualSender(params) {
        return function (payload) {
            var p = params || {};
            var steps = ['before_complite', 'complite', 'after_complite', 'end'];
            for (var i = 0; i < steps.length; i++) {
                if (typeof p[steps[i]] !== 'function') continue;
                try {
                    if (steps[i] === 'end') p.end();
                    else p[steps[i]](payload);
                } catch (err) {
                    log(steps[i] + ' error: ' + (err && err.message));
                }
            }
        };
    }

    // ── обработчики событий запроса ─────────────────────────

    function replaceOrBlock(e, data, info) {
        var key = info.method + '/' + info.id;
        var label = key + info.sub;

        if (typeof e.abort !== 'function' || recentlyFailed(key)) {
            if (info.detail) data.blocked = true;
            return;
        }

        var send;
        try {
            send = e.abort();
        } catch (err) {
            if (info.detail) data.blocked = true;
            log('abort error for ' + label + ': ' + (err && err.message));
            return;
        }
        if (typeof send !== 'function') {
            log('abort() returned no sender for ' + label + ', delivering directly');
            send = manualSender(e.params);
        }

        var delivered = false;
        function deliver(payload) {
            if (delivered) return;
            delivered = true;
            try {
                send(payload);
            } catch (err) {
                log('deliver error: ' + (err && err.message));
            }
        }

        function fallback(reason, slow) {
            if (delivered) return;
            try {
                if (slow) failedAt[key] = now();
                log('refetch ' + label + ' failed (' + reason + ')');
                if (info.detail) data.blocked = true;
            } catch (err) {}
            deliver(data);
        }

        var urls = buildRefetchUrls(info);
        var idx = 0;
        var started = now();

        function tryNext(lastReason) {
            if (delivered) return;
            if (idx >= urls.length) {
                fallback(lastReason || 'no urls', lastReason === 'timeout' || now() - started >= SLOW_FAIL_MS);
                return;
            }
            var url = urls[idx++];
            var attemptStart = now();
            try {
                fetchJson(url, REFETCH_TIMEOUT, function (json) {
                    try {
                        if (!isGoodRefetch(json, info)) {
                            log('refetch ' + label + ' bad response from ' + hostOf(url));
                            return tryNext('bad response');
                        }
                        if (info.detail) normalizeCard(json, info.method);
                        delete failedAt[key];
                        log('refetch ' + label + ' ok via ' + hostOf(url));
                        deliver(json);
                    } catch (err) {
                        tryNext('exception: ' + (err && err.message));
                    }
                }, function (reason) {
                    log('refetch ' + label + ' error via ' + hostOf(url) + ': ' + reason + ' (' + (now() - attemptStart) + 'ms)');
                    tryNext(reason);
                });
            } catch (err) {
                tryNext('exception: ' + (err && err.message));
            }
        }

        tryNext('');
    }

    function handleSecuses(e) {
        if (!e || !e.params) return;
        var data = e.data;
        if (!isPlainObject(data)) return;

        var info = parseTmdbUrl(e.params.url);

        if (info && info.detail) {
            if (isUsableDetail(data)) normalizeCard(data, info.method);
            else replaceOrBlock(e, data, info);
            return;
        }

        if (info) {
            if (isBlockedStub(data)) replaceOrBlock(e, data, info);
            return;
        }

        if (isArray(data.results)) {
            if (data.blocked === true && data.results.length && isTmdbApiPath(e.params.url)) {
                data.blocked = false;
            }
            cleanListItems(data.results);
        }
    }

    function onRequestSecuses(e) {
        try {
            handleSecuses(e);
        } catch (err) {
            log('request_secuses error: ' + (err && err.message));
        }
    }

    function onRequestBefore(e) {
        try {
            var params = e && e.params;
            if (!params || typeof params.complite !== 'function' || params.complite[MARK]) return;

            var info = parseTmdbUrl(params.url);
            if (!info || !info.detail) return;

            var original = params.complite;
            var wrapped = function (data) {
                try {
                    if (isPlainObject(data)) {
                        if (isUsableDetail(data)) normalizeCard(data, info.method);
                        else data.blocked = true;
                    }
                } catch (err) {}
                return original.apply(this, arguments);
            };
            wrapped[MARK] = true;
            params.complite = wrapped;
        } catch (err) {
            log('request_before error: ' + (err && err.message));
        }
    }

    // ── установка ───────────────────────────────────────────

    function lockSettings() {
        try {
            var s = window.lampa_settings = window.lampa_settings || {};
            if (s === lockedSettings) return;
            s.disable_features = s.disable_features || {};
            s.disable_features.dmca = true;
            try {
                Object.defineProperty(s, 'dcma', {
                    get: function () { return false; },
                    set: function () {},
                    configurable: true,
                    enumerable: true
                });
            } catch (e) {
                s.dcma = false;
                setInterval(function () {
                    try { if (window.lampa_settings.dcma !== false) window.lampa_settings.dcma = false; } catch (er) {}
                }, 5000);
            }
            try {
                Object.defineProperty(s, 'lgbt', {
                    get: function () { return false; },
                    set: function () {},
                    configurable: true,
                    enumerable: true
                });
            } catch (e) {
                s.lgbt = false;
            }
            lockedSettings = s;
        } catch (e) {}
    }

    function patchParseCountries() {
        var L = window.Lampa;
        var src = L && L.Api && L.Api.sources && L.Api.sources.tmdb;
        if (!src || typeof src.parseCountries !== 'function') return false;
        if (src.parseCountries[MARK]) return true;

        var original = src.parseCountries;
        var wrapped = function () {
            var result;
            try {
                result = original.apply(this, arguments);
            } catch (e) {
                return [];
            }
            return isArray(result) ? result : [];
        };
        wrapped[MARK] = true;
        try { src.parseCountries = wrapped; } catch (e) { return false; }
        return src.parseCountries === wrapped;
    }

    function patchTmdbProxy() {
        var L = window.Lampa;
        var T = L && L.TMDB;
        if (!T || typeof T.api !== 'function' || typeof T.image !== 'function') return false;

        if (!T.api[MARK]) {
            var apiFn = function (url) {
                var clean = String(url || '').replace(/^\/+/, '');
                var base = TMDB_DIRECT + clean;
                if (isProxyEnabled()) {
                    var proxy = effectiveProxyHost('tmdb_proxy_api');
                    if (proxy) return proxy + '/' + base;
                }
                return base;
            };
            apiFn[MARK] = true;
            try { T.api = apiFn; } catch (e) { return false; }
        }

        if (!T.image[MARK]) {
            var imgFn = function (url) {
                var clean = String(url || '').replace(/^\/+/, '');
                var base = TMDB_IMG_DIRECT + clean;
                if (isProxyEnabled()) {
                    var proxy = effectiveProxyHost('tmdb_proxy_image');
                    if (proxy) return proxy + '/' + base;
                }
                return base;
            };
            imgFn[MARK] = true;
            try { T.image = imgFn; } catch (e) { return false; }
        }

        return !!(T.api[MARK] && T.image[MARK]);
    }

    function onApp(e) {
        try {
            if (e && e.type === 'ready') {
                installed.tmdbProxy = false;
                installAll();
            }
        } catch (err) {}
    }

    function installAll() {
        lockSettings();

        var L = window.Lampa;
        if (!L) return false;

        if (!installed.listeners && L.Listener && typeof L.Listener.follow === 'function') {
            L.Listener.follow('request_before', onRequestBefore);
            L.Listener.follow('request_secuses', onRequestSecuses);
            L.Listener.follow('app', onApp);
            installed.listeners = true;
        }

        if (!installed.utils && L.Utils) {
            try {
                L.Utils.dcma = function () { return false; };
                installed.utils = true;
            } catch (e) {}
        }

        if (!installed.parse) {
            try { installed.parse = patchParseCountries(); } catch (e) {}
        }

        if (!installed.tmdbProxy || !(L.TMDB && L.TMDB.api && L.TMDB.api[MARK])) {
            try { installed.tmdbProxy = patchTmdbProxy(); } catch (e) {}
        }

        return installed.listeners && installed.utils && installed.parse && installed.tmdbProxy;
    }

    var pollDelay = 50;
    var pollsAfterReady = 0;
    function poll() {
        var done = false;
        try { done = installAll(); } catch (e) {}
        if (done) return;
        if (window.appready && installed.listeners && ++pollsAfterReady > 60) return;
        pollDelay = Math.min(pollDelay * 2, 1000);
        setTimeout(poll, pollDelay);
    }

    poll();
})();
