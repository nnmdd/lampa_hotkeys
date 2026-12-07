// quality_memory.js — v1.0.0
(function () {
    'use strict';

    var PLUGIN_VERSION = '1.0.0';

    if (window.lampa_quality_memory_loaded) return;
    window.lampa_quality_memory_loaded = PLUGIN_VERSION;

    var STORAGE_KEY = 'release_video_quality_map';
    var MAX_ENTRIES = 2000;
    var PRUNE_TO = 1500;

    var currentReleaseKey = '';
    var savedGlobalQuality = null;
    var restoreGlobalTimer = null;
    var appliedLevelForPlay = false;

    function log() {
        var args = Array.prototype.slice.call(arguments);
        args.unshift('[QualityMemory]');
        console.log.apply(console, args);
    }

    function loadQualityMap() {
        var map = null;
        if (window.Lampa && Lampa.Storage) {
            var stored = Lampa.Storage.get(STORAGE_KEY, {});
            if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
                map = stored;
            }
        }
        if (!map) {
            try {
                var raw = window.localStorage.getItem(STORAGE_KEY);
                if (raw) {
                    var parsed = JSON.parse(raw);
                    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                        map = parsed;
                    }
                }
            } catch (e) {}
        }
        return map || {};
    }

    function saveQualityMap(map) {
        var keys = Object.keys(map);
        if (keys.length > MAX_ENTRIES) {
            keys.sort(function (a, b) {
                var ta = (map[a] && map[a].t) ? map[a].t : 0;
                var tb = (map[b] && map[b].t) ? map[b].t : 0;
                return tb - ta;
            });
            var trimmed = {};
            for (var i = 0; i < PRUNE_TO && i < keys.length; i++) {
                trimmed[keys[i]] = map[keys[i]];
            }
            map = trimmed;
        }

        if (window.Lampa && Lampa.Storage) {
            Lampa.Storage.set(STORAGE_KEY, map, true);
        } else {
            try {
                window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
            } catch (e) {}
        }
    }

    function getSavedQuality(key) {
        if (!key) return '';
        var map = loadQualityMap();
        var entry = map[key];
        if (!entry) return '';
        if (typeof entry === 'string') return entry;
        return entry.q ? String(entry.q) : '';
    }

    function setSavedQuality(key, qualityName) {
        if (!key || !qualityName) return;
        var map = loadQualityMap();
        map[key] = {
            q: String(qualityName),
            t: Date.now()
        };
        saveQualityMap(map);
        log('Saved quality', qualityName, 'for', key);
    }

    function getReleaseKey(data) {
        var card = (data && data.card) ? data.card : null;
        if (!card && window.Lampa && Lampa.Activity && typeof Lampa.Activity.active === 'function') {
            var act = Lampa.Activity.active();
            if (act && act.movie) card = act.movie;
        }

        if (card && card.id) {
            var type = (card.name || card.first_air_date) ? 'tv' : 'movie';
            return type + '_' + String(card.id);
        }

        if (data && data.torrent_hash) {
            return 'hash_' + String(data.torrent_hash);
        }

        var title = (data && (data.first_title || data.title)) ? String(data.first_title || data.title) : '';
        if (title && window.Lampa && Lampa.Utils && typeof Lampa.Utils.hash === 'function') {
            return 'title_' + String(Lampa.Utils.hash(title));
        }

        return '';
    }

    function extractQualityUrl(entry) {
        if (typeof entry === 'string') return entry;
        if (entry && typeof entry === 'object' && typeof entry.url === 'string') return entry.url;
        return '';
    }

    function findMatchingQualityKey(qualityObj, savedQuality) {
        if (!qualityObj || typeof qualityObj !== 'object' || Array.isArray(qualityObj)) return '';

        var savedStr = String(savedQuality || '').trim();
        if (!savedStr) return '';

        // 1. Exact key match (e.g. "1080p Ultra", "2160p HDR", "720p")
        if (Object.prototype.hasOwnProperty.call(qualityObj, savedStr)) {
            return savedStr;
        }

        // 2. Case-insensitive match
        var savedLower = savedStr.toLowerCase();
        var keys = Object.keys(qualityObj);
        var i;
        for (i = 0; i < keys.length; i++) {
            if (keys[i].toLowerCase() === savedLower) {
                return keys[i];
            }
        }

        // 3. Numeric resolution match (e.g. "1080p" <-> "1080" <-> "1080p (FHD)")
        var savedNum = parseInt(savedStr, 10);
        if (!isNaN(savedNum) && savedNum > 0) {
            for (i = 0; i < keys.length; i++) {
                if (parseInt(keys[i], 10) === savedNum) {
                    return keys[i];
                }
            }
        }

        return '';
    }

    function restoreGlobalDefault() {
        if (restoreGlobalTimer) {
            clearTimeout(restoreGlobalTimer);
            restoreGlobalTimer = null;
        }
        if (savedGlobalQuality !== null && window.Lampa && Lampa.Storage) {
            Lampa.Storage.set('video_quality_default', savedGlobalQuality, true);
            savedGlobalQuality = null;
        }
    }

    function onPlayerCreate(e) {
        restoreGlobalDefault();
        appliedLevelForPlay = false;

        var data = e && e.data ? e.data : null;
        if (!data) {
            currentReleaseKey = '';
            return;
        }

        currentReleaseKey = getReleaseKey(data);
        if (!currentReleaseKey) return;

        var savedQuality = getSavedQuality(currentReleaseKey);
        if (!savedQuality) return;

        if (data.quality && typeof data.quality === 'object' && !Array.isArray(data.quality)) {
            var matchedKey = findMatchingQualityKey(data.quality, savedQuality);
            if (matchedKey) {
                var matchedUrl = extractQualityUrl(data.quality[matchedKey]);
                if (matchedUrl) {
                    data.url = matchedUrl;

                    // Prevent Lampa's Player.play() from overwriting data.url with global video_quality_default
                    if (window.Lampa && Lampa.Storage) {
                        savedGlobalQuality = Lampa.Storage.get('video_quality_default', '1080');
                        Lampa.Storage.set('video_quality_default', '__quality_memory_exact__', true);
                        restoreGlobalTimer = setTimeout(restoreGlobalDefault, 50);
                    }

                    log('Applied saved quality', matchedKey, 'for', currentReleaseKey);
                }
            }
        }
    }

    function onPlayerStart() {
        restoreGlobalDefault();
    }

    function onPlayerLevels(e) {
        if (appliedLevelForPlay || !currentReleaseKey) return;

        var savedQuality = getSavedQuality(currentReleaseKey);
        if (!savedQuality || savedQuality.toLowerCase() === 'auto') return;

        var levels = Array.isArray(e) ? e : (e && Array.isArray(e.levels) ? e.levels : null);
        if (!levels || !levels.length) return;

        var savedLower = savedQuality.toLowerCase();
        var savedNum = parseInt(savedQuality, 10);
        var match = null;
        var i;

        for (i = 0; i < levels.length; i++) {
            var lv = levels[i];
            if (!lv) continue;
            var label = String(lv.quality || lv.title || '').toLowerCase();
            if (label === savedLower) {
                match = lv;
                break;
            }
        }

        if (!match && !isNaN(savedNum) && savedNum > 0) {
            for (i = 0; i < levels.length; i++) {
                var lv2 = levels[i];
                if (!lv2) continue;
                if (parseInt(lv2.quality || lv2.title, 10) === savedNum) {
                    match = lv2;
                    break;
                }
            }
        }

        if (match && !match.selected) {
            appliedLevelForPlay = true;
            for (i = 0; i < levels.length; i++) {
                if (levels[i]) {
                    levels[i].selected = false;
                    levels[i].enabled = false;
                }
            }
            match.enabled = true;
            match.selected = true;

            if (window.Lampa && Lampa.PlayerPanel && Lampa.PlayerPanel.render) {
                var qText = (Lampa.Utils && Lampa.Utils.qualityToText)
                    ? Lampa.Utils.qualityToText(match.quality || match.title)
                    : String(match.quality || match.title);
                Lampa.PlayerPanel.render().find('.player-panel__quality').text(qText);
            }
            log('Applied saved HLS level', match.quality || match.title, 'for', currentReleaseKey);
        }
    }

    function onPanelQualityChange(e) {
        if (!e || !e.name) return;

        if (!currentReleaseKey && window.Lampa && Lampa.Player && typeof Lampa.Player.playdata === 'function') {
            currentReleaseKey = getReleaseKey(Lampa.Player.playdata());
        }

        if (currentReleaseKey) {
            appliedLevelForPlay = true;
            setSavedQuality(currentReleaseKey, e.name);
        }
    }

    function onPlayerDestroy() {
        restoreGlobalDefault();
    }

    function onPlayerClose() {
        restoreGlobalDefault();
        currentReleaseKey = '';
        appliedLevelForPlay = false;
    }

    function initPlugin() {
        Lampa.Player.listener.follow('create', onPlayerCreate);
        Lampa.Player.listener.follow('start', onPlayerStart);
        Lampa.Player.listener.follow('destroy', onPlayerDestroy);
        Lampa.Player.listener.follow('close', onPlayerClose);

        if (Lampa.PlayerPanel && Lampa.PlayerPanel.listener) {
            Lampa.PlayerPanel.listener.follow('quality', onPanelQualityChange);
        }

        if (Lampa.PlayerVideo && Lampa.PlayerVideo.listener) {
            Lampa.PlayerVideo.listener.follow('levels', onPlayerLevels);
        }

        log('loaded v' + PLUGIN_VERSION);
    }

    if (window.appready) {
        initPlugin();
    } else {
        Lampa.Listener.follow('app', function (e) {
            if (e.type === 'ready') initPlugin();
        });
    }
})();
