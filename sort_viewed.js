// sort_viewed.js — v2.2.0
(function () {
    'use strict';

    var PLUGIN_VERSION = '2.2.0';
    var STORAGE_KEY = 'torrents_viewed_on_top';
    var TIMESTAMPS_KEY = 'torrents_viewed_timestamps';
    var MAX_TIMESTAMPS = 2000;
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

    function loadTimestamps() {
        var map = null;
        if (window.Lampa && Lampa.Storage) {
            var stored = Lampa.Storage.get(TIMESTAMPS_KEY, {});
            if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
                map = stored;
            }
        }
        if (!map) {
            try {
                var raw = window.localStorage.getItem(TIMESTAMPS_KEY);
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

    function saveTimestamps(map) {
        var keys = Object.keys(map);
        if (keys.length > MAX_TIMESTAMPS) {
            keys.sort(function (a, b) {
                return (map[b] || 0) - (map[a] || 0);
            });
            var trimmed = {};
            for (var i = 0; i < PRUNE_TO && i < keys.length; i++) {
                trimmed[keys[i]] = map[keys[i]];
            }
            map = trimmed;
        }

        if (window.Lampa && Lampa.Storage) {
            Lampa.Storage.set(TIMESTAMPS_KEY, map, true);
        } else {
            try {
                window.localStorage.setItem(TIMESTAMPS_KEY, JSON.stringify(map));
            } catch (e) {}
        }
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
            }
        });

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
