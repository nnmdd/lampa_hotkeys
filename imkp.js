// imkp.js — v2.0.0
(function () {
	'use strict';

	var PLUGIN_VERSION = '2.0.0';

	if (window.rating_plugin) return;
	window.rating_plugin = PLUGIN_VERSION;

	var API_URL = 'https://kinopoiskapiunofficial.tech/';
	var API_HEADERS = {
		'X-API-KEY': '31760b7e-913f-4367-91e9-1c17ba770ec2'
	};
	var CACHE_TIME_OK = 60 * 60 * 24 * 1000;      // 24 часа для найденных рейтингов
	var CACHE_TIME_EMPTY = 60 * 60 * 1000;        // 1 час для ненайденных

	function cleanTitle(str) {
		if (!str) return '';
		return String(str).replace(/[\s.,:;’'`!?]+/g, ' ').trim();
	}

	function kpCleanTitle(str) {
		return cleanTitle(str)
			.replace(/^[ \/\\]+/, '')
			.replace(/[ \/\\]+$/, '')
			.replace(/\+( *[+\/\\])+/g, '+')
			.replace(/([+\/\\] *)+\+/g, '+')
			.replace(/( *[\/\\]+ *)+/g, '+');
	}

	function normalizeTitle(str) {
		if (!str) return '';
		return cleanTitle(
			String(str)
				.toLowerCase()
				.replace(/[\-\u2010-\u2015\u2E3A\u2E3B\uFE58\uFE63\uFF0D]+/g, '-')
				.replace(/ё/g, 'е')
		);
	}

	function equalTitle(t1, t2) {
		return typeof t1 === 'string' && typeof t2 === 'string' && normalizeTitle(t1) === normalizeTitle(t2);
	}

	function containsTitle(str, title) {
		if (typeof str !== 'string' || typeof title !== 'string') return false;
		var nStr = normalizeTitle(str);
		var nTitle = normalizeTitle(title);
		return Boolean(nStr && nTitle && nStr.indexOf(nTitle) !== -1);
	}

	function isSeriesItem(item) {
		var t = String((item && item.type) || '').toUpperCase();
		return t === 'TV_SERIES' || t === 'MINI_SERIES' || t === 'TV_SHOW';
	}

	function rating_kp_imdb(card, render) {
		var network = new Lampa.Reguest();
		var title = card.title || card.name || '';
		var orig = card.original_title || card.original_name || '';
		var clean_title = kpCleanTitle(title || orig);
		var clean_orig = kpCleanTitle(orig);
		var imdb_id = card.imdb_id || (card.external_ids && card.external_ids.imdb_id) || '';
		var kp_id = card.kinopoisk_id || card.kp_id || '';
		var is_tv = Boolean(card.first_air_date || card.number_of_seasons || (!card.title && card.name));
		var search_date = card.release_date || card.first_air_date || card.last_air_date || '0000';
		var search_year = parseInt(String(search_date).slice(0, 4), 10) || 0;
		var cache_key = (is_tv ? 'tv_' : 'm_') + card.id;

		function requestApi(url, onSuccess, onError) {
			network.clear();
			network.timeout(15000);
			network['native'](url, onSuccess, function (a, c) {
				// Фоллбек на silent (через прокси Lampa), если прямой запрос не прошёл
				network.clear();
				network.timeout(15000);
				network.silent(url, onSuccess, onError, false, {
					headers: API_HEADERS
				});
			}, false, {
				headers: API_HEADERS
			});
		}

		function getCache() {
			var timestamp = new Date().getTime();
			var cache = Lampa.Storage.cache('kp_rating', 500, {});
			var entry = cache[cache_key];
			if (entry) {
				var ttl = (entry.kp || entry.imdb) ? CACHE_TIME_OK : CACHE_TIME_EMPTY;
				if ((timestamp - entry.timestamp) > ttl) {
					delete cache[cache_key];
					Lampa.Storage.set('kp_rating', cache);
					return false;
				}
				return entry;
			}
			return false;
		}

		function setCache(data) {
			var cache = Lampa.Storage.cache('kp_rating', 500, {});
			data.timestamp = new Date().getTime();
			cache[cache_key] = data;
			Lampa.Storage.set('kp_rating', cache);
			return data;
		}

		function showRating(data) {
			$('.wait_rating', render).remove();
			if (!data) return;

			var kp_val = (data.kp !== null && data.kp !== undefined && !isNaN(parseFloat(data.kp))) ? parseFloat(data.kp) : 0;
			var imdb_val = (data.imdb !== null && data.imdb !== undefined && !isNaN(parseFloat(data.imdb))) ? parseFloat(data.imdb) : 0;

			if (kp_val > 0) {
				$('.rate--kp', render).removeClass('hide').find('> div').eq(0).text(kp_val.toFixed(1));
			}
			if (imdb_val > 0) {
				$('.rate--imdb', render).removeClass('hide').find('> div').eq(0).text(imdb_val.toFixed(1));
			}
		}

		function showError(a, c) {
			$('.wait_rating', render).remove();
			console.warn('[KP Rating] request error:', network.errorDecode(a, c));
		}

		function finishWithFilm(film) {
			var id = film.kinopoiskId || film.filmId || film.kp_id || film.kinopoisk_id;
			var hasKp = film.ratingKinopoisk !== null && film.ratingKinopoisk !== undefined && !isNaN(parseFloat(film.ratingKinopoisk));
			var hasImdb = film.ratingImdb !== null && film.ratingImdb !== undefined && !isNaN(parseFloat(film.ratingImdb));

			if (hasKp || hasImdb) {
				var cached = setCache({
					kp: hasKp ? parseFloat(film.ratingKinopoisk) : 0,
					imdb: hasImdb ? parseFloat(film.ratingImdb) : 0
				});
				return showRating(cached);
			}

			if (!id) {
				return showRating(setCache({ kp: 0, imdb: 0 }));
			}

			fetchByKpId(id);
		}

		function fetchByKpId(id) {
			requestApi(API_URL + 'api/v2.2/films/' + encodeURIComponent(id), function (data) {
				var kp = (data && data.ratingKinopoisk !== null && data.ratingKinopoisk !== undefined) ? parseFloat(data.ratingKinopoisk) : 0;
				var imdb = (data && data.ratingImdb !== null && data.ratingImdb !== undefined) ? parseFloat(data.ratingImdb) : 0;
				var cached = setCache({
					kp: isNaN(kp) ? 0 : kp,
					imdb: isNaN(imdb) ? 0 : imdb
				});
				showRating(cached);
			}, showError);
		}

		function chooseFilm(items) {
			if (!items || !items.length) {
				return showRating(setCache({ kp: 0, imdb: 0 }));
			}

			var is_sure = false;
			var is_imdb = false;

			items.forEach(function (c) {
				var year = c.start_date || c.year || '0000';
				c.tmp_year = parseInt(String(year).slice(0, 4), 10) || 0;
			});

			if (imdb_id) {
				var byImdb = items.filter(function (elem) {
					return (elem.imdb_id || elem.imdbId) === imdb_id;
				});
				if (byImdb.length) {
					items = byImdb;
					is_sure = true;
					is_imdb = true;
				}
			}

			var cards = items;

			if (!is_imdb && cards.length > 1) {
				var byType = cards.filter(function (elem) {
					return is_tv ? isSeriesItem(elem) : !isSeriesItem(elem);
				});
				if (byType.length) cards = byType;
			}

			if (!is_imdb && cards.length) {
				if (orig) {
					var byOrig = cards.filter(function (elem) {
						return containsTitle(elem.orig_title || elem.nameOriginal, orig) ||
							containsTitle(elem.en_title || elem.nameEn, orig) ||
							containsTitle(elem.title || elem.ru_title || elem.nameRu, orig);
					});
					if (byOrig.length) {
						cards = byOrig;
						is_sure = true;
					}
				}
				if (title) {
					var byTitle = cards.filter(function (elem) {
						return containsTitle(elem.title || elem.ru_title || elem.nameRu, title) ||
							containsTitle(elem.en_title || elem.nameEn, title) ||
							containsTitle(elem.orig_title || elem.nameOriginal, title);
					});
					if (byTitle.length) {
						cards = byTitle;
						is_sure = true;
					}
				}
				if (cards.length > 1 && search_year) {
					var byYear = cards.filter(function (c) {
						return c.tmp_year === search_year;
					});
					if (!byYear.length) {
						byYear = cards.filter(function (c) {
							return c.tmp_year && c.tmp_year >= search_year - 1 && c.tmp_year <= search_year + 1;
						});
					}
					if (byYear.length) cards = byYear;
				}
			}

			if (cards.length > 1 && !is_imdb) {
				var exact = cards.filter(function (c) {
					var matchOrig = orig && (
						equalTitle(c.orig_title || c.nameOriginal, orig) ||
						equalTitle(c.en_title || c.nameEn, orig) ||
						equalTitle(c.title || c.ru_title || c.nameRu, orig)
					);
					var matchTitle = title && (
						equalTitle(c.title || c.ru_title || c.nameRu, title) ||
						equalTitle(c.en_title || c.nameEn, title) ||
						equalTitle(c.orig_title || c.nameOriginal, title)
					);
					return Boolean(matchOrig || matchTitle);
				});
				if (exact.length) {
					cards = exact;
					is_sure = true;
				}
			}

			if (cards.length >= 1 && is_sure && !is_imdb) {
				var candidate = cards[0];
				if (search_year && candidate.tmp_year) {
					is_sure = candidate.tmp_year >= search_year - 1 && candidate.tmp_year <= search_year + 1;
				}
				if (is_sure) {
					var exactMatch = false;
					if (orig) {
						exactMatch = exactMatch ||
							equalTitle(candidate.orig_title || candidate.nameOriginal, orig) ||
							equalTitle(candidate.en_title || candidate.nameEn, orig) ||
							equalTitle(candidate.title || candidate.ru_title || candidate.nameRu, orig);
					}
					if (title) {
						exactMatch = exactMatch ||
							equalTitle(candidate.title || candidate.ru_title || candidate.nameRu, title) ||
							equalTitle(candidate.en_title || candidate.nameEn, title) ||
							equalTitle(candidate.orig_title || candidate.nameOriginal, title);
					}
					is_sure = exactMatch;
				}
			}

			if (cards.length >= 1 && is_sure) {
				finishWithFilm(cards[0]);
			} else {
				showRating(setCache({ kp: 0, imdb: 0 }));
			}
		}

		function searchByKeyword(keyword, onEmpty) {
			if (!keyword) {
				if (onEmpty) onEmpty();
				else chooseFilm([]);
				return;
			}
			var url = Lampa.Utils.addUrlComponent(API_URL + 'api/v2.2/films', 'keyword=' + encodeURIComponent(keyword));
			if (search_year) {
				url = Lampa.Utils.addUrlComponent(url, 'yearFrom=' + (search_year - 1));
				url = Lampa.Utils.addUrlComponent(url, 'yearTo=' + (search_year + 1));
			}
			requestApi(url, function (json) {
				var list = (json && json.items && json.items.length) ? json.items : ((json && json.films && json.films.length) ? json.films : []);
				if (list.length) chooseFilm(list);
				else if (onEmpty) onEmpty();
				else chooseFilm([]);
			}, showError);
		}

		function searchFilm() {
			if (kp_id) {
				fetchByKpId(kp_id);
				return;
			}

			var fallbackByTitle = function () {
				searchByKeyword(clean_title, function () {
					if (clean_orig && clean_orig !== clean_title) {
						searchByKeyword(clean_orig);
					} else {
						chooseFilm([]);
					}
				});
			};

			if (imdb_id) {
				var urlImdb = Lampa.Utils.addUrlComponent(API_URL + 'api/v2.2/films', 'imdbId=' + encodeURIComponent(imdb_id));
				requestApi(urlImdb, function (json) {
					var list = (json && json.items && json.items.length) ? json.items : [];
					if (list.length) chooseFilm(list);
					else fallbackByTitle();
				}, fallbackByTitle);
			} else {
				fallbackByTitle();
			}
		}

		var cached = getCache();
		if (cached) {
			showRating(cached);
		} else {
			searchFilm();
		}
	}

	function startPlugin() {
		Lampa.Listener.follow('full', function (e) {
			if (e.type === 'complite' && e.data && e.data.movie) {
				var render = e.object.activity.render();
				if ($('.rate--kp', render).length && $('.rate--kp', render).hasClass('hide') && !$('.wait_rating', render).length) {
					$('.info__rate', render).after('<div style="width:2em;margin-top:1em;margin-right:1em" class="wait_rating"><div class="broadcast__scan"><div></div></div></div>');
					rating_kp_imdb(e.data.movie, render);
				}
			}
		});
		console.log('[KP Rating] loaded v' + PLUGIN_VERSION);
	}

	if (window.appready) {
		startPlugin();
	} else {
		Lampa.Listener.follow('app', function (e) {
			if (e.type === 'ready') startPlugin();
		});
	}
})();
