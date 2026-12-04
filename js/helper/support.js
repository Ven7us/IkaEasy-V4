import Win from './win.js';
import {getServerDomain, getServerWorld} from '../utils.js';
import Render from './templater.js';

// Reports open a new GitHub issue with the form filled in; nothing is sent until the user submits it there.
const ISSUES_URL = 'https://github.com/Ven7us/IkaEasy-V4/issues/new';
// Longer links are refused by GitHub, so the debug data is then shown in the form to paste by hand.
const MAX_URL_LENGTH = 8000;

class Support {

    show() {
        if ($('#ikaeasy-support-win').length) {
            return;
        }

        let win = new Win({
            title: 'IkaEasy',
            subtitle: LANGUAGE.getLocalizedString('support_text'),
        });

        win.on('ready', async () => {
            const tpl = await Render('helper-support', {});
            this.$el = $(tpl);
            win.getContent().empty().append(this.$el);

            let $textarea = this.$el.find('textarea[name="content"]');
            $textarea.keydown((e) => {
                if ([8, 37, 38, 39, 40, 46].indexOf(e.keyCode) > -1) {
                    return true;
                }

                let len = $textarea.val().length;
                if (len >= 4000) {
                    e.preventDefault();
                }
            });

            let $issueType = this.$el.find('select[name="issueType"]');
            const $agreeCheck = this.$el.find('input[name="agreeCheck"]');
            const $button = this.$el.find('button');

            $issueType.change(() => {
                let isBug = $issueType.val() === 'Bug';
                this.$el.find('input[name="issueDetails"]').closest('div').toggleClass('ikaeasy-disabled-div', !isBug);
                $('#issueDetails').prop('disabled', !isBug);
                if (!isBug) {
                    $('#issueDetails').prop('checked', false);
                }

                if (!isBug) {
                    $button.prop('disabled', false);
                    $agreeCheck.closest('div').prop('hidden', true);
                } else {
                    $agreeCheck.closest('div').prop('hidden', false);
                    $button.prop('disabled', !$agreeCheck.prop('checked'));
                }
            });

            $agreeCheck.change(() => {
                $button.prop('disabled', !$agreeCheck.prop('checked'));
            });

            $button.click((e) => {
                e.preventDefault();
                let $input = this.$el.find('input[name="issueTitle"]');
                let type = $issueType.val();
                let title = $input.val().trim();
                let desc = $textarea.val().trim();
                let details = ((type === 'Bug') && (this.$el.find('input[name="issueDetails"]').prop('checked')));

                if (!title) {
                    $input.focus();
                    return;
                }

                if (!desc) {
                    $textarea.focus();
                    return;
                }

                const debugJson = details ? this.debugJson() : null;
                let url = this.issueUrl(type, title, this.issueBody(desc, details, debugJson));
                let tooLong = false;
                if ((debugJson) && (url.length > MAX_URL_LENGTH)) {
                    tooLong = true;
                    url = this.issueUrl(type, title, this.issueBody(desc, details, null));
                }

                // Opened from the click itself, so the browser does not treat it as a popup.
                window.open(url, '_blank', 'noopener');

                if (tooLong) {
                    this.$el.find('.ikaeasy-support-debug').prop('hidden', false)
                        .find('textarea').val('```json\n' + debugJson + '\n```');
                } else {
                    win.remove();
                }
            });
        });
    }

    issueUrl(type, title, body) {
        const params = new URLSearchParams({
            title: title,
            body: body,
            labels: (type === 'Bug') ? 'bug' : 'enhancement'
        });

        return `${ISSUES_URL}?${params.toString()}`;
    }

    issueBody(desc, details, debugJson) {
        const cityId = (Front.data.city) ? Front.data.city.id : Front.data.cities.selectedCityId;
        let lines = [
            desc,
            '',
            '---',
            '',
            '|Field|Value|',
            '|-----|-----|',
            `|version|${Front.app_version || '-'}|`,
            `|server|${getServerDomain()}|`,
            `|world|${getServerWorld()}|`,
            `|language|${window.currentLanguage || '-'}|`
        ];

        if (details) {
            lines.push(
                `|background|${Front.bg || '-'}|`,
                `|template|${Front.tpl || '-'}|`,
                `|avatarId|${Front.data.avatarId || '-'}|`,
                `|cityId|${cityId || '-'}|`,
                '',
                '### Data',
                ''
            );

            if (debugJson) {
                lines.push('<details>', '<summary>Click to show JSON data</summary>', '', '```json', debugJson, '```', '', '</details>');
            } else {
                lines.push('_The JSON data was too long for the link. Paste it here from the IkaEasy report window._');
            }
        }

        return lines.join('\n');
    }

    debugJson() {
        try {
            return JSON.stringify(Front.ikaeasyData.getJson());
        } catch (e) {
            console.error(e);
            return null;
        }
    }
}

export default new Support();
