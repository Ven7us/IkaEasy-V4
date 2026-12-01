/**
 * When the game page itself last sent or finished an ajax request (reported by inner/ikaeasy.js).
 * IkaEasy's own requests are not counted. Background refresh waits for a quiet moment, and our responses
 * don't overwrite the page's actionRequest if the game made a newer request meanwhile.
 */
let lastActivity = 0;

export function noteGameActivity() {
    lastActivity = _.now();
}

export function lastGameActivity() {
    return lastActivity;
}

export function gameIdleFor(ms) {
    return _.now() - lastActivity >= ms;
}
