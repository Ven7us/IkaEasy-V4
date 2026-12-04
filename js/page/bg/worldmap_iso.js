import Parent from './dummy.js';
import {secondToTime, getInt} from '../../utils.js';
import { estimateSailing } from '../../data/sailing.js';

class World extends Parent {
    init() {
        if (this.options.get('world_search_island', true)) {
            this.createModule('worldmap-islandSearch', (module) => {
                this.searchIslands = module;

                this.sentEmptyIslands = {};
                this.islandsTimeTravel();
                this.updateIkalogsMap();
            });
        } else {
            this.sentEmptyIslands = {};
            this.islandsTimeTravel();
            this.updateIkalogsMap();
        }
    }

    mapChanged() {
        this.updateIkalogsMap();
    }

    // Used to upload empty islands to ikalogs.ru using a built-in island table that only fits one world
    // (it crashed elsewhere). Dropped: IkaEasy no longer sends map data to third parties.
    updateIkalogsMap() {
    }


    islandsTimeTravel() {
        // init() runs on every game update and the game reuses its tiles: replace the handler, don't stack it
        $('.islandTile, #mapCoordInput .submitButton').off('click.ietravel').on('click.ietravel', () => {
            this.showTravelTime();
        });

        this.showTravelTime();
    }

    showTravelTime(){
        let $el = $('#ikaeasy_islands_travel_time');

        if (!$el.length) {
            $el = $('<div id="ikaeasy_islands_travel_time"></div>');
            $('#mapCoordInput').prepend($el);
        }

        setTimeout(() => {
            let activeIsland = this.getActiveIsland();
            let targetIsland = this.getWorldActiveIsland();

            if (!activeIsland || !targetIsland) {
                $el.html('');
                return;
            }

            let x = targetIsland.x - activeIsland.x;
            let y = targetIsland.y - activeIsland.y;
            let distance = Math.sqrt(Math.pow(x, 2) + Math.pow(y, 2));

            // cargo ship time, using this world's speed measured on the transport screen
            let est = estimateSailing(this._data.cities.selectedCityId, distance);
            $el.html(`${est.measured ? '' : '≈'}${secondToTime(est.seconds)}`)
                .attr('title', LANGUAGE.getLocalizedString(est.measured ? 'map.sail_measured' : 'map.sail_estimate'));
        }, 400);
    }

    getActiveIsland(){
        let city = this._data.cities[`city_${this._data.cities.selectedCityId}`];
        let m = city && String(city.coords || '').match(/(\d+)\s*:\s*(\d+)/);
        if (m) {
            return { x: getInt(m[1]), y: getInt(m[2]) };
        }

        let res = $('#js_citySelectContainer a').text().split(' ');

        if (typeof res !== 'undefined') {
            res = res[0].split(':');

            return {
                x: getInt(res[0]),
                y: getInt(res[1])
            };
        }

        return null;
    }

    getWorldActiveIsland(){
        return {
            x: getInt($('#inputXCoord').val()),
            y: getInt($('#inputYCoord').val())
        };
    }

}

export default World;
