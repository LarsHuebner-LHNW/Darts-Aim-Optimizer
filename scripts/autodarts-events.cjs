// SPDX-License-Identifier: MPL-2.0
'use strict';

const BOARD_RADIUS_MM = 170;

function normalizeThrow(dart) {
  if (!dart || typeof dart !== 'object' || Array.isArray(dart)) return null;
  if (dart.failed === true || dart.bouncer === true) return {field: 'Miss', position: null};

  const name = typeof dart.segmentName === 'string' ? dart.segmentName.trim().toUpperCase() : '';
  let field = null;
  if (name === 'MISS' || /^M(?:[1-9]|1\d|20)$/.test(name)) field = 'Miss';
  else if (/^[SDT](?:[1-9]|1\d|20)$/.test(name)) field = name;
  else if ((name === 'BULL' || dart.segmentNumber === 25) && dart.multiplier === 2) field = 'IB';
  else if ((name === 'BULL' || dart.segmentNumber === 25) && dart.multiplier === 1) field = 'OB';
  if (!field) return null;

  // Board Manager coordinates use the outer double wire as radius one.
  const x = dart.coordsX * BOARD_RADIUS_MM;
  const y = dart.coordsY * BOARD_RADIUS_MM;
  const hasPosition = typeof dart.coordsX === 'number' && typeof dart.coordsY === 'number'
    && Number.isFinite(x) && Number.isFinite(y);
  return {field, position: hasPosition ? {x, y} : null};
}

function createTracker() {
  let initialized = false;
  let consumed = 0;
  let takingOut = false;
  let ready = false;
  let message = 'Waiting for an Autodarts Board Manager 2.1 snapshot.';

  function ingest(packet) {
    if (!packet || packet.type !== 'state' || !packet.data || typeof packet.data !== 'object') return [];
    const state = packet.data;
    if (state.running === false) {
      initialized = false;
      takingOut = false;
      ready = false;
      message = 'Autodarts detection is stopped.';
      return [];
    }
    if (state.running !== true || !['throw', 'takeout', 'takeoutInProgress'].includes(state.status)
      || !Array.isArray(state.throws) || state.throws.length > 3) {
      ready = false;
      message = 'Unrecognized board snapshot. This helper expects Board Manager 2.1 throw data.';
      return [];
    }

    // `connected` describes the cloud link. Local detection can keep running
    // without that link, so its value does not determine readiness.
    ready = state.throws.every(dart => normalizeThrow(dart) !== null);
    message = ready ? 'Autodarts detection is ready.'
      : 'Unrecognized throw data. This helper expects Board Manager 2.1 fields.';

    const count = state.throws.length;
    // Connecting or restarting detection can replay darts already in the board.
    // Each transport connection uses a new tracker and establishes a baseline.
    if (!initialized || state.event === 'started') {
      initialized = true;
      consumed = count;
      takingOut = state.event === 'takeoutStarted' || state.status === 'takeoutInProgress';
      return [];
    }
    if (!ready) {
      consumed = Math.max(consumed, count);
      return [];
    }

    if (state.event === 'takeoutStarted' || state.status === 'takeoutInProgress') {
      takingOut = true;
      return [];
    }
    if (count === 0) {
      // Only a ready, empty board establishes the boundary between visits.
      // Partial removals and populated takeout frames cannot create new darts.
      if (state.status === 'throw' || state.event === 'takeoutFinished') {
        consumed = 0;
        takingOut = false;
      }
      return [];
    }
    if (count < consumed) takingOut = true;
    if (takingOut || count <= consumed) return [];

    const additions = state.throws.slice(consumed).map(normalizeThrow).filter(Boolean);
    consumed = count;
    return additions;
  }

  return {ingest, get state() { return {ready, message}; }};
}

module.exports = {createTracker};
