import Win from '../../helper/win.js';
import Parent from './dummy.js';
import { addToLeftMenu } from '../../utils.js';
import * as EmpireRefresh from '../../data/empireRefresh.js';

const BG_STATUS = {
    off: 'off',
    paused: 'paused (tab hidden)',
    idle: 'idle',
    refreshing: 'refreshing'
};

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
            this._window = null;
            EmpireRefresh.events.off('status.empireWindow');
            this.activeModule && this.activeModule.destroy();
            this.activeModule = null;
        });

        this._window.on('ready', async () => {
            this._window.getContent().addClass('ikaeasy-empire-wrapper');

            const tpl = await this.render('dummy/empire/window', {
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
        });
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
            $state.text(`— ${BG_STATUS[state] || state}${state === 'refreshing' && s.left ? ` (${s.left} left)` : ''}`);
        };

        $bar.find('.ie-bg-refresh-toggle').change((e) => {
            this.options.set('empire_bg_refresh', e.currentTarget.checked);
            EmpireRefresh.kick();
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
        this.activeModule && this.activeModule.destroy();
    }
}

export default Module;
