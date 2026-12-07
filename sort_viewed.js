// sort_viewed.js — v2.3.0
// 1) Просмотренные раздачи сверху с сортировкой по дате последнего открытия
// 2) Индивидуальное сохранение фильтра качества для каждого релиза + качество по умолчанию (Настройки -> Парсер)
(function () {
    'use strict';

    var PLUGIN_VERSION = '2.3.0';
    var STORAGE_KEY = 'torrents_viewed_on_top';
    var TIMESTAMPS_KEY = 'torrents_viewed_timestamps';
    var QUALITY_MAP_KEY = 'torrents_release_quality_map';
    var DEFAULT_QUALITY_KEY = 'torrents_default_quality';
    var MAX_ENTRIES = 2000;
    var PRUNE_TO = 1500;

    function isViewedOnTopEnabled() {
        if (window.Lampa && Lampa.Storage) {
            var val = Lampa.Storage.get(STORAGE_KEY, 'true');
            return val === true || val === 'true';
        }
        try {
            var raw = window.localStorage.getItem(STORAGE_KEY);
            if (raw === null || raw === undefined || raw === '') return true;
            return raw === 'true';
        } catch (e) {
            return true;
        }
    }

    function setViewedOnTopEnabled(enabled) {
        var val = enabled ? 'true' : 'false';
        if (window.Lampa && Lampa.Storage) {
            Lampa.Storage.set(STORAGE_KEY, val);
        }
        try {
            window.localStorage.setItem(STORAGE_KEY, val);
        } catch (e) {}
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

    function loadJsonMap(storageKey) {
        var map = null;
        if (window.Lampa && Lampa.Storage) {
            var stored = Lampa.Storage.get(storageKey, {});
            if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
                map = stored;
            }
        }
        if (!map) {
            try {
                var raw = window.localStorage.getItem(storageKey);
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

    function saveJsonMap(storageKey, map, getTimeFn) {
        var keys = Object.keys(map);
        if (keys.length > MAX_ENTRIES) {
            keys.sort(function (a, b) {
                return (getTimeFn(map[b]) || 0) - (getTimeFn(map[a]) || 0);
            });
            var trimmed = {};
            for (var i = 0; i < PRUNE_TO && i < keys.length; i++) {
                trimmed[keys[i]] = map[keys[i]];
            }
            map = trimmed;
        }

        if (window.Lampa && Lampa.Storage) {
            Lampa.Storage.set(storageKey, map, true);
        } else {
            try {
                window.localStorage.setItem(storageKey, JSON.stringify(map));
            } catch (e) {}
        }
    }

    function loadTimestamps() {
        return loadJsonMap(TIMESTAMPS_KEY);
    }

    function saveTimestamps(map) {
        saveJsonMap(TIMESTAMPS_KEY, map, function (v) { return Number(v) || 0; });
    }

    function loadQualityMap() {
        return loadJsonMap(QUALITY_MAP_KEY);
    }

    function saveQualityMap(map) {
        saveJsonMap(QUALITY_MAP_KEY, map, function (v) { return (v && v.t) ? v.t : 0; });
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
    }

    function getItemHashes(item) {
        var hashes = [];
        if (!item) return hashes;

        if (item.hash) {
            hashes.push(String(item.hash));
        }
        var title = item.Title || item.title || '';
        if (title && window.Lampa && Lampa.Utils && typeof Lampa.Utils.hash === 'function') {
            var th = String(Lampa.Utils.hash(title));
            if (hashes.indexOf(th) === -1) hashes.push(th);
        }
        return hashes;
    }

    function recordTorrentOpened(item) {
        var hashes = getItemHashes(item);
        if (!hashes.length) return;

        var map = loadTimestamps();
        var now = Date.now();
        for (var i = 0; i < hashes.length; i++) {
            map[hashes[i]] = now;
        }
        saveTimestamps(map);
    }

    function findInArray(arr, predicate) {
        if (!Array.isArray(arr)) return null;
        for (var i = 0; i < arr.length; i++) {
            if (predicate(arr[i], i)) return arr[i];
        }
        return null;
    }

    function registerDefaultQualitySetting() {
        if (!window.Lampa || !Lampa.SettingsApi || typeof Lampa.SettingsApi.addParam !== 'function') return;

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
        if (window.lampa_sort_viewed_plugin) return;
        window.lampa_sort_viewed_plugin = PLUGIN_VERSION;

        Lampa.Lang.add({
            torrent_viewed_on_top_title: {
                ru: 'Опции',
                en: 'Options',
                uk: 'Опції'
            },
            torrent_viewed_on_top: {
                ru: 'Просмотренные сверху',
                en: 'Viewed on top',
                uk: 'Переглянуті зверху'
            },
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

        registerDefaultQualitySetting();

        var activeTorrentsComp = null;
        var lastParserData = null;

        function buildViewedIndexMap() {
            var viewedList = Lampa.Storage.cache('torrents_view', 5000, []);
            var map = {};
            if (Array.isArray(viewedList)) {
                for (var i = 0; i < viewedList.length; i++) {
                    map[String(viewedList[i])] = i + 1;
                }
            }
            return map;
        }

        function getViewedInfo(item, viewedIndexMap, timestamps) {
            if (!item) return null;

            var hashes = getItemHashes(item);
            var viewIdx = 0;
            var ts = 0;

            for (var i = 0; i < hashes.length; i++) {
                var h = hashes[i];
                if (viewedIndexMap[h] && viewedIndexMap[h] > viewIdx) {
                    viewIdx = viewedIndexMap[h];
                }
                if (timestamps[h] && timestamps[h] > ts) {
                    ts = Number(timestamps[h]) || 0;
                }
            }

            if (item.viewed || viewIdx > 0 || ts > 0) {
                item.viewed = true;
                return {
                    item: item,
                    ts: ts,
                    viewIdx: viewIdx
                };
            }
            return null;
        }

        // 0. Запоминаем время последнего открытия каждой раздачи
        if (Lampa.Torrent && typeof Lampa.Torrent.start === 'function') {
            var origTorrentStart = Lampa.Torrent.start;
            Lampa.Torrent.start = function (element, movie) {
                recordTorrentOpened(element);
                return origTorrentStart.apply(this, arguments);
            };
        }

        // 1. Перехватываем Lampa.Parser.get
        if (Lampa.Parser && typeof Lampa.Parser.get === 'function') {
            var origParserGet = Lampa.Parser.get;

            Lampa.Parser.get = function (params, oncomplite, onerror) {
                return origParserGet.call(this, params, function (data) {
                    lastParserData = data;
                    if (params && typeof params === 'object') {
                        params._torrents_results = data;
                    }
                    if (oncomplite) oncomplite(data);
                }, onerror);
            };
        }

        // 2. Оборачиваем компонент 'torrents'
        var origTorrents = Lampa.Component.get('torrents');

        if (origTorrents) {
            Lampa.Component.add('torrents', function (object) {
                var comp = new origTorrents(object);
                activeTorrentsComp = comp;

                var origSortWithPopular = comp.sortWithPopular;
                var origSortWithViewed = comp.sortWithViewed;
                var origGetFilterData = comp.getFilterData;
                var origSetFilterData = comp.setFilterData;
                var isSorting = false;

                function getResultsData() {
                    if (object && object._torrents_results && Array.isArray(object._torrents_results.Results)) {
                        return object._torrents_results;
                    }
                    if (lastParserData && Array.isArray(lastParserData.Results)) {
                        return lastParserData;
                    }
                    return null;
                }

                // Индивидуальный фильтр качества для каждого релиза + качество по умолчанию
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

                function moveViewedToTop() {
                    if (!isViewedOnTopEnabled()) return;

                    var data = getResultsData();
                    if (!data || !data.Results.length) return;

                    var viewedIndexMap = buildViewedIndexMap();
                    var timestamps = loadTimestamps();
                    var viewedEntries = [];
                    var otherItems = [];

                    for (var i = 0; i < data.Results.length; i++) {
                        var item = data.Results[i];
                        var info = getViewedInfo(item, viewedIndexMap, timestamps);
                        if (info) {
                            info.origIdx = i;
                            viewedEntries.push(info);
                        } else {
                            otherItems.push(item);
                        }
                    }

                    if (!viewedEntries.length) return;

                    // Просмотренные сортируем по дате последнего открытия (самый свежий — первым),
                    // для старых записей без timestamp используем порядок в torrents_view
                    viewedEntries.sort(function (a, b) {
                        if (b.ts !== a.ts) return b.ts - a.ts;
                        if (b.viewIdx !== a.viewIdx) return b.viewIdx - a.viewIdx;
                        return a.origIdx - b.origIdx;
                    });

                    var currentSort = Lampa.Storage.get('torrents_sort', 'Seeders');
                    if (currentSort === 'viewed') {
                        otherItems.sort(function (a, b) {
                            return (b.Seeders || 0) - (a.Seeders || 0);
                        });
                    }

                    var k = 0;
                    for (var v = 0; v < viewedEntries.length; v++) {
                        data.Results[k++] = viewedEntries[v].item;
                    }
                    for (var o = 0; o < otherItems.length; o++) {
                        data.Results[k++] = otherItems[o];
                    }
                }

                comp.sortWithViewed = function () {
                    if (isSorting) return;
                    isSorting = true;
                    try {
                        if (!isViewedOnTopEnabled()) {
                            if (typeof origSortWithViewed === 'function') {
                                origSortWithViewed.apply(comp, arguments);
                            }
                        } else {
                            moveViewedToTop();
                        }
                    } finally {
                        isSorting = false;
                    }
                };

                comp.sortWithPopular = function () {
                    if (isSorting) return;
                    isSorting = true;
                    try {
                        if (typeof origSortWithPopular === 'function') {
                            origSortWithPopular.apply(comp, arguments);
                        }
                        if (isViewedOnTopEnabled()) {
                            moveViewedToTop();
                        }
                    } finally {
                        isSorting = false;
                    }
                };

                if (typeof comp.sortResults !== 'function') {
                    comp.sortResults = function (need) {
                        var data = getResultsData();
                        if (data) {
                            var sortKey = (need === 'popular' || need === 'viewed' || !need) ? 'Seeders' : need;
                            data.Results.sort(function (c, b) {
                                var valC = c[sortKey] || 0;
                                var valB = b[sortKey] || 0;
                                if (valC < valB) return 1;
                                if (valC > valB) return -1;
                                return 0;
                            });
                        }
                        moveViewedToTop();
                    };
                }

                comp._resortByPlugin = function (activeSortKey) {
                    var currentSort = activeSortKey || Lampa.Storage.get('torrents_sort', 'Seeders');
                    if (typeof comp.sortResults === 'function') {
                        comp.sortResults(currentSort);
                    }
                    if (typeof comp.applyFilter === 'function') {
                        comp.applyFilter();
                    }
                };

                var origDestroy = comp.destroy;
                comp.destroy = function () {
                    if (activeTorrentsComp === comp) {
                        activeTorrentsComp = null;
                    }
                    if (origDestroy) return origDestroy.apply(this, arguments);
                };

                return comp;
            });
        }

        // 3. Инжектим чекбокс в меню сортировки торрентов
        function injectSortMenuOption(active) {
            if (!active || !Array.isArray(active.items)) return;

            var isTorrentSortMenu = Boolean(findInArray(active.items, function (item) {
                return item && (item.sort === 'Seeders' || item.sort === 'PublisTime');
            }));

            if (!isTorrentSortMenu) return;

            var existingToggle = findInArray(active.items, function (item) {
                return item && item.viewed_top_toggle;
            });

            if (!existingToggle) {
                active.items.push({
                    title: Lampa.Lang.translate('torrent_viewed_on_top_title'),
                    separator: true,
                    viewed_top_separator: true
                });

                active.items.push({
                    title: Lampa.Lang.translate('torrent_viewed_on_top'),
                    checkbox: true,
                    checked: isViewedOnTopEnabled(),
                    noselect: true,
                    viewed_top_toggle: true,
                    onCheck: function (item) {
                        setViewedOnTopEnabled(Boolean(item.checked));

                        var selectedSortItem = findInArray(active.items, function (i) {
                            return i && i.sort && i.selected;
                        });
                        var sortKey = selectedSortItem ? selectedSortItem.sort : Lampa.Storage.get('torrents_sort', 'Seeders');

                        if (activeTorrentsComp && typeof activeTorrentsComp._resortByPlugin === 'function') {
                            activeTorrentsComp._resortByPlugin(sortKey);
                        }
                    }
                });
            } else {
                existingToggle.checked = isViewedOnTopEnabled();
            }
        }

        if (Lampa.Select && Lampa.Select.listener) {
            Lampa.Select.listener.follow('preshow', function (e) {
                if (e && e.active) injectSortMenuOption(e.active);
            });
        } else if (Lampa.Select && typeof Lampa.Select.show === 'function') {
            var origSelectShow = Lampa.Select.show;
            Lampa.Select.show = function (params) {
                injectSortMenuOption(params);
                return origSelectShow.apply(this, arguments);
            };
        }

        console.log('[SortViewed] loaded v' + PLUGIN_VERSION);
    }

    if (window.appready) {
        initPlugin();
    } else {
        Lampa.Listener.follow('app', function (e) {
            if (e.type === 'ready') initPlugin();
        });
    }
})();
