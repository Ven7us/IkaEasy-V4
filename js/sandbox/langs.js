import { normalizeLang, buildLanguage } from '../helper/langPack.js';

// The content script decides the language (js/langs.js) and sends its pack code here via set_params.
let current = null;

export default function setLang(lang) {
    const code = normalizeLang(lang) || 'en';
    if (code === current) {
        return;
    }

    current = code;
    window.LANGUAGE = buildLanguage(code);
    window.currentLanguage = code;
    moment.locale(code === 'gr' ? 'el' : code);
}
