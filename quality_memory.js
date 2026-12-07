// quality_memory.js — v2.1.0
// Сохраняет фильтр качества (4k / 1080p / 720p) в списке торрентов отдельно для каждого релиза
// + добавляет настройку «Качество торрентов по умолчанию» в Настройки -> Парсер
(function () {
    'use strict';

    var PLUGIN_VERSION = '2.1.0';

    if (window.lampa_torrent_quality_memory_loaded) return;
    window.lampa_torrent_quality_memory_loaded = PLUGIN_VERSION;

    var STORAGE_KEY = 'torrents_release_quality_map';
    var DEFAULT_QUALITY_KEY = 'torrents_default_quality';
    var MAX_ENTRIES = 2000;
    var PRUNE_TO = 1500;

    function log() {
        var args = Array.prototype.slice.call(arguments);
        args.unshift('[TorrentQualityMemory]');
        console.log.apply(console, args);
    }

    function cloneObj(src) {
        var out = {};
        if (!src || typeof src !== 'object') return out;
        for (var k in src) {
            if (Object.prototype.hasOwnProperty.call(src, k)) {
                out[k] = Array.isArray(src[k]) ? src[k].slice() : src[k];
            }
        }
        return out;
    }

    function toUniqueArray(val) {
        var arr = Array.isArray(val) ? val : (val ? [val] : []);
        var out = [];
        for (var i = 0; i < arr.length; i++) {
            var item = arr[i];
            if (item !== undefined && item !== null && item !== '' && out.indexOf(item) === -1) {
                out.push(item);
            }
        }
        return out;
    }

    function arraysEqualUnordered(a, b) {
        if (a.length !== b.length) return false;
        for (var i = 0; i < a.length; i++) {
            if (b.indexOf(a[i]) === -1) return false;
        }
        return true;
    }

    function getDefaultQualityArray() {
        var val = 'any';
        if (window.Lampa && Lampa.Storage) {
            val = String(Lampa.Storage.get(DEFAULT_QUALITY_KEY, 'any') || 'any');
        }
        if (val === '4k') return ['4k'];
        if (val === '1080p') return ['1080p'];
        if (val === '720p') return ['720p'];
        if (val === '4k_1080p') return ['4k', '1080p'];
        return [];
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

    function getReleaseCardId(comp, object) {
        if (object && object.movie && object.movie.id) {
            var type = (object.movie.number_of_seasons || object.movie.name || object.movie.first_air_date) ? 'tv' : 'movie';
            return String(object.movie.id) + ':' + type;
        }
        if (comp && typeof comp.cardID === 'function') {
            var cid = String(comp.cardID() || '');
            if (cid && cid.indexOf('undefined:') !== 0 && cid.indexOf('null:') !== 0) {
                return cid;
            }
        }
        var searchTitle = (object && (object.search || (object.movie && (object.movie.original_title || object.movie.title)))) || '';
        if (searchTitle && window.Lampa && Lampa.Utils && typeof Lampa.Utils.hash === 'function') {
            return 'search:' + String(Lampa.Utils.hash(String(searchTitle)));
        }
        return '';
    }

    function saveQualityForRelease(cid, qualityArr) {
        if (!cid) return;
        var map = loadQualityMap();
        var clean = toUniqueArray(qualityArr);
        var defArr = getDefaultQualityArray();
        var hasSaved = Object.prototype.hasOwnProperty.call(map, cid);

        if (arraysEqualUnordered(clean, defArr)) {
            if (!hasSaved) return;
            delete map[cid];
        } else {
            map[cid] = {
                q: clean,
                t: Date.now()
            };
        }

        saveQualityMap(map);
        log('Updated quality filter for', cid, '->', clean.length ? clean.join(', ') : 'any');
    }

    function registerSettings() {
        if (!window.Lampa || !Lampa.SettingsApi || typeof Lampa.SettingsApi.addParam !== 'function') return;

        Lampa.Lang.add({
            torrents_default_quality_title: {
                ru: 'Качество торрентов по умолчанию',
                en: 'Default torrent quality',
                uk: 'Якість торентів за замовчуванням'
            },
            torrents_default_quality_descr: {
                ru: 'Применяется к новым релизам, для которых ещё не выбрано своё качество в фильтре',
                en: 'Applied to new releases that do not have a saved quality filter yet',
                uk: 'Застосовується до нових релізів, для яких ще не вибрано власну якість у фільтрі'
            },
            torrents_default_quality_any: {
                ru: 'Любое',
                en: 'Any',
                uk: 'Будь-яка'
            }
        });

        Lampa.SettingsApi.addParam({
            component: 'parser',
            param: {
                name: DEFAULT_QUALITY_KEY,
                type: 'select',
                values: {
                    any: Lampa.Lang.translate('torrents_default_quality_any'),
                    '4k': '4K',
                    '1080p': '1080p',
                    '720p': '720p',
                    '4k_1080p': '4K + 1080p'
                },
                'default': 'any'
            },
            field: {
                name: Lampa.Lang.translate('torrents_default_quality_title'),
                description: Lampa.Lang.translate('torrents_default_quality_descr')
            }
        });
    }

    function initPlugin() {
        registerSettings();

        var origTorrents = Lampa.Component.get('torrents');
        if (!origTorrents) {
            log('torrents component not found');
            return;
        }

        Lampa.Component.add('torrents', function (object) {
            var comp = new origTorrents(object);
            var origGetFilterData = comp.getFilterData;
            var origSetFilterData = comp.setFilterData;

            comp.getFilterData = function () {
                var base = (typeof origGetFilterData === 'function')
                    ? origGetFilterData.apply(comp, arguments)
                    : {};
                var data = cloneObj(base);
                var cid = getReleaseCardId(comp, object);
                var savedMap = loadQualityMap();

                if (cid && Object.prototype.hasOwnProperty.call(savedMap, cid)) {
                    var entry = savedMap[cid];
                    data.quality = toUniqueArray(entry && entry.q !== undefined ? entry.q : entry);
                } else {
                    data.quality = getDefaultQualityArray();
                }

                return data;
            };

            comp.setFilterData = function (filterData) {
                var data = cloneObj(filterData);
                var cid = getReleaseCardId(comp, object);
                var quality = toUniqueArray(data.quality);
                data.quality = quality;

                saveQualityForRelease(cid, quality);

                // Не даём качеству этого релиза перезаписать глобальный torrents_filter для остальных релизов
                var prevGlobal = Lampa.Storage.get('torrents_filter', '{}');
                var prevGlobalHasQuality = prevGlobal && typeof prevGlobal === 'object' && Object.prototype.hasOwnProperty.call(prevGlobal, 'quality');
                var prevGlobalQuality = prevGlobalHasQuality ? prevGlobal.quality : undefined;

                if (typeof origSetFilterData === 'function') {
                    origSetFilterData.call(comp, data);
                }

                var afterGlobal = Lampa.Storage.get('torrents_filter', '{}');
                if (afterGlobal && typeof afterGlobal === 'object') {
                    var cleanGlobal = cloneObj(afterGlobal);
                    if (prevGlobalHasQuality) {
                        cleanGlobal.quality = prevGlobalQuality;
                    } else {
                        delete cleanGlobal.quality;
                    }
                    Lampa.Storage.set('torrents_filter', cleanGlobal, true);
                }
            };

            return comp;
        });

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
