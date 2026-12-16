// continue_source.js — v1.0.1
// Opens the last used source (last torrent file list or last online plugin)
// when pressing "Continue" in the "Watch history by days" side panel.
(function () {
    'use strict';

    var PLUGIN_VERSION = '1.0.1';
    var STORAGE_KEY = 'continue_last_source_v1';
    var MAX_ITEMS = 300;

    if (window.lampa_continue_source_loaded) return;
    window.lampa_continue_source_loaded = PLUGIN_VERSION;

    var IGNORED_COMPONENTS = {
        full: true,
        main: true,
        category: true,
        category_full: true,
        favorite: true,
        watch_history: true,
        bookmarks: true,
        search: true,
        settings: true,
        torrents: true,
        mytorrents: true,
        person: true,
        actor: true,
        company: true,
        collections: true,
        subscribes: true,
        timetable: true,
        relise: true,
        feed: true,
        extensions: true,
        plugins: true,
        console: true,
        notsupported: true,
        empty: true,
        about: true,
        episodes: true,
        discuss: true,
        recomend: true,
        shots: true,
        sport: true,
        tsarea: true,
        engineer: true,
        iptv: true
    };

    var MOVIE_META_KEYS = [
        'id',
        'title',
        'name',
        'original_title',
        'original_name',
        'release_date',
        'first_air_date',
        'poster_path',
        'backdrop_path',
        'source',
        'imdb_id',
        'kinopoisk_id',
        'number_of_seasons',
        'number_of_episodes',
        'vote_average',
        'original_language'
    ];

    var interceptContinue = false;
    var bypassNextContinue = false;

    function isTvCard(card) {
        if (!card) return false;
        return Boolean(
            card.original_name ||
            card.name ||
            card.first_air_date ||
            card.number_of_seasons ||
            (card.seasons && card.seasons.length)
        );
    }

    function getCardKey(card) {
        if (!card || !card.id) return '';
        return (isTvCard(card) ? 'tv_' : 'movie_') + String(card.id);
    }

    function getAltCardKey(card) {
        if (!card || !card.id) return '';
        return (isTvCard(card) ? 'movie_' : 'tv_') + String(card.id);
    }

    function loadStore() {
        var raw = Lampa.Storage.get(STORAGE_KEY, {});
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
            return {};
        }
        return raw;
    }

    function pruneStore(store) {
        var keys = Object.keys(store);
        if (keys.length <= MAX_ITEMS) return store;

        keys.sort(function (a, b) {
            var ta = store[a] && store[a].ts ? store[a].ts : 0;
            var tb = store[b] && store[b].ts ? store[b].ts : 0;
            return tb - ta;
        });

        var next = {};
        for (var i = 0; i < MAX_ITEMS; i++) {
            next[keys[i]] = store[keys[i]];
        }
        return next;
    }

    function saveRecord(card, record) {
        var key = getCardKey(card);
        if (!key) return;

        var store = loadStore();
        record.ts = Date.now();
        store[key] = record;

        var altKey = getAltCardKey(card);
        if (altKey && store[altKey]) {
            delete store[altKey];
        }

        store = pruneStore(store);
        Lampa.Storage.set(STORAGE_KEY, store);
    }

    function getRecord(card) {
        var key = getCardKey(card);
        if (!key) return null;

        var store = loadStore();
        if (store[key]) return store[key];

        var altKey = getAltCardKey(card);
        if (altKey && store[altKey]) return store[altKey];

        return null;
    }

    function pickMovieMeta(movie) {
        if (!movie || typeof movie !== 'object') return null;

        var meta = {};
        for (var i = 0; i < MOVIE_META_KEYS.length; i++) {
            var k = MOVIE_META_KEYS[i];
            if (movie[k] !== undefined && movie[k] !== null && movie[k] !== '') {
                meta[k] = movie[k];
            }
        }
        return meta;
    }

    function mergeMovie(card, savedMeta) {
        var merged = {};
        var k;

        if (savedMeta && typeof savedMeta === 'object') {
            for (k in savedMeta) {
                if (Object.prototype.hasOwnProperty.call(savedMeta, k)) {
                    merged[k] = savedMeta[k];
                }
            }
        }

        if (card && typeof card === 'object') {
            for (k in card) {
                if (Object.prototype.hasOwnProperty.call(card, k)) {
                    var val = card[k];
                    if (val !== undefined && val !== null && val !== '') {
                        merged[k] = val;
                    }
                }
            }
        }

        return merged;
    }

    function cloneSafe(value, depth, seen) {
        if (depth > 4) return undefined;
        if (value === null || value === undefined) return value;

        var type = typeof value;
        if (type === 'string' || type === 'number' || type === 'boolean') {
            return value;
        }
        if (type === 'function') return undefined;

        if (typeof Node !== 'undefined' && value instanceof Node) return undefined;
        if (typeof jQuery !== 'undefined' && value instanceof jQuery) return undefined;

        if (seen.indexOf(value) !== -1) return undefined;
        seen.push(value);

        var i;
        if (Array.isArray(value)) {
            var arr = [];
            var maxLen = Math.min(value.length, 50);
            for (i = 0; i < maxLen; i++) {
                var item = cloneSafe(value[i], depth + 1, seen);
                if (item !== undefined) arr.push(item);
            }
            return arr;
        }

        var out = {};
        var keys = Object.keys(value);
        for (i = 0; i < keys.length; i++) {
            var key = keys[i];
            if (key === 'activity' || key === 'component_object') continue;
            var cloned = cloneSafe(value[key], depth + 1, seen);
            if (cloned !== undefined) out[key] = cloned;
        }
        return out;
    }

    function sanitizeActivityObject(obj) {
        var out = {};
        var keys = Object.keys(obj);
        var seen = [obj];

        for (var i = 0; i < keys.length; i++) {
            var k = keys[i];
            if (k === 'movie' || k === 'card' || k === 'activity' || k === 'component_object') {
                continue;
            }
            var val = cloneSafe(obj[k], 1, seen);
            if (val !== undefined) {
                out[k] = val;
            }
        }

        return out;
    }

    function getActiveMovie() {
        try {
            var active = Lampa.Activity && Lampa.Activity.active ? Lampa.Activity.active() : null;
            if (!active) return null;
            return active.movie || active.card || null;
        } catch (e) {
            return null;
        }
    }

    function compactFfprobe(raw) {
        if (!raw) return null;
        var streams = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.streams) ? raw.streams : null);
        if (!streams || !streams.length) return null;

        var out = [];
        var maxStreams = Math.min(streams.length, 60);
        for (var i = 0; i < maxStreams; i++) {
            var s = streams[i];
            if (!s || typeof s !== 'object') continue;
            var item = {};
            if (s.codec_type) item.codec_type = s.codec_type;
            if (s.codec_name) item.codec_name = s.codec_name;
            if (s.profile) item.profile = s.profile;
            if (s.channels) item.channels = s.channels;
            if (s.channel_layout) item.channel_layout = s.channel_layout;
            if (s.width) item.width = s.width;
            if (s.height) item.height = s.height;
            if (s.bit_rate) item.bit_rate = s.bit_rate;
            if (s.duration) item.duration = s.duration;
            if (s.is_avc) item.is_avc = s.is_avc;

            if (s.tags && typeof s.tags === 'object') {
                var tags = {};
                var tagKeys = ['language', 'LANGUAGE', 'title', 'TITLE', 'name', 'NAME', 'handler_name', 'DURATION', 'BPS'];
                var hasTag = false;
                for (var t = 0; t < tagKeys.length; t++) {
                    var tk = tagKeys[t];
                    if (s.tags[tk] !== undefined && s.tags[tk] !== null && s.tags[tk] !== '') {
                        tags[tk] = s.tags[tk];
                        hasTag = true;
                    }
                }
                if (hasTag) item.tags = tags;
            }

            if (s.disposition && typeof s.disposition === 'object') {
                var disp = {};
                var dispKeys = ['default', 'forced', 'hearing_impaired', 'comment'];
                var hasDisp = false;
                for (var d = 0; d < dispKeys.length; d++) {
                    var dk = dispKeys[d];
                    if (s.disposition[dk]) {
                        disp[dk] = s.disposition[dk];
                        hasDisp = true;
                    }
                }
                if (hasDisp) item.disposition = disp;
            }

            out.push(item);
        }

        return out.length ? out : null;
    }

    function hookTorrent() {
        if (!Lampa.Torrent) return;

        if (typeof Lampa.Torrent.start === 'function' && !Lampa.Torrent.start._continueSourceWrapped) {
            var origStart = Lampa.Torrent.start;
            Lampa.Torrent.start = function (element, movie) {
                try {
                    var targetMovie = (movie && movie.id) ? movie : getActiveMovie();
                    if (targetMovie && targetMovie.id && element && (element.MagnetUri || element.Link)) {
                        var torrentData = {
                            title: element.title || '',
                            MagnetUri: element.MagnetUri || '',
                            Link: element.Link || '',
                            poster: element.poster || ''
                        };
                        var compactProbe = compactFfprobe(element.ffprobe);
                        if (compactProbe) {
                            torrentData.ffprobe = compactProbe;
                        }
                        saveRecord(targetMovie, {
                            type: 'torrent',
                            label: element.title || 'Torrent',
                            torrent: torrentData,
                            movie: pickMovieMeta(targetMovie)
                        });
                    }
                } catch (e) {
                    console.log('[ContinueSource] Torrent.start hook error:', e);
                }

                return origStart.apply(this, arguments);
            };
            Lampa.Torrent.start._continueSourceWrapped = true;
        }

        if (typeof Lampa.Torrent.open === 'function' && !Lampa.Torrent.open._continueSourceWrapped) {
            var origOpen = Lampa.Torrent.open;
            Lampa.Torrent.open = function (hash, movie) {
                try {
                    var targetMovie = (movie && movie.id) ? movie : getActiveMovie();
                    if (targetMovie && targetMovie.id && hash) {
                        var existing = getRecord(targetMovie);
                        if (existing && existing.type === 'torrent' && existing.torrent && (existing.torrent.MagnetUri || existing.torrent.Link)) {
                            existing.hash = hash;
                            existing.movie = pickMovieMeta(targetMovie) || existing.movie;
                            saveRecord(targetMovie, existing);
                        } else {
                            saveRecord(targetMovie, {
                                type: 'torrent',
                                label: 'Torrent',
                                hash: hash,
                                movie: pickMovieMeta(targetMovie)
                            });
                        }
                    }
                } catch (e) {
                    console.log('[ContinueSource] Torrent.open hook error:', e);
                }

                return origOpen.apply(this, arguments);
            };
            Lampa.Torrent.open._continueSourceWrapped = true;
        }
    }

    function hookPlayerTorrentHash() {
        if (!Lampa.Player || !Lampa.Player.listener) return;

        Lampa.Player.listener.follow('start', function (data) {
            try {
                if (!data || !data.torrent_hash) return;
                var movie = (data.card && data.card.id)
                    ? data.card
                    : ((data.movie && data.movie.id) ? data.movie : getActiveMovie());
                if (!movie || !movie.id) return;

                var existing = getRecord(movie);
                var playerProbe = compactFfprobe(data.ffprobe);
                if (existing && existing.type === 'torrent') {
                    existing.hash = data.torrent_hash;
                    if (playerProbe && existing.torrent && !existing.torrent.ffprobe) {
                        existing.torrent.ffprobe = playerProbe;
                    }
                    if (!existing.movie) existing.movie = pickMovieMeta(movie);
                    saveRecord(movie, existing);
                } else {
                    saveRecord(movie, {
                        type: 'torrent',
                        label: data.title || 'Torrent',
                        hash: data.torrent_hash,
                        movie: pickMovieMeta(movie)
                    });
                }
            } catch (e) {
                console.log('[ContinueSource] Player start hook error:', e);
            }
        });
    }

    function hookOnlineActivity() {
        if (!Lampa.Listener) return;

        Lampa.Listener.follow('activity', function (e) {
            try {
                if (!e || (e.type !== 'start' && e.type !== 'create')) return;
                var obj = e.object;
                if (!obj || !obj.component) return;
                if (IGNORED_COMPONENTS[obj.component]) return;

                var hasCardField = Boolean(!obj.movie && obj.card && obj.card.id);
                var movie = (obj.movie && obj.movie.id) ? obj.movie : (hasCardField ? obj.card : null);
                if (!movie || !movie.id) return;

                saveRecord(movie, {
                    type: 'online',
                    label: obj.title || obj.component,
                    useCardField: hasCardField,
                    activity: sanitizeActivityObject(obj),
                    movie: pickMovieMeta(movie)
                });
            } catch (err) {
                console.log('[ContinueSource] Activity hook error:', err);
            }
        });
    }

    function openLastSource(card) {
        var rec = getRecord(card);
        if (!rec) return false;

        var mergedMovie = mergeMovie(card, rec.movie);

        if (rec.type === 'torrent') {
            if (rec.torrent && (rec.torrent.MagnetUri || rec.torrent.Link) && Lampa.Torrent && Lampa.Torrent.start) {
                console.log('[ContinueSource] Opening last torrent via Torrent.start:', rec.torrent.title || rec.label);
                var startObj = {
                    title: rec.torrent.title || mergedMovie.title || mergedMovie.name || '',
                    MagnetUri: rec.torrent.MagnetUri || '',
                    Link: rec.torrent.Link || '',
                    poster: rec.torrent.poster || ''
                };
                if (rec.torrent.ffprobe) {
                    startObj.ffprobe = rec.torrent.ffprobe;
                }
                Lampa.Torrent.start(startObj, mergedMovie);
                return true;
            }
            if (rec.hash && Lampa.Torrent && Lampa.Torrent.open) {
                console.log('[ContinueSource] Opening last torrent via Torrent.open:', rec.hash);
                Lampa.Torrent.open(rec.hash, mergedMovie);
                return true;
            }
            return false;
        }

        if (rec.type === 'online' && rec.activity && rec.activity.component) {
            var compName = rec.activity.component;
            if (!Lampa.Component || !Lampa.Component.get || !Lampa.Component.get(compName)) {
                console.log('[ContinueSource] Online component not available:', compName);
                return false;
            }

            var pushObj = {};
            var keys = Object.keys(rec.activity);
            for (var i = 0; i < keys.length; i++) {
                pushObj[keys[i]] = rec.activity[keys[i]];
            }

            pushObj.component = compName;
            pushObj.page = 1;
            if (rec.useCardField) {
                pushObj.card = mergedMovie;
            } else {
                pushObj.movie = mergedMovie;
            }

            console.log('[ContinueSource] Opening last online component:', compName);
            Lampa.Activity.push(pushObj);
            return true;
        }

        return false;
    }

    function isWatchHistoryPanelParams(params) {
        if (!params || !Array.isArray(params.items)) return false;

        for (var i = 0; i < params.items.length; i++) {
            var item = params.items[i];
            if (item && item.open && item.html && item.html.hasClass && item.html.hasClass('watch-history-days__continue')) {
                return true;
            }
        }
        return false;
    }

    function hookWatchHistoryContinue() {
        if (Lampa.Select && typeof Lampa.Select.show === 'function' && !Lampa.Select.show._continueSourceWrapped) {
            var origShow = Lampa.Select.show;
            Lampa.Select.show = function (params) {
                try {
                    if (isWatchHistoryPanelParams(params) && typeof params.onSelect === 'function') {
                        var origOnSelect = params.onSelect;

                        // Long press on "Continue" opens the standard movie card
                        for (var i = 0; i < params.items.length; i++) {
                            var it = params.items[i];
                            if (it && it.open && it.html && it.html.on) {
                                (function (itemObj) {
                                    itemObj.html.on('hover:long', function () {
                                        bypassNextContinue = true;
                                        if (Lampa.Select && Lampa.Select.close) {
                                            Lampa.Select.close();
                                        }
                                        origOnSelect(itemObj);
                                    });
                                })(it);
                            }
                        }

                        params.onSelect = function (a) {
                            if (a && a.open) {
                                if (bypassNextContinue) {
                                    bypassNextContinue = false;
                                    return origOnSelect.apply(this, arguments);
                                }
                                interceptContinue = true;
                                try {
                                    return origOnSelect.apply(this, arguments);
                                } finally {
                                    interceptContinue = false;
                                }
                            }
                            return origOnSelect.apply(this, arguments);
                        };
                    }
                } catch (e) {
                    console.log('[ContinueSource] Select.show hook error:', e);
                }

                return origShow.apply(this, arguments);
            };
            Lampa.Select.show._continueSourceWrapped = true;
        }

        if (Lampa.Router && typeof Lampa.Router.call === 'function' && !Lampa.Router.call._continueSourceWrapped) {
            var origRouterCall = Lampa.Router.call;
            Lampa.Router.call = function (name, data) {
                if (interceptContinue && name === 'full' && data && data.id) {
                    interceptContinue = false;
                    try {
                        if (openLastSource(data)) {
                            return;
                        }
                    } catch (e) {
                        console.log('[ContinueSource] openLastSource error:', e);
                    }
                }
                return origRouterCall.apply(this, arguments);
            };
            Lampa.Router.call._continueSourceWrapped = true;
        }
    }

    function init() {
        hookTorrent();
        hookPlayerTorrentHash();
        hookOnlineActivity();
        hookWatchHistoryContinue();
        console.log('[ContinueSource] loaded v' + PLUGIN_VERSION);
    }

    if (window.appready) {
        init();
    } else {
        Lampa.Listener.follow('app', function (e) {
            if (e.type === 'ready') init();
        });
    }
})();
