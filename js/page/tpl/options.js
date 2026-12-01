import Parent from './dummy.js';
import { execute_js } from '../../utils.js';
import { languageInfo, saveLanguageChoice } from '../../langs.js';

class Page extends Parent {

    async init() {
        await this.addTab();
        this.$page = $('#tab_options');
    }

    async addTab() {
        let $tab = $('#js_tab_ikaeasy');
        if (!$tab.length) {
            const tpl = await this.render('options-tab');
            $tab = $(tpl);
            $tab.click(() => {
                this.selectTab();
            });
            $('#js_tab_options').after($tab);
        }
    }

    async selectTab() {
        $('#js_tab_ikaeasy').addClass('selected').siblings().removeClass('selected');

        const tpl = await this.render('options-page', { list: this.options.getList(), options: this.options, language: this.languageData() });
        this.$page.html(tpl);

        // the language is chosen while the page loads, so a new choice applies after a reload
        this.$page.find('select.ikaeasy-language-select').change(async (e) => {
            await saveLanguageChoice(e.currentTarget.value);
            this.$page.find('.ikaeasy-language-saved').show();
        });

        this.$page.find('input[type="checkbox"]').change((e) => {
            let $input = $(e.currentTarget);
            let name = $input.attr('name');

            this.options.set(name, $input.prop('checked'));
        });

        execute_js('ikariam.templateView.mainbox.scrollbar.adjustSize();');

    }

    languageData() {
        const lget = (k, p) => LANGUAGE.getLocalizedString(k, p);
        const names = languageInfo.names;
        const detected = languageInfo.detected;
        return {
            choice: languageInfo.choice,
            list: Object.keys(names).map(code => ({ code, name: names[code] })),
            autoLabel: `${lget('option.language_auto')} (${names[detected.code]})`,
            hint: lget('option.language_hint', {
                NAME: names[languageInfo.code],
                SOURCE: lget(`option.language_source_${languageInfo.source}`)
            })
        };
    }

}

export default Page;
