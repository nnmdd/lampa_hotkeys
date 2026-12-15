// tracks_local.js — v2.5.3
(function () {
    'use strict';

    var PLUGIN_VERSION = '2.5.3';

    if (window.lampa_tracks_local_loaded) return;
    window.lampa_tracks_local_loaded = PLUGIN_VERSION;

    var list_opened = false;
    var metainfo_requested = false;
    var first_render_item = null;
    var active_metainfo_abort = null;
    var ffprobe_cache = {};
    var ffprobe_inflight = {};

    function log() {
        var args = Array.prototype.slice.call(arguments);
        args.unshift('[TracksLocal]');
        console.log.apply(console, args);
    }

    function warn() {
        var args = Array.prototype.slice.call(arguments);
        args.unshift('[TracksLocal WARN]');
        console.warn.apply(console, args);
    }

    var LANG_MAP = {
        ru: 'rus', rus: 'rus',
        en: 'eng', eng: 'eng',
        uk: 'ukr', ukr: 'ukr', ua: 'ukr',
        ja: 'jpn', jpn: 'jpn',
        de: 'deu', deu: 'deu', ger: 'deu',
        fr: 'fra', fra: 'fra', fre: 'fra',
        es: 'spa', spa: 'spa',
        it: 'ita', ita: 'ita',
        pl: 'pol', pol: 'pol',
        zh: 'zho', zho: 'zho', chi: 'zho',
        ko: 'kor', kor: 'kor',
        pt: 'por', por: 'por',
        tr: 'tur', tur: 'tur',
        cs: 'ces', ces: 'ces', cze: 'ces',
        nl: 'nld', nld: 'nld', dut: 'nld',
        sv: 'swe', swe: 'swe',
        fi: 'fin', fin: 'fin',
        no: 'nor', nor: 'nor',
        da: 'dan', dan: 'dan',
        he: 'heb', heb: 'heb',
        ar: 'ara', ara: 'ara',
        hi: 'hin', hin: 'hin'
    };

    var AUDIO_DROPPABLE = ['truehd', 'dts', 'pcm', 'flac', 'opus', 'vorbis', 'alac', 'wmapro', 'wmav2'];
    var SUB_DROPPABLE = ['pgs', 'vobsub', 'dvbsub', 'xsub'];

    var AUDIO_WEIGHTS = {
        ac3: 10, eac3: 10, aac: 10, mp3: 10, mp2: 8,
        dts: -4, flac: -4, opus: -5, vorbis: -5, pcm: -6,
        alac: -8, wmapro: -10, wmav2: -10, truehd: -12
    };

    var SUB_WEIGHTS = {
        subrip: 10, srt: 10, ass: 10, ssa: 10, webvtt: 10, mov_text: 10, tx3g: 10,
        pgs: -12, vobsub: -12, dvbsub: -12, xsub: -12
    };

    // LG webOS 5+ (Chromium >= 68) moves audio track with disposition.default=1 to index 0
    function isWebosDefaultFirst() {
        try {
            var ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : '';
            if (!/web0s|webos/i.test(ua)) return false;
            var m = ua.match(/Chrome\/(\d+)/i);
            return !!(m && parseInt(m[1], 10) >= 68);
        } catch (e) {
            return false;
        }
    }

    var WEBOS_DEFAULT_FIRST = isWebosDefaultFirst();

    function moveDefaultFirst(list) {
        if (!list || list.length < 2) return list;

        var idx = -1;
        for (var i = 0; i < list.length; i++) {
            var d = list[i] && list[i].disposition;
            if (d && (d['default'] === true || Number(d['default']) === 1)) {
                idx = i;
                break;
            }
        }

        if (idx > 0) {
            var result = list.slice();
            var def = result.splice(idx, 1)[0];
            result.unshift(def);
            return result;
        }

        return list;
    }

    function normLang(lang) {
        if (!lang) return '';
        var clean = String(lang).toLowerCase().trim().split(/[-_]/)[0];
        if (clean === 'und' || clean === 'unk' || clean === 'unknown' || clean === 'mul' || clean === '(null)') return '';
        return LANG_MAP[clean] || clean;
    }

    function getCodecFamily(codecName) {
        var c = String(codecName || '').toLowerCase().trim();
        if (!c) return '';
        c = c.replace(/^(audio|video|application|text)\/(?:x-)?/, '')
             .replace(/^[as]_/, '')
             .split(';')[0]
             .trim();
        if (c === 'dca' || c === 'dts' || c.indexOf('dts') === 0) return 'dts';
        if (c === 'truehd' || c === 'true-hd' || c === 'mlp' || c.indexOf('truehd') !== -1) return 'truehd';
        if (c.indexOf('pcm') === 0 || c.indexOf('lpcm') === 0) return 'pcm';
        if (c === 'eac3' || c === 'e-ac-3' || c === 'ec-3' || c === 'ec3' || c === 'ddp' || c === 'dd+' || c.indexOf('eac3') !== -1 || c.indexOf('dolby digital+') !== -1 || c.indexOf('dolby digital plus') !== -1) return 'eac3';
        if (c === 'ac3' || c === 'ac-3' || c === 'dd' || c === 'dolby digital' || c === 'dolbydigital') return 'ac3';
        if (c === 'aac' || c.indexOf('aac') !== -1 || c.indexOf('mp4a') === 0) return 'aac';
        if (c === 'mp3' || c === 'mp3float' || c === 'mpeg/l3') return 'mp3';
        if (c === 'mp2' || c === 'mpeg/l2') return 'mp2';
        if (c.indexOf('flac') !== -1) return 'flac';
        if (c.indexOf('opus') !== -1) return 'opus';
        if (c.indexOf('vorbis') !== -1) return 'vorbis';
        if (c.indexOf('alac') !== -1) return 'alac';
        if (c.indexOf('wmapro') !== -1 || c.indexOf('wma_pro') !== -1) return 'wmapro';
        if (c.indexOf('wmav') !== -1 || c === 'wma') return 'wmav2';
        if (c === 'hdmv_pgs_subtitle' || c === 'pgssub' || c === 'pgs' || c.indexOf('pgs') !== -1) return 'pgs';
        if (c === 'dvd_subtitle' || c === 'vobsub' || c.indexOf('vobsub') !== -1) return 'vobsub';
        if (c === 'dvb_subtitle' || c === 'dvbsub') return 'dvbsub';
        if (c === 'xsub') return 'xsub';
        if (c === 'subrip' || c === 'srt' || c === 'text/utf8') return 'subrip';
        if (c === 'ass' || c === 'ssa' || c === 'text/ass' || c === 'text/ssa') return 'ass';
        if (c === 'webvtt' || c === 'vtt') return 'webvtt';
        if (c === 'mov_text' || c === 'tx3g') return 'mov_text';
        return c;
    }

    function isBitmapSubtitle(codecName) {
        var fam = getCodecFamily(codecName);
        return fam === 'pgs' || fam === 'vobsub' || fam === 'dvbsub' || fam === 'xsub';
    }

    function getTrackLang(track) {
        if (!track) return '';
        var tags = track.tags || {};
        var lang = tags.language || tags.LANGUAGE || track.language || '';
        if (!lang) {
            for (var key in tags) {
                if (Object.prototype.hasOwnProperty.call(tags, key) && /^language[-_]/i.test(key) && tags[key]) {
                    lang = tags[key];
                    break;
                }
            }
        }
        lang = String(lang || '').trim();
        if (/^(und|unk|unknown|\(null\))$/i.test(lang)) return '';
        return lang;
    }

    function formatAudioCodec(track) {
        var fam = getCodecFamily(track.codec_name);
        if (fam === 'dts') {
            var profile = String(track.profile || '').toUpperCase();
            if (profile.indexOf('MA') !== -1) return 'DTS-HD MA';
            if (profile.indexOf('HRA') !== -1) return 'DTS-HD HRA';
            if (profile.indexOf('DTS:X') !== -1) return 'DTS:X';
            return 'DTS';
        }
        if (fam === 'truehd') return 'TrueHD';
        if (fam === 'eac3') return 'EAC3';
        if (fam === 'ac3') return 'AC3';
        if (fam === 'pcm') return 'PCM';
        return track.codec_name ? String(track.codec_name).toUpperCase() : '';
    }

    function formatSubCodec(codecName) {
        if (!codecName) return '';
        return String(codecName).toUpperCase()
            .replace('SUBRIP', 'SRT')
            .replace('HDMV_PGS_SUBTITLE', 'PGS')
            .replace('DVD_SUBTITLE', 'VobSub')
            .replace('DVB_SUBTITLE', 'DVB')
            .replace('MOV_TEXT', 'MOV TEXT');
    }

    function formatAudioChannels(track) {
        if (track.channels) {
            if (track.channels === 8) return '7.1';
            if (track.channels === 6) return '5.1';
            if (track.channels === 3) return '2.1';
            if (track.channels === 2) return '2.0';
            if (track.channels === 1) return '1.0';
            return track.channels + 'ch';
        }
        if (track.channel_layout) {
            return String(track.channel_layout)
                .replace('(side)', '')
                .replace('stereo', '2.0')
                .replace('mono', '1.0')
                .replace('8 channels (FL+FR+FC+LFE+SL+SR+TFL+TFR)', '7.1')
                .trim();
        }
        return '';
    }

    function getAudioTechTag(track) {
        var parts = [];
        var codec = formatAudioCodec(track);
        var ch = formatAudioChannels(track);
        if (codec) parts.push(codec);
        if (ch) parts.push(ch);
        return parts.length ? '[' + parts.join(' ') + ']' : '';
    }

    function extractTagTitle(tags) {
        if (!tags) return '';
        var title = tags.title || tags.TITLE || tags.name || tags.NAME || '';
        if (!title) {
            for (var key in tags) {
                if (Object.prototype.hasOwnProperty.call(tags, key) && /^title[-_]/i.test(key) && tags[key]) {
                    title = tags[key];
                    break;
                }
            }
        }
        if (!title) {
            title = tags.handler_name || tags.HANDLER_NAME || '';
        }
        title = String(title || '').trim();
        if (/^(Sound|Video|Subtitle|Audio|Media|GPAC|ISO|Core Media|Bento4|L-SMASH).*Handler$/i.test(title)) {
            title = '';
        }
        return title;
    }

    function getTrackLabel(track, fallbackPrefix, index, appendAudioTag) {
        var tags = (track && track.tags) ? track.tags : {};
        var disp = (track && track.disposition) ? track.disposition : {};
        var title = extractTagTitle(tags);

        if (appendAudioTag) {
            var techTag = getAudioTechTag(track);
            if (!title) {
                title = fallbackPrefix + ' ' + (index + 1);
            }
            return techTag ? (title + ' ' + techTag) : title;
        }

        var isForced = Boolean(disp.forced);
        var isSdh = Boolean(disp.hearing_impaired);
        var isComment = Boolean(disp.comment);

        if (title) {
            if (isForced && !/(forc|форс|надпис|sign)/i.test(title)) title += ' [Forced]';
            if (isSdh && !/(sdh|\bcc\b|глух|слабосл)/i.test(title)) title += ' [SDH]';
            if (isComment && !/(comm|комм)/i.test(title)) title += ' [Commentary]';
            return title;
        }

        var codec = formatSubCodec(track && track.codec_name);
        if (isForced) {
            title = 'Forced';
        } else if (isSdh) {
            title = 'SDH';
        } else if (isComment) {
            title = 'Commentary';
        } else {
            title = fallbackPrefix + ' ' + (index + 1);
        }
        return codec ? (title + ' (' + codec + ')') : title;
    }

    function getNativeMeta(track) {
        if (!track) return { lang: '', channels: 0, codec: '' };
        if (!track._tracksOrigMeta) {
            var rawCodec = track.codec || (track.extra && track.extra.fourCC) || '';
            var rawCh = track.channels || (track.extra && track.extra.channels) || 0;
            track._tracksOrigMeta = {
                lang: normLang(track.language),
                channels: parseInt(rawCh, 10) || 0,
                codec: getCodecFamily(rawCodec)
            };
        }
        return track._tracksOrigMeta;
    }

    function scoreTrackPair(streamLang, streamCh, streamFam, nativeMeta) {
        var score = 0;
        if (nativeMeta.lang && streamLang) {
            score += (nativeMeta.lang === streamLang) ? 15 : -12;
        }
        if (nativeMeta.channels > 0 && streamCh > 0) {
            score += (nativeMeta.channels === streamCh) ? 10 : -8;
        }
        if (nativeMeta.codec && streamFam) {
            if (nativeMeta.codec === streamFam) {
                score += 12;
            } else if ((nativeMeta.codec === 'ac3' && streamFam === 'eac3') ||
                       (nativeMeta.codec === 'eac3' && streamFam === 'ac3')) {
                score += 4;
            } else {
                score -= 8;
            }
        }
        return score;
    }

    function matchStreamsOrdered(streams, nativeMetas, droppableOrder, weightsMap) {
        var N = streams ? streams.length : 0;
        var M = nativeMetas ? nativeMetas.length : 0;

        if (!N) return { matched: [], metaScore: 0, totalScore: 0 };
        if (!M) return { matched: streams.slice(), metaScore: 0, totalScore: 0 };

        var streamLangs = [];
        var streamChs = [];
        var streamFams = [];
        var i, j;
        for (j = 0; j < N; j++) {
            streamLangs.push(normLang(getTrackLang(streams[j])));
            streamChs.push(parseInt(streams[j] && streams[j].channels, 10) || 0);
            streamFams.push(getCodecFamily(streams[j] && streams[j].codec_name));
        }

        if (N <= M) {
            var directMeta = 0;
            for (i = 0; i < N; i++) {
                directMeta += scoreTrackPair(streamLangs[i], streamChs[i], streamFams[i], nativeMetas[i]);
            }
            return { matched: streams.slice(), metaScore: directMeta, totalScore: directMeta };
        }

        var presentDroppable = [];
        for (i = 0; i < droppableOrder.length; i++) {
            var fam = droppableOrder[i];
            if (streamFams.indexOf(fam) !== -1) {
                presentDroppable.push(fam);
            }
        }

        if (presentDroppable.length > 0) {
            var K = Math.min(presentDroppable.length, 8);
            var totalMasks = 1 << K;
            var bestCandidate = null;
            var bestMetaScore = -1e9;
            var bestTotalScore = -1e9;

            for (var mask = 1; mask < totalMasks; mask++) {
                var dropMap = {};
                var dropPriorityScore = 0;
                for (var bit = 0; bit < K; bit++) {
                    if (mask & (1 << bit)) {
                        dropMap[presentDroppable[bit]] = true;
                        dropPriorityScore += (K - bit);
                    }
                }

                var cand = [];
                var candLangs = [];
                var candChs = [];
                var candFams = [];
                for (j = 0; j < N; j++) {
                    if (!dropMap[streamFams[j]]) {
                        cand.push(streams[j]);
                        candLangs.push(streamLangs[j]);
                        candChs.push(streamChs[j]);
                        candFams.push(streamFams[j]);
                    }
                }

                if (cand.length === M) {
                    var metaScore = 0;
                    for (i = 0; i < M; i++) {
                        metaScore += scoreTrackPair(candLangs[i], candChs[i], candFams[i], nativeMetas[i]);
                    }
                    var totalScore = dropPriorityScore + metaScore;
                    if (totalScore > bestTotalScore) {
                        bestTotalScore = totalScore;
                        bestMetaScore = metaScore;
                        bestCandidate = cand;
                    }
                }
            }

            if (bestCandidate) {
                return { matched: bestCandidate, metaScore: bestMetaScore, totalScore: bestTotalScore };
            }
        }

        var dp = [];
        var take = [];
        for (i = 0; i <= M; i++) {
            dp[i] = [];
            take[i] = [];
            for (j = 0; j <= N; j++) {
                dp[i][j] = (i === 0) ? 0 : -1e9;
                take[i][j] = 0;
            }
        }

        for (i = 1; i <= M; i++) {
            for (j = i; j <= N; j++) {
                var famJ = streamFams[j - 1];
                var cellScore = (weightsMap[famJ] !== undefined) ? weightsMap[famJ] : 0;
                cellScore += scoreTrackPair(streamLangs[j - 1], streamChs[j - 1], famJ, nativeMetas[i - 1]);

                var valMatch = dp[i - 1][j - 1] + cellScore;
                var valSkip = (j > i) ? dp[i][j - 1] : -1e9;

                if (j === i || valMatch >= valSkip) {
                    dp[i][j] = valMatch;
                    take[i][j] = 1;
                } else {
                    dp[i][j] = valSkip;
                    take[i][j] = 0;
                }
            }
        }

        var matched = [];
        var ci = M;
        var cj = N;
        while (ci > 0 && cj > 0) {
            if (take[ci][cj]) {
                matched.push(streams[cj - 1]);
                ci--;
                cj--;
            } else {
                cj--;
            }
        }
        matched.reverse();

        var dpMetaScore = 0;
        for (i = 0; i < matched.length && i < M; i++) {
            dpMetaScore += scoreTrackPair(
                normLang(getTrackLang(matched[i])),
                parseInt(matched[i] && matched[i].channels, 10) || 0,
                getCodecFamily(matched[i] && matched[i].codec_name),
                nativeMetas[i]
            );
        }
        return { matched: matched, metaScore: dpMetaScore, totalScore: dp[M][N] };
    }

    function matchStreamsToPlayer(streams, nativeTracks, droppableOrder, weightsMap, allowDefaultFirst) {
        var N = streams ? streams.length : 0;
        var M = nativeTracks ? nativeTracks.length : 0;

        if (!N) return [];

        var nativeMetas = [];
        for (var i = 0; i < M; i++) {
            nativeMetas.push(getNativeMeta(nativeTracks[i]));
        }

        var resOrig = matchStreamsOrdered(streams, nativeMetas, droppableOrder, weightsMap);
        var reordered = moveDefaultFirst(streams);

        if (reordered === streams) {
            return resOrig.matched;
        }

        if (!M) {
            return (WEBOS_DEFAULT_FIRST && allowDefaultFirst) ? reordered : resOrig.matched;
        }

        var resDef = matchStreamsOrdered(reordered, nativeMetas, droppableOrder, weightsMap);
        var preferDef = Boolean(WEBOS_DEFAULT_FIRST && allowDefaultFirst);

        if (preferDef) {
            if (resDef.totalScore >= resOrig.totalScore) {
                return resDef.matched;
            }
            return resOrig.matched;
        }

        if (resDef.metaScore >= resOrig.metaScore + 10) {
            return resDef.matched;
        }
        return resOrig.matched;
    }

    function getTorrServerUrl() {
        if (window.Lampa && Lampa.Torserver) {
            if (typeof Lampa.Torserver.url === 'function') {
                var tsUrl = Lampa.Torserver.url();
                if (tsUrl) return String(tsUrl).replace(/\/+$/, '');
            }
            if (typeof Lampa.Torserver.ip === 'function') {
                var ip = Lampa.Torserver.ip();
                if (ip) {
                    if (!/^https?:\/\//i.test(ip)) ip = 'http://' + ip;
                    return String(ip).replace(/\/+$/, '');
                }
            }
        }
        if (window.Lampa && Lampa.Storage) {
            var useTwo = Lampa.Storage.field('torrserver_use_link') === 'two';
            var one = Lampa.Storage.get('torrserver_url', '') || '';
            var two = Lampa.Storage.get('torrserver_url_two', '') || '';
            var url = useTwo ? (two || one) : (one || two);
            if (url) {
                if (!/^https?:\/\//i.test(url)) url = 'http://' + url;
                return String(url).replace(/\/+$/, '');
            }
        }
        return '';
    }

    function getTorrServerAuthHeader() {
        if (window.Lampa && Lampa.Storage && Lampa.Storage.field('torrserver_auth')) {
            var login = Lampa.Storage.get('torrserver_login', '');
            var pass = (typeof Lampa.Storage.value === 'function')
                ? Lampa.Storage.value('torrserver_password')
                : (Lampa.Storage.field('torrserver_password') || Lampa.Storage.get('torrserver_password', ''));
            if (login && pass !== undefined && pass !== null && pass !== '' && window.btoa) {
                return 'Basic ' + window.btoa(login + ':' + pass);
            }
        }
        return '';
    }

    function resolveTorrentParams(params) {
        var streamUrl = String(params.url || params.path || '');
        var hash = params.torrent_hash || params.hash || (params.torrent && params.torrent.hash) || '';
        var id = '';

        if (params.id !== undefined && params.id !== null) id = params.id;
        else if (params.index !== undefined && params.index !== null) id = params.index;
        else if (params.torrent && params.torrent.index !== undefined) id = params.torrent.index;

        if (streamUrl) {
            var mLink = streamUrl.match(/[?&]link=([a-fA-F0-9]{40})/i);
            if (mLink && !hash) hash = mLink[1];

            var mIndex = streamUrl.match(/[?&]index=(\d+)/i);
            if (mIndex && id === '') id = mIndex[1];
        }

        var baseUrl = '';
        if (streamUrl && /^https?:\/\//i.test(streamUrl)) {
            var mSub = streamUrl.match(/^(https?:\/\/.+?)\/stream\//i);
            if (mSub) {
                baseUrl = mSub[1];
            } else {
                var mHost = streamUrl.match(/^(https?:\/\/[^\/]+)/i);
                if (mHost) baseUrl = mHost[1];
            }
        }
        if (!baseUrl) {
            baseUrl = getTorrServerUrl();
        }
        if (baseUrl) baseUrl = baseUrl.replace(/\/+$/, '');

        var numericId = parseInt(id, 10);
        if (isNaN(numericId) || numericId < 0) numericId = 1;

        return {
            hash: hash,
            id: numericId,
            baseUrl: baseUrl,
            streamUrl: streamUrl
        };
    }

    function normalizeFfprobePayload(raw) {
        if (!raw) return null;
        if (Array.isArray(raw) && raw.length) {
            return { streams: raw };
        }
        if (typeof raw === 'object' && Array.isArray(raw.streams) && raw.streams.length) {
            return raw;
        }
        return null;
    }

    function fetchJson(url, timeoutMs, onSuccess, onFail) {
        var done = false;
        var aborted = false;
        var net = null;
        var xhr = null;

        function finishOk(json) {
            if (done || aborted) return;
            done = true;
            onSuccess(json);
        }

        function finishErr(reason) {
            if (done || aborted) return;
            done = true;
            onFail(reason);
        }

        function parseRaw(resp) {
            if (resp && typeof resp === 'object') return resp;
            if (typeof resp === 'string' && resp.trim()) {
                try {
                    return JSON.parse(resp);
                } catch (e) {
                    return null;
                }
            }
            return null;
        }

        if (window.Lampa && typeof Lampa.Reguest === 'function') {
            try {
                net = new Lampa.Reguest();
                net.timeout(timeoutMs);
                net.silent(url, function (resp) {
                    var parsed = parseRaw(resp);
                    if (parsed) finishOk(parsed);
                    else finishErr('invalid_json');
                }, function (err) {
                    finishErr(err || 'reguest_error');
                }, false, { dataType: 'text' });

                return function () {
                    aborted = true;
                    if (net && typeof net.clear === 'function') {
                        try { net.clear(); } catch (e) {}
                    }
                };
            } catch (e) {
                warn('Lampa.Reguest failed, falling back to XHR:', e);
            }
        }

        xhr = new XMLHttpRequest();
        xhr.open('GET', url, true);
        xhr.timeout = timeoutMs;

        var authHeader = getTorrServerAuthHeader();
        if (authHeader) {
            xhr.setRequestHeader('Authorization', authHeader);
        }

        xhr.onload = function () {
            if (aborted) return;
            if (xhr.status >= 200 && xhr.status < 300) {
                var parsed = parseRaw(xhr.responseText);
                if (parsed) finishOk(parsed);
                else finishErr('invalid_json');
            } else {
                finishErr('http_' + xhr.status);
            }
        };

        xhr.ontimeout = function () { finishErr('timeout'); };
        xhr.onerror = function () { finishErr('network_' + xhr.status); };

        try {
            xhr.send();
        } catch (e) {
            finishErr('send_exception');
        }

        return function () {
            aborted = true;
            if (xhr && xhr.readyState !== 4) {
                try { xhr.abort(); } catch (e) {}
            }
        };
    }

    function reguest(params, callback, onError, options) {
        options = options || {};
        if (!params) {
            warn('reguest called with empty params');
            if (onError) onError();
            return function () {};
        }

        if (!options.forceServer && params.ffprobe) {
            var preloaded = normalizeFfprobePayload(params.ffprobe);
            if (preloaded) {
                var timer = setTimeout(function () {
                    callback({
                        streams: preloaded.streams,
                        format: preloaded.format,
                        _fromParamsFfprobe: true
                    });
                }, 40);
                return function () { clearTimeout(timer); };
            }
        }

        var info = resolveTorrentParams(params);
        if (!info.hash || !info.baseUrl) {
            warn('Cannot resolve TorrServer hash or baseUrl:', info);
            if (onError) onError();
            return function () {};
        }

        var cacheKey = info.hash + '_' + info.id;
        if (!options.forceServer && ffprobe_cache[cacheKey]) {
            var cachedTimer = setTimeout(function () {
                callback(ffprobe_cache[cacheKey]);
            }, 30);
            return function () { clearTimeout(cachedTimer); };
        }

        function attachWaiter(entry) {
            var waiter = {
                onSuccess: callback,
                onError: onError,
                cancelled: false
            };
            entry.waiters.push(waiter);
            if (entry.graceTimer) {
                clearTimeout(entry.graceTimer);
                entry.graceTimer = null;
            }
            return function () {
                waiter.cancelled = true;
                var hasActive = false;
                for (var w = 0; w < entry.waiters.length; w++) {
                    if (!entry.waiters[w].cancelled) {
                        hasActive = true;
                        break;
                    }
                }
                if (!hasActive && !entry.finished && !entry.graceTimer) {
                    // Grace period so launching a file right after opening the list reuses the same /ffp/ request
                    entry.graceTimer = setTimeout(function () {
                        entry.graceTimer = null;
                        if (entry.finished) return;
                        var stillActive = false;
                        for (var k = 0; k < entry.waiters.length; k++) {
                            if (!entry.waiters[k].cancelled) {
                                stillActive = true;
                                break;
                            }
                        }
                        if (!stillActive) {
                            entry.finished = true;
                            if (ffprobe_inflight[cacheKey] === entry) {
                                delete ffprobe_inflight[cacheKey];
                            }
                            if (entry.abortNet) {
                                try { entry.abortNet(); } catch (e) {}
                            }
                        }
                    }, 2000);
                }
            };
        }

        if (!options.forceServer && ffprobe_inflight[cacheKey] && !ffprobe_inflight[cacheKey].finished) {
            log('Reusing in-flight TorrServer ffprobe:', cacheKey);
            return attachWaiter(ffprobe_inflight[cacheKey]);
        }

        var ffpUrl = info.baseUrl + '/ffp/' + encodeURIComponent(info.hash) + '/' + info.id;
        log('Requesting TorrServer ffprobe:', ffpUrl);

        var entry = {
            waiters: [],
            finished: false,
            graceTimer: null,
            abortNet: null
        };
        ffprobe_inflight[cacheKey] = entry;

        var cancelWaiter = attachWaiter(entry);

        entry.abortNet = fetchJson(ffpUrl, 60000, function (json) {
            if (entry.finished) return;
            entry.finished = true;
            if (entry.graceTimer) {
                clearTimeout(entry.graceTimer);
                entry.graceTimer = null;
            }
            if (ffprobe_inflight[cacheKey] === entry) {
                delete ffprobe_inflight[cacheKey];
            }

            var normalized = normalizeFfprobePayload(json);
            if (normalized) {
                ffprobe_cache[cacheKey] = normalized;
                for (var i = 0; i < entry.waiters.length; i++) {
                    if (!entry.waiters[i].cancelled && entry.waiters[i].onSuccess) {
                        entry.waiters[i].onSuccess(normalized);
                    }
                }
            } else {
                warn('Empty/invalid /ffp/ payload from:', ffpUrl);
                for (var j = 0; j < entry.waiters.length; j++) {
                    if (!entry.waiters[j].cancelled && entry.waiters[j].onError) {
                        entry.waiters[j].onError();
                    }
                }
            }
        }, function (reason) {
            if (entry.finished) return;
            entry.finished = true;
            if (entry.graceTimer) {
                clearTimeout(entry.graceTimer);
                entry.graceTimer = null;
            }
            if (ffprobe_inflight[cacheKey] === entry) {
                delete ffprobe_inflight[cacheKey];
            }

            warn('TorrServer /ffp/ failed (' + reason + '):', ffpUrl);
            for (var i = 0; i < entry.waiters.length; i++) {
                if (!entry.waiters[i].cancelled && entry.waiters[i].onError) {
                    entry.waiters[i].onError();
                }
            }
        });

        return cancelWaiter;
    }

    function getWebosSubsOffset(video_subs, raw_subs) {
        if (!video_subs || !video_subs.length) return 0;
        var first = video_subs[0];
        if (first) {
            if (first.index === -1 || first.index === 'off' || first.id === 'off') return 1;
            var noneLabel = (window.Lampa && Lampa.Lang) ? Lampa.Lang.translate('player_none') : '';
            var disLabel = (window.Lampa && Lampa.Lang) ? Lampa.Lang.translate('player_disabled') : '';
            var firstLabel = String(first.label || first.title || '').trim().toLowerCase();
            if (noneLabel && firstLabel === String(noneLabel).trim().toLowerCase()) return 1;
            if (disLabel && firstLabel === String(disLabel).trim().toLowerCase()) return 1;
            if (/^(выкл|откл|off|none|disabled|нет|без субтитров)/i.test(firstLabel)) return 1;
        }
        return (raw_subs && video_subs.length !== raw_subs.length) ? 1 : 0;
    }

    function hasRealWebosSubs(subs) {
        if (!subs || !subs.length) return false;
        for (var i = 0; i < subs.length; i++) {
            var s = subs[i];
            if (s && s.index !== -1 && s.index !== 'off' && s.id !== 'off') {
                return true;
            }
        }
        return false;
    }

    function subscribeTracks(data) {
        var inited = false;
        var inited_parse = false;
        var webos_replace = {};
        var abortRequest = null;
        var retryTimer = null;
        var retryCount = 0;
        var probeInFlight = false;
        var probeRetryTimer = null;
        var probeAttempts = 0;
        var MAX_PROBE_ATTEMPTS = 6;
        var serverProbeTried = false;
        var hasExternalSubs = false;

        function getVideo() {
            return (window.Lampa && Lampa.PlayerVideo && typeof Lampa.PlayerVideo.video === 'function')
                ? Lampa.PlayerVideo.video()
                : null;
        }

        function getTracks() {
            var video = getVideo();
            return (video && video.audioTracks) ? video.audioTracks : [];
        }

        function getSubs() {
            var video = getVideo();
            return (video && video.textTracks) ? video.textTracks : [];
        }

        function getWebosTracks() {
            if (webos_replace.tracks && webos_replace.tracks.length > 0) return webos_replace.tracks;
            var video = getVideo();
            if (video && video.webos_tracks && video.webos_tracks.length > 0) {
                webos_replace.tracks = video.webos_tracks;
                return webos_replace.tracks;
            }
            return null;
        }

        function getWebosSubs() {
            if (hasRealWebosSubs(webos_replace.subs)) return webos_replace.subs;
            var video = getVideo();
            if (video && hasRealWebosSubs(video.webos_subs)) {
                webos_replace.subs = video.webos_subs;
                return webos_replace.subs;
            }
            return webos_replace.subs || null;
        }

        function isExternalCustomSubs(subsList) {
            if (!subsList || !subsList.length) return false;
            var video = getVideo();
            if (video && video.customSubs && video.customSubs.length && subsList === video.customSubs) {
                return true;
            }
            for (var i = 0; i < subsList.length; i++) {
                var s = subsList[i];
                if (s && (typeof s.url === 'string' && s.url.length > 0 || s.ready === true)) {
                    return true;
                }
            }
            return false;
        }

        function maybeUpgradeProbeForSubs(raw_subs, playerSubsCount) {
            if (raw_subs.length === 0 && playerSubsCount > 0 && inited_parse && inited_parse._fromParamsFfprobe && !serverProbeTried) {
                serverProbeTried = true;
                log('params.ffprobe has 0 subs while player has ' + playerSubsCount + ', probing TorrServer directly');
                abortRequest = reguest(data, function (result) {
                    if (!inited || !result || !Array.isArray(result.streams)) return;
                    inited_parse = result;
                    applyAll();
                }, function () {}, { forceServer: true });
            }
        }

        log('start local v' + PLUGIN_VERSION);

        function setTracks() {
            if (!inited_parse || !Array.isArray(inited_parse.streams)) return;

            var wt = getWebosTracks();
            if (wt && wt.length > 0) {
                setWebosTracks(wt);
                return;
            }

            var new_tracks = [];
            var video_tracks = getTracks();
            var raw_tracks = inited_parse.streams.filter(function (a) {
                return a.codec_type === 'audio';
            });

            var parse_tracks = matchStreamsToPlayer(raw_tracks, video_tracks, AUDIO_DROPPABLE, AUDIO_WEIGHTS, true);

            log('set tracks:', video_tracks.length, 'raw:', raw_tracks.length, 'matched:', parse_tracks.map(function (t) {
                return (t.codec_name || '?') + ':' + (getTrackLang(t) || '-');
            }).join(', '));

            parse_tracks.forEach(function (track, idx) {
                var orig = video_tracks[idx];
                var isSelected = orig ? (orig.selected === true || orig.enabled === true) : (idx === 0);
                var fam = getCodecFamily(track.codec_name);
                var isUnsupportedAudio = !orig && (fam === 'truehd');

                var elem = {
                    index: idx,
                    language: getTrackLang(track) || (orig && orig.language) || '',
                    label: getTrackLabel(track, 'Audio', idx, true),
                    ghost: video_tracks.length > 0 ? !orig : isUnsupportedAudio,
                    selected: isSelected,
                    ignore_translate: true
                };

                Object.defineProperty(elem, 'enabled', {
                    set: function (v) {
                        elem.selected = Boolean(v);
                        if (v) {
                            var wtNow = getWebosTracks();
                            if (wtNow && wtNow[elem.index]) {
                                wtNow[elem.index].enabled = true;
                            }

                            var aud = getTracks();
                            var trk = aud[elem.index];

                            for (var i = 0; i < aud.length; i++) {
                                try {
                                    aud[i].enabled = false;
                                    aud[i].selected = false;
                                } catch (e) {}
                            }

                            if (trk) {
                                try {
                                    trk.enabled = true;
                                    trk.selected = true;
                                } catch (e) {}
                            }
                        }
                    },
                    get: function () {
                        return elem.selected;
                    }
                });

                new_tracks.push(elem);
            });

            if (new_tracks.length) Lampa.PlayerPanel.setTracks(new_tracks);

            if (raw_tracks.length > 0 && video_tracks.length === 0) {
                scheduleTrackSync();
            }
        }

        function setSubs() {
            if (hasExternalSubs) return;
            if (!inited_parse || !Array.isArray(inited_parse.streams)) return;

            var ws = getWebosSubs();
            if (hasRealWebosSubs(ws)) {
                setWebosSubs(ws);
                return;
            }

            var video = getVideo();
            if (video && video.customSubs && video.customSubs.length) {
                hasExternalSubs = true;
                return;
            }

            var new_subs = [];
            var video_subs = getSubs();
            var raw_subs = inited_parse.streams.filter(function (a) {
                return a.codec_type === 'subtitle';
            });

            maybeUpgradeProbeForSubs(raw_subs, video_subs.length);

            var parse_subs = matchStreamsToPlayer(raw_subs, video_subs, SUB_DROPPABLE, SUB_WEIGHTS, false);

            log('set subs:', video_subs.length, 'raw:', raw_subs.length, 'matched:', parse_subs.length);

            parse_subs.forEach(function (track, idx) {
                var orig = video_subs[idx];
                var isSelected = orig ? (orig.selected === true || orig.mode === 'showing') : false;
                var isGhost = !orig && isBitmapSubtitle(track.codec_name);

                var elem = {
                    index: idx,
                    language: getTrackLang(track) || (orig && orig.language) || '',
                    label: getTrackLabel(track, 'Subtitles', idx, false),
                    ghost: isGhost,
                    selected: isSelected
                };

                Object.defineProperty(elem, 'mode', {
                    set: function (v) {
                        elem.selected = Boolean(v && v !== 'disabled');
                        if (v) {
                            var wsNow = getWebosSubs();
                            if (hasRealWebosSubs(wsNow)) {
                                var wOffset = getWebosSubsOffset(wsNow, raw_subs);
                                var wSub = wsNow[elem.index + wOffset];
                                if (wSub) wSub.mode = v;
                            }

                            var txt = getSubs();
                            var sub = txt[elem.index];

                            for (var i = 0; i < txt.length; i++) {
                                try {
                                    txt[i].mode = 'disabled';
                                    txt[i].selected = false;
                                } catch (e) {}
                            }

                            if (sub) {
                                try {
                                    sub.mode = (v === 'disabled') ? 'disabled' : 'showing';
                                    sub.selected = (v !== 'disabled');
                                } catch (e) {}
                            }
                        }
                    },
                    get: function () {
                        return elem.selected ? 'showing' : 'disabled';
                    }
                });

                new_subs.push(elem);
            });

            if (new_subs.length) Lampa.PlayerPanel.setSubs(new_subs);

            if (raw_subs.length > 0 && video_subs.length < parse_subs.length) {
                scheduleTrackSync();
            }
        }

        function setWebosTracks(video_tracks) {
            if (!inited_parse || !Array.isArray(inited_parse.streams) || !video_tracks) return;

            var raw_tracks = inited_parse.streams.filter(function (a) {
                return a.codec_type === 'audio';
            });

            var parse_tracks = matchStreamsToPlayer(raw_tracks, video_tracks, AUDIO_DROPPABLE, AUDIO_WEIGHTS, true);

            log('webos tracks:', video_tracks.length, 'raw:', raw_tracks.length, 'matched:', parse_tracks.map(function (t) {
                return (t.codec_name || '?') + ':' + (getTrackLang(t) || '-');
            }).join(', '));

            for (var k = 0; k < video_tracks.length; k++) {
                video_tracks[k].ghost = false;
            }

            parse_tracks.forEach(function (track, i) {
                if (video_tracks[i]) {
                    var lang = getTrackLang(track);
                    if (lang) video_tracks[i].language = lang;
                    video_tracks[i].label = getTrackLabel(track, 'Audio', i, true);
                    video_tracks[i].ghost = false;
                    video_tracks[i].ignore_translate = true;
                    video_tracks[i].extra = null;
                }
            });

            Lampa.PlayerPanel.setTracks(video_tracks);
        }

        function setWebosSubs(video_subs) {
            if (hasExternalSubs) return;
            if (!inited_parse || !Array.isArray(inited_parse.streams) || !video_subs) return;

            var raw_subs = inited_parse.streams.filter(function (a) {
                return a.codec_type === 'subtitle';
            });

            var offset = getWebosSubsOffset(video_subs, raw_subs);
            var nativeSubsOnly = Array.prototype.slice.call(video_subs, offset);

            maybeUpgradeProbeForSubs(raw_subs, nativeSubsOnly.length);

            var parse_subs = matchStreamsToPlayer(raw_subs, nativeSubsOnly, SUB_DROPPABLE, SUB_WEIGHTS, false);

            log('webos subs:', video_subs.length, 'offset:', offset, 'raw:', raw_subs.length, 'matched:', parse_subs.length);

            for (var k = 0; k < video_subs.length; k++) {
                video_subs[k].ghost = false;
            }

            parse_subs.forEach(function (track, a) {
                var i = a + offset;
                if (video_subs[i] && video_subs[i].index !== -1) {
                    var lang = getTrackLang(track);
                    if (lang) video_subs[i].language = lang;
                    video_subs[i].label = getTrackLabel(track, 'Subtitles', a, false);
                    video_subs[i].ghost = false;
                }
            });

            Lampa.PlayerPanel.setSubs(video_subs);
        }

        function applyAll() {
            var wt = getWebosTracks();
            if (wt && wt.length > 0) setWebosTracks(wt);
            else setTracks();

            if (!hasExternalSubs) {
                var ws = getWebosSubs();
                if (hasRealWebosSubs(ws)) setWebosSubs(ws);
                else setSubs();
            }
        }

        function scheduleTrackSync() {
            if (retryTimer || !inited || retryCount >= 25) return;
            retryTimer = setTimeout(function () {
                retryTimer = null;
                retryCount++;
                if (!inited || !inited_parse || !Array.isArray(inited_parse.streams)) return;

                var expectedSubs = inited_parse.streams.filter(function (a) {
                    return a.codec_type === 'subtitle' && !isBitmapSubtitle(a.codec_name);
                }).length;

                var ws = getWebosSubs();
                var wt = getWebosTracks();

                var currentSubsCount = hasRealWebosSubs(ws)
                    ? Math.max(0, ws.length - getWebosSubsOffset(ws, []))
                    : getSubs().length;
                var currentTracksCount = (wt && wt.length > 0)
                    ? wt.length
                    : getTracks().length;

                applyAll();

                if ((!hasExternalSubs && currentSubsCount < expectedSubs) || currentTracksCount === 0) {
                    scheduleTrackSync();
                }
            }, 700);
        }

        function onNativeTrackAdded() {
            if (!inited) return;
            applyAll();
        }

        function bindNativeTrackListeners() {
            try {
                var video = getVideo();
                if (!video) return;
                if (video.textTracks && !video._tracksSubBound) {
                    video._tracksSubBound = true;
                    if (video.textTracks.addEventListener) {
                        video.textTracks.addEventListener('addtrack', onNativeTrackAdded);
                    }
                }
                if (video.audioTracks && !video._tracksAudBound) {
                    video._tracksAudBound = true;
                    if (video.audioTracks.addEventListener) {
                        video.audioTracks.addEventListener('addtrack', onNativeTrackAdded);
                    }
                }
            } catch (e) {}
        }

        function unbindNativeTrackListeners() {
            try {
                var video = getVideo();
                if (!video) return;
                if (video.textTracks && video._tracksSubBound) {
                    video._tracksSubBound = false;
                    if (video.textTracks.removeEventListener) {
                        video.textTracks.removeEventListener('addtrack', onNativeTrackAdded);
                    }
                }
                if (video.audioTracks && video._tracksAudBound) {
                    video._tracksAudBound = false;
                    if (video.audioTracks.removeEventListener) {
                        video.audioTracks.removeEventListener('addtrack', onNativeTrackAdded);
                    }
                }
            } catch (e) {}
        }

        function listenTracks() {
            var wt = getWebosTracks();
            if (wt && wt.length > 0) {
                if (inited_parse) setWebosTracks(wt);
                return;
            }
            setTracks();
        }

        function listenSubs(e) {
            if (isExternalCustomSubs(e && e.subs)) {
                hasExternalSubs = true;
                log('External/custom subs detected, preserving Lampa subs');
                return;
            }

            var ws = getWebosSubs();
            if (hasRealWebosSubs(ws)) {
                // On WebOS, Video.loaded() sends raw video.textTracks via 'subs',
                // overwriting PanelOption's labeled webos_subs. Restore webos_subs immediately!
                if (inited_parse) {
                    setWebosSubs(ws);
                } else {
                    Lampa.PlayerPanel.setSubs(ws);
                }
                return;
            }

            setSubs();
        }

        function clearProbeRetryTimer() {
            if (probeRetryTimer) {
                clearTimeout(probeRetryTimer);
                probeRetryTimer = null;
            }
        }

        function requestProbe(forceServer) {
            if (!inited || probeInFlight) return;
            clearProbeRetryTimer();
            probeInFlight = true;
            probeAttempts++;

            abortRequest = reguest(data, function (result) {
                probeInFlight = false;
                inited_parse = result;

                if (inited) {
                    retryCount = 0;
                    applyAll();
                    scheduleTrackSync();
                }
            }, function () {
                probeInFlight = false;
                if (!inited || inited_parse) return;
                if (probeAttempts < MAX_PROBE_ATTEMPTS) {
                    var delay = Math.min(10000, 2000 + probeAttempts * 1500);
                    log('Retrying ffprobe in ' + delay + 'ms (attempt ' + (probeAttempts + 1) + '/' + MAX_PROBE_ATTEMPTS + ')');
                    clearProbeRetryTimer();
                    probeRetryTimer = setTimeout(function () {
                        probeRetryTimer = null;
                        if (inited && !inited_parse) {
                            requestProbe(false);
                        }
                    }, delay);
                }
            }, forceServer ? { forceServer: true } : undefined);
        }

        function onVideoReady() {
            if (!inited) return;
            bindNativeTrackListeners();

            if (!inited_parse) {
                if (!probeInFlight) {
                    clearProbeRetryTimer();
                    if (probeAttempts >= MAX_PROBE_ATTEMPTS) {
                        probeAttempts = MAX_PROBE_ATTEMPTS - 1;
                    }
                    log('Video started without ffprobe yet, retrying now');
                    requestProbe(false);
                }
                return;
            }

            retryCount = 0;
            applyAll();
            scheduleTrackSync();
        }

        function listenWebosSubs(_data) {
            if (_data && Array.isArray(_data.subs) && _data.subs.length > 0) {
                webos_replace.subs = _data.subs;
                if (inited_parse && !hasExternalSubs) {
                    if (hasRealWebosSubs(_data.subs)) setWebosSubs(_data.subs);
                    else setSubs();
                }
                if (!hasRealWebosSubs(_data.subs)) {
                    scheduleTrackSync();
                }
            }
        }

        function listenWebosTracks(_data) {
            if (_data && Array.isArray(_data.tracks) && _data.tracks.length > 0) {
                webos_replace.tracks = _data.tracks;
                if (inited_parse) setWebosTracks(_data.tracks);
            }
        }

        function listenStart() {
            inited = true;
            bindNativeTrackListeners();
            requestProbe(false);
        }

        function listenDestroy() {
            inited = false;
            probeInFlight = false;
            clearProbeRetryTimer();
            if (retryTimer) {
                clearTimeout(retryTimer);
                retryTimer = null;
            }
            if (abortRequest) {
                try { abortRequest(); } catch (e) {}
                abortRequest = null;
            }
            unbindNativeTrackListeners();

            Lampa.Player.listener.remove('destroy', listenDestroy);
            Lampa.PlayerVideo.listener.remove('tracks', listenTracks);
            Lampa.PlayerVideo.listener.remove('subs', listenSubs);
            Lampa.PlayerVideo.listener.remove('webos_subs', listenWebosSubs);
            Lampa.PlayerVideo.listener.remove('webos_tracks', listenWebosTracks);
            Lampa.PlayerVideo.listener.remove('canplay', onVideoReady);
            Lampa.PlayerVideo.listener.remove('loadeddata', onVideoReady);
            Lampa.PlayerVideo.listener.remove('play', onVideoReady);
        }

        Lampa.Player.listener.follow('destroy', listenDestroy);
        Lampa.PlayerVideo.listener.follow('tracks', listenTracks);
        Lampa.PlayerVideo.listener.follow('subs', listenSubs);
        Lampa.PlayerVideo.listener.follow('webos_subs', listenWebosSubs);
        Lampa.PlayerVideo.listener.follow('webos_tracks', listenWebosTracks);
        Lampa.PlayerVideo.listener.follow('canplay', onVideoReady);
        Lampa.PlayerVideo.listener.follow('loadeddata', onVideoReady);
        Lampa.PlayerVideo.listener.follow('play', onVideoReady);
        listenStart();
    }

    function parseMetainfo(element, anchorItem, isMultiFile) {
        if (!element || !anchorItem) return;

        var parent = anchorItem.parent();
        if (parent && parent.find('.tracks-metainfo, .tracks-loading').length) return;

        var loading = Lampa.Template.get('tracks_loading');
        if (isMultiFile) {
            loading.addClass('tracks-loading--compact');
            anchorItem.before(loading);
        } else {
            anchorItem.after(loading);
        }

        active_metainfo_abort = reguest(element, function (result) {
            if (!list_opened || !result || !Array.isArray(result.streams)) {
                loading.remove();
                return;
            }

            var html = Lampa.Template.get('tracks_metainfo', {});
            if (isMultiFile) html.addClass('tracks-metainfo--compact');

            var append = function (name, fields) {
                if (fields.length) {
                    var block = Lampa.Template.get('tracks_metainfo_block', {});
                    block.find('.tracks-metainfo__label').text(
                        Lampa.Lang.translate(
                            name === 'video' ? 'extensions_hpu_video' :
                            name === 'audio' ? 'player_tracks' : 'player_' + name
                        )
                    );
                    fields.forEach(function (fieldData) {
                        var itemClass = 'tracks-metainfo__item tracks-metainfo__item--' + name + (isMultiFile ? '' : ' selector');
                        var item = $('<div class="' + itemClass + '"></div>');
                        if (!isMultiFile) {
                            item.on('hover:focus', function () {
                                Lampa.Modal.scroll().update(item);
                            });
                        }

                        for (var key in fieldData) {
                            if (Object.prototype.hasOwnProperty.call(fieldData, key)) {
                                var div = $('<div class="tracks-metainfo__column--' + key + '"></div>');
                                div.text(fieldData[key]);
                                item.append(div);
                            }
                        }

                        block.find('.tracks-metainfo__info').append(item);
                    });
                    html.append(block);
                }
            };

            var video = [];
            var audio = [];
            var subs = [];

            var codec_video = result.streams.filter(function (a) {
                return a.codec_type === 'video' && a.codec_name !== 'mjpeg' && a.codec_name !== 'png';
            });
            var codec_audio = result.streams.filter(function (a) {
                return a.codec_type === 'audio';
            });
            var codec_subs = result.streams.filter(function (a) {
                return a.codec_type === 'subtitle';
            });

            codec_video.slice(0, 1).forEach(function (v) {
                var line = {};
                if (v.width && v.height) line.video = v.width + 'х' + v.height;

                var durSec = v.duration || (result.format && result.format.duration);
                if (durSec && !isNaN(durSec)) {
                    line.duration = new Date(Number(durSec) * 1000).toISOString().slice(11, 19);
                } else if (v.tags) {
                    var rawDur = v.tags.DURATION || v.tags['DURATION-eng'] || '';
                    if (rawDur) {
                        line.duration = String(rawDur).split('.')[0];
                    }
                }

                if (v.codec_name) line.codec = v.codec_name.toUpperCase();
                if (Boolean(v.is_avc)) line.avc = 'AVC';
                var bit = v.bit_rate ? v.bit_rate : (v.tags && (v.tags.BPS || v.tags['BPS-eng'])) ? (v.tags.BPS || v.tags['BPS-eng']) : (result.format && result.format.bit_rate ? result.format.bit_rate : '--');
                line.rate = bit === '--' ? bit : Math.round(bit / 1000000) + ' ' + Lampa.Lang.translate('speed_mb');
                if (Lampa.Arrays.getKeys(line).length) video.push(line);
            });

            codec_audio.forEach(function (a, i) {
                var line = { num: i + 1 };
                line.lang = getTrackLang(a).toUpperCase();
                line.name = getTrackLabel(a, 'Audio', i, false);
                if (a.codec_name) line.codec = formatAudioCodec(a);
                var ch = formatAudioChannels(a);
                if (ch) line.channels = ch;
                var bit = a.bit_rate ? a.bit_rate : (a.tags && (a.tags.BPS || a.tags['BPS-eng'])) ? (a.tags.BPS || a.tags['BPS-eng']) : '--';
                line.rate = bit === '--' ? bit : Math.round(bit / 1000) + ' ' + Lampa.Lang.translate('speed_kb');
                if (Lampa.Arrays.getKeys(line).length) audio.push(line);
            });

            codec_subs.forEach(function (a, i) {
                var line = { num: i + 1 };
                line.lang = getTrackLang(a).toUpperCase();
                line.name = getTrackLabel(a, 'Subtitles', i, false);
                if (a.codec_name) {
                    line.codec = formatSubCodec(a.codec_name);
                }
                if (Lampa.Arrays.getKeys(line).length) subs.push(line);
            });

            append('video', video);
            append('audio', audio);
            append('subs', subs);

            if (video.length || audio.length || subs.length) {
                if (loading.parent().length) {
                    loading.replaceWith(html);
                } else {
                    loading.remove();
                    if (isMultiFile) anchorItem.before(html);
                    else anchorItem.after(html);
                }
            } else {
                loading.remove();
            }

            if (!isMultiFile && Lampa.Controller.enabled().name === 'modal') {
                Lampa.Controller.toggle('modal');
            }
        }, function () {
            loading.remove();
        });
    }

    function initPlugin() {
        Lampa.Player.listener.follow('start', function (data) {
            if (data && (data.torrent_hash || data.hash || (data.url && data.url.indexOf('/stream/') !== -1))) {
                subscribeTracks(data);
            }
        });

        Lampa.Listener.follow('torrent_file', function (data) {
            if (data.type === 'list_open') {
                list_opened = true;
                metainfo_requested = false;
                first_render_item = null;
                if (active_metainfo_abort) {
                    try { active_metainfo_abort(); } catch (e) {}
                    active_metainfo_abort = null;
                }
            }
            if (data.type === 'list_close') {
                list_opened = false;
                metainfo_requested = false;
                first_render_item = null;
                if (active_metainfo_abort) {
                    try { active_metainfo_abort(); } catch (e) {}
                    active_metainfo_abort = null;
                }
            }

            if (data.type === 'render' && list_opened && !metainfo_requested) {
                if (!first_render_item) first_render_item = data.item;

                var total = (data.items && data.items.length) ? data.items.length : 1;
                var filePath = String((data.element && data.element.path) || '');
                var isSample = total > 1 && /\bsample\b/i.test(filePath);
                var isLast = data.items && data.items.length > 0 && data.element === data.items[data.items.length - 1];

                if (!isSample || isLast) {
                    metainfo_requested = true;
                    parseMetainfo(data.element, first_render_item, total > 1);
                }
            }
        });

        Lampa.Template.add('tracks_loading', "\n    <div class=\"tracks-loading\">\n        <span>#{loading}...</span>\n    </div>\n");
        Lampa.Template.add('tracks_metainfo', "\n    <div class=\"tracks-metainfo\"></div>\n");
        Lampa.Template.add('tracks_metainfo_block', "\n    <div class=\"tracks-metainfo__line\">\n        <div class=\"tracks-metainfo__label\"></div>\n        <div class=\"tracks-metainfo__info\"></div>\n    </div>\n");
        Lampa.Template.add('tracks_css', "\n    <style>\n    .tracks-loading{margin-top:1em;display:-webkit-box;display:-webkit-flex;display:-moz-box;display:-ms-flexbox;display:flex;-webkit-box-align:start;-webkit-align-items:flex-start;-moz-box-align:start;-ms-flex-align:start;align-items:flex-start}.tracks-loading--compact{margin-top:0;margin-bottom:1em}.tracks-loading:before{content:'';display:inline-block;width:1.3em;height:1.3em;background:url('./img/loader.svg') no-repeat 50% 50%;-webkit-background-size:contain;-moz-background-size:contain;-o-background-size:contain;background-size:contain;margin-right:.4em}.tracks-loading>span{font-size:1.1em;line-height:1.1}.tracks-metainfo{margin-top:1em}.tracks-metainfo--compact{margin-top:0;margin-bottom:1.2em;font-size:.9em}.tracks-metainfo--compact .tracks-metainfo__line+.tracks-metainfo__line{margin-top:1em}.tracks-metainfo--compact .tracks-metainfo__info{padding-top:.5em}.tracks-metainfo--compact .tracks-metainfo__info>div>div{padding:.55em .8em}.tracks-metainfo--compact .tracks-metainfo__info>div+div{margin-top:.45em}.tracks-metainfo__line+.tracks-metainfo__line{margin-top:2em}.tracks-metainfo__label{opacity:.5;font-weight:600}.tracks-metainfo__info{padding-top:1em;line-height:1.2}.tracks-metainfo__info>div{background-color:rgba(0,0,0,0.22);display:-webkit-box;display:-webkit-flex;display:-moz-box;display:-ms-flexbox;display:flex;-webkit-border-radius:.3em;-moz-border-radius:.3em;border-radius:.3em;-webkit-flex-wrap:wrap;-ms-flex-wrap:wrap;flex-wrap:wrap}.tracks-metainfo__info>div.focus{background-color:rgba(255,255,255,0.06)}.tracks-metainfo__info>div>div{padding:1em;-webkit-flex-shrink:0;-ms-flex-negative:0;flex-shrink:0}.tracks-metainfo__info>div>div:not(:last-child){padding-right:1.5em}.tracks-metainfo__info>div+div{margin-top:1em}.tracks-metainfo__column--video,.tracks-metainfo__column--name{margin-right:auto}.tracks-metainfo__column--num{min-width:3em;padding-right:0}.tracks-metainfo__column--rate{min-width:7em;text-align:right}.tracks-metainfo__column--channels{min-width:5em;text-align:right}\n    </style>\n");
        $('body').append(Lampa.Template.get('tracks_css', {}, true));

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
