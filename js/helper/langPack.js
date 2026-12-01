/**
 * Language packs shared by the content script (js/langs.js) and the template sandbox (js/sandbox/langs.js).
 *
 * A pack is always English plus the chosen language on top, so a string that is missing (or empty) in a
 * translation shows in English, never blank or as a raw key. Packs are fresh objects: lang/en.js itself is
 * never modified.
 */
import allLangs from '../../lang/all.js';
import assignedLng from '../assignedLangs.js';

/** Codes that have a pack, with the name shown in the settings (in that language). */
export const LANGUAGE_NAMES = {
    en: 'English',
    bg: 'Български',
    de: 'Deutsch',
    el: 'Ελληνικά',
    gr: 'Ελληνικά (gr)',
    es: 'Español',
    it: 'Italiano',
    lt: 'Lietuvių',
    pl: 'Polski',
    ru: 'Русский',
    sr: 'Српски',
    tr: 'Türkçe'
};

/**
 * Maps a language or server code ("bg", "bg-BG", "pt_BR", "us", "ar") to a pack code.
 * Known languages without a pack map to English; unknown codes return null.
 */
export function normalizeLang(code) {
    if (typeof code !== 'string') {
        return null;
    }

    const c = code.trim().toLowerCase().split(/[-_]/)[0];
    if (!/^[a-z]{2,3}$/.test(c)) {
        return null;
    }
    if (allLangs[c]) {
        return c;
    }
    if (assignedLng[c] && allLangs[assignedLng[c]]) {
        return assignedLng[c];
    }

    return ['fr', 'pt', 'nl', 'hu', 'ro', 'cs', 'sk', 'sl', 'da', 'no', 'nb', 'sv', 'fi', 'lv', 'et', 'he', 'ar', 'fa', 'zh', 'vi', 'id', 'ms'].indexOf(c) > -1 ? 'en' : null;
}

function applyVariables(str, params) {
    return str.replace(/\%(~?)(\w+)(?::(\w+))?\%/g, (s, glob, key, p) => {
        let res = params && params[key];
        if (typeof res === 'function') {
            res = res.call(params, p);
        }
        return (res == null) ? s : res;
    });
}

/** English + the given language; empty translations are skipped. Includes getLocalizedString(key, params). */
export function buildLanguage(code) {
    const pack = Object.assign({}, allLangs.en);
    const extra = (code && code !== 'en') ? allLangs[code] : null;
    if (extra) {
        Object.keys(extra).forEach((k) => {
            if (typeof extra[k] === 'string' && extra[k].trim() !== '') {
                pack[k] = extra[k];
            }
        });
    }

    pack.getLocalizedString = function (key, params) {
        let str = pack[key];
        if (typeof str !== 'string' || !str) {
            str = allLangs.en[key];
        }
        if (typeof str !== 'string' || !str) {
            return key;
        }

        return params ? applyVariables(str, params) : str;
    };

    return pack;
}
