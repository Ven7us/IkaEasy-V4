import Win from '../../helper/win.js';
import Parent from './dummy.js';
import { addToLeftMenu } from '../../utils.js';
import * as EmpireRefresh from '../../data/empireRefresh.js';

// Live refresh: while the window is open and the game tab visible, the open tab re-reads its data
const LIVE_DEFAULT = 10;    // seconds
const LIVE_MIN = 5;
const LIVE_MAX = 300;
const LIVE_FIRST_DELAY = 300;   // ms, lets a just-opened tab draw its stored data first


class Module extends Parent {
    init() {
        if (!$('.ikaeasy-empire').length) {
            this.addLeftMenu();
        }
    }

    updated() {
        if (this.activeModule) {
            this.activeModule.refresh();
            this.activeModule.updated();
        }
    }

    createWindow() {
        if (!$('#ikaeasy-military-css').length) {
            $('head').append(`<link id="ikaeasy-military-css" href="${chrome.runtime.getURL('css/ikaeasy-military.css')}" rel="stylesheet" type="text/css" />`);
        }

        this._window = new Win({
            title: LANGUAGE.getLocalizedString('dummy_empire').replace('<br/>', ' '),
            width: '90%'
        });

        this._window.on('close', () => {
            this.stopLive();
            this._window = null;
            EmpireRefresh.events.off('status.empireWindow');
            this.activeModule && this.activeModule.destroy();
            this.activeModule = null;
        });

        this._window.on('ready', async () => {
            this._window.getContent().addClass('ikaeasy-empire-wrapper');

            const tpl = await this.render('dummy/empire/window', {
                liveEnabled: this.liveEnabled(),
                liveInterval: this.liveInterval(),
                bgEnabled: EmpireRefresh.enabled(),
                bgInterval: Math.round(this.refreshInterval() / 60000)
            });
            const $el = $(tpl);
            this._window.getContent().empty().append($el);
            this.$content = this._window.getContent().find('#tabReport');

            $el.find('.tab').click((e) => {
                this.changeTab($(e.currentTarget).data('tab'));
            });

            this.bindBackgroundSettings();
            this.changeTab('resources');
            this.startLive();
        });
    }

    /* ---------- live refresh while the window is open ---------- */

    liveEnabled() {
        return this.options.get('empire_live_refresh', true) !== false;
    }

    // seconds between the end of one round and the start of the next
    liveInterval() {
        const sec = parseInt(this.options.get('empire_live_interval')) || LIVE_DEFAULT;
        return Math.min(Math.max(sec, LIVE_MIN), LIVE_MAX);
    }

    startLive() {
        this.stopLive();
        this._liveVisibility = () => !document.hidden && this.liveSoon();
        document.addEventListener('visibilitychange', this._liveVisibility);
        this.liveSoon();
    }

    stopLive() {
        clearTimeout(this._liveTimer);
        this._liveTimer = null;
        if (this._liveVisibility) {
            document.removeEventListener('visibilitychange', this._liveVisibility);
            this._liveVisibility = null;
        }
    }

    // next round as soon as possible (window opened, tab switched, game tab visible again)
    liveSoon() {
        this.scheduleLive(LIVE_FIRST_DELAY);
    }

    scheduleLive(ms) {
        clearTimeout(this._liveTimer);
        if (this._window) {
            this._liveTimer = setTimeout(() => this.liveTick(), ms);
        }
    }

    async liveTick() {
        if (!this._window) {
            return;
        }
        // a round still running (slow answers) is never doubled: the next one waits for it
        if (this._liveBusy) {
            this.scheduleLive(1000);
            return;
        }
        if (document.hidden || !this.liveEnabled() || !this.activeModule || !this.activeModule.liveRefresh) {
            this.scheduleLive(this.liveInterval() * 1000);
            return;
        }

        this._liveBusy = true;
        try {
            await this.activeModule.liveRefresh();
        } catch (e) {
            console.warn('[IkaEasy] live refresh failed', e);
        } finally {
            this._liveBusy = false;
        }
        this.scheduleLive(this.liveInterval() * 1000);
    }

    refreshInterval() {
        let min = parseInt(this.options.get('empire_bg_refresh_interval')) || 5;
        return Math.min(Math.max(min, 2), 120) * 60000;
    }

    bindBackgroundSettings() {
        const $bar = this._window.getContent().find('.ie-empire-bgbar');
        const $state = $bar.find('.ie-bg-refresh-state');
        const show = (s) => {
            const state = (s && s.state) || 'idle';
            const left = state === 'refreshing' && s.left ? ` (${LANGUAGE.getLocalizedString('empire.bg_left', { COUNT: s.left })})` : '';
            $state.text(`— ${LANGUAGE.getLocalizedString(`empire.bg_${state}`)}${left}`);
        };

        $bar.find('.ie-bg-refresh-toggle').change((e) => {
            this.options.set('empire_bg_refresh', e.currentTarget.checked);
            EmpireRefresh.kick();
        });

        $bar.find('.ie-live-refresh-toggle').change((e) => {
            this.options.set('empire_live_refresh', e.currentTarget.checked);
            this.liveSoon();
        });

        $bar.find('.ie-live-refresh-interval').change((e) => {
            let sec = parseInt(e.currentTarget.value) || LIVE_DEFAULT;
            sec = Math.min(Math.max(sec, LIVE_MIN), LIVE_MAX);
            e.currentTarget.value = sec;
            this.options.set('empire_live_interval', sec);
            this.scheduleLive(sec * 1000);
        });

        $bar.find('.ie-bg-refresh-interval').change((e) => {
            let min = parseInt(e.currentTarget.value) || 5;
            min = Math.min(Math.max(min, 2), 120);
            e.currentTarget.value = min;
            this.options.set('empire_bg_refresh_interval', min);
            EmpireRefresh.kick();
            this.activeModule && this.activeModule.draw();
        });

        EmpireRefresh.events.off('status.empireWindow');
        EmpireRefresh.events.on('status.empireWindow', () => show(EmpireRefresh.getStatus()));
        show(EmpireRefresh.getStatus());
    }

    close() {
        if (!this._window) {
            return;
        }

        this._window.remove();
    }

    updateContent() {
        if (this.activeModule) {
            this.$content.empty().append(this.activeModule.$el);
        }
    }

    async changeTab(tab) {
        if (!this._window) {
            return;
        }

        let $tab = this._window.getContent().find(`.tabmenu .tab[data-tab="${tab}"]`);
        if ($tab.hasClass('selected')) {
            return;
        }

        $tab.addClass('selected').siblings().removeClass('selected');
        this.activeModule && this.activeModule.destroy();

        try {
            let {default: module} = await import(`../../../js/page/modules/empire/${tab}.js`);
            this.activeModule = new module(this);
            this.liveSoon();
        } catch (error) {
            console.log(error);
        }
    }

    async addLeftMenu() {
        const el = await addToLeftMenu('image_empire', LANGUAGE.getLocalizedString('dummy_empire'), false, this.options.get('quick_menu'));
        const $li = el;
        $li.addClass('ikaeasy-empire');
        $li.click(() => {
            this.toggle();
        });
    }

    toggle(b) {
        if (typeof b !== 'boolean') {
            b = !this._window;
        }

        if (b) {
            if (!this._window) {
                this.createWindow();
            }
        } else {
            this._window && this._window.remove();
        }
    }


    destroy() {
        this.stopLive();
        this.activeModule && this.activeModule.destroy();
    }
}

export default Module;
