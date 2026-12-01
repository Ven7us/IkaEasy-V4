/**
 * Chooses IkaEasy's language, in this order:
 *  1. the language picked in IkaEasy's settings (stored in extension storage, used on every world)
 *  2. on Gameforge (sXX-xx.ikariam.gameforge.com): the server's language, as IkaEasy always did
 *  3. elsewhere (a local address such as 127.0.0.1 / localhost has no server in it): read from the game page
 *  4. English
 * A change in the settings takes effect after a page reload.
 */
import { _modifyLANGUAGES } from './utils.js';
import assignedLng from './assignedLangs.js';
import sandbox from './sandbox.js';
import { LANGUAGE_NAMES, normalizeLang, buildLanguage } from './helper/langPack.js';

const CHOICE_KEY = 'ikaeasy_language';

export const LanguageSource = Object.freeze({
    SAVED: 'saved',
    SERVER: 'server',
    PAGE: 'page',
    DEFAULT: 'default'
});

function readChoice() {
    return new Promise((resolve) => {
        try {
            chrome.storage.local.get(CHOICE_KEY, (res) => {
                let v = res && res[CHOICE_KEY];
                try {
                    v = JSON.parse(v);
                } catch (e) {}
                resolve(typeof v === 'string' && LANGUAGE_NAMES[v] ? v : 'auto');
            });
        } catch (e) {
            resolve('auto');
        }
    });
}

/** Saves the settings choice: 'auto' or a pack code. Stored as JSON like other IkaEasy values. */
export function saveLanguageChoice(choice) {
    const value = (choice === 'auto' || LANGUAGE_NAMES[choice]) ? choice : 'auto';
    return new Promise((resolve) => {
        chrome.storage.local.set({ [CHOICE_KEY]: JSON.stringify(value) }, () => resolve(value));
    });
}

function fromServerAddress() {
    const m = /^s\d+-([a-z]+)\.ikariam\.gameforge\.com$/i.exec(top.location.hostname);
    if (!m) {
        return null;
    }

    const code = assignedLng[m[1].toLowerCase()];
    return LANGUAGE_NAMES[code] ? code : 'en';
}

// A page served from a local address is still the real game page, so it still says which language it is in.
function fromGamePage() {
    const root = document.documentElement;
    const meta = document.querySelector('meta[http-equiv="content-language" i]');
    const candidates = [root.getAttribute('lang'), root.getAttribute('xml:lang'), meta && meta.content];
    for (const c of candidates) {
        const code = normalizeLang(c);
        if (code) {
            return code;
        }
    }

    // Links and scripts of the game name its server or locale, e.g. s12-bg.ikariam.gameforge.com or bg_BG.
    const html = root.innerHTML.slice(0, 600000);
    const patterns = [
        [/s\d+-([a-z]{2})\.ikariam\.gameforge\.com/i, m => assignedLng[m[1].toLowerCase()]],
        [/["']language["']\s*[:=]\s*["']([a-z]{2})(?:[-_][a-z]{2})?["']/i, m => normalizeLang(m[1])],
        [/[\/="'?&]([a-z]{2})_([A-Z]{2})(?=[\/"'&.])/, m => normalizeLang(m[1])]
    ];
    for (const [re, map] of patterns) {
        const m = html.match(re);
        const code = m && map(m);
        if (code && LANGUAGE_NAMES[code]) {
            return code;
        }
    }

    return null;
}

/** What the language is without a choice in the settings. */
function detect() {
    const server = fromServerAddress();
    if (server) {
        return { code: server, source: LanguageSource.SERVER };
    }

    const page = fromGamePage();
    if (page) {
        return { code: page, source: LanguageSource.PAGE };
    }

    return { code: 'en', source: LanguageSource.DEFAULT };
}

const choice = await readChoice();
const detected = detect();
const active = choice !== 'auto' ? { code: choice, source: LanguageSource.SAVED } : detected;

/** For the settings page: { choice, code, source, detected: { code, source }, names } */
export const languageInfo = Object.freeze({ choice, code: active.code, source: active.source, detected, names: LANGUAGE_NAMES });

window.currentLanguage = active.code;
window.LANGUAGE = buildLanguage(active.code);
_modifyLANGUAGES();
moment.locale(active.code === 'gr' ? 'el' : active.code);

// templates are rendered in the sandbox, which needs the same language
sandbox.send('set_params', { lang: active.code });

console.info(`[IkaEasy] language: ${active.code} (${active.source}); without a choice it would be ${detected.code} (${detected.source})`);
