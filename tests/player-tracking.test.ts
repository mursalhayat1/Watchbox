import { describe, expect, it } from 'vitest';
import {
  buildResumeMessages,
  buildStateRequest,
  parseTrackingMessage,
  trackingKind,
} from '../src/lib/player-tracking';

describe('trackingKind', () => {
  it('maps providers to their bridge', () => {
    expect(trackingKind('nxsha')).toBeNull();
    expect(trackingKind('vidbolt')).toBe('vidbolt');
    expect(trackingKind('vidgold')).toBe('player-event');
    expect(trackingKind('vidmario')).toBe('player-event');
    expect(trackingKind('vidqueen')).toBe('player-event');
    expect(trackingKind('vidrift')).toBe('vidrift');
  });
});

describe('parseTrackingMessage', () => {
  it('parses player-event timeupdate, seeked, pause, and ended samples', () => {
    expect(parseTrackingMessage('vidgold', {
      type: 'PLAYER_EVENT',
      data: { event: 'timeupdate', currentTime: 42, duration: 300 },
    })).toEqual({ positionSecs: 42, durationSecs: 300 });

    expect(parseTrackingMessage('vidgold', {
      type: 'PLAYER_EVENT',
      data: { event: 'seeked', currentTime: 90, duration: 300 },
    })).toEqual({ positionSecs: 90, durationSecs: 300, immediate: true, seeked: true });

    expect(parseTrackingMessage('vidgold', {
      type: 'PLAYER_EVENT',
      data: { event: 'pause', currentTime: 123, duration: 360 },
    })).toEqual({ positionSecs: 123, durationSecs: 360, immediate: true });

    expect(parseTrackingMessage('vidgold', {
      type: 'PLAYER_EVENT',
      data: { event: 'ended', currentTime: 300, duration: 300 },
    })).toEqual({ positionSecs: 300, durationSecs: 300, ended: true, immediate: true });
  });

  it('parses VidRift progress, pause, resume, state, and ended samples', () => {
    expect(parseTrackingMessage('vidrift', {
      type: 'vidrift:progress', currentTime: 42, duration: 300,
    })).toEqual({ positionSecs: 42, durationSecs: 300 });

    expect(parseTrackingMessage('vidrift', {
      type: 'vidrift:paused', currentTime: 123, duration: 360,
    })).toEqual({ positionSecs: 123, durationSecs: 360, immediate: true });

    expect(parseTrackingMessage('vidrift', {
      type: 'vidrift:unpaused', currentTime: 124, duration: 360,
    })).toEqual({ positionSecs: 124, durationSecs: 360, immediate: true });

    expect(parseTrackingMessage('vidrift', {
      type: 'vidrift:state', currentTime: 90, duration: 300,
    })).toEqual({ positionSecs: 90, durationSecs: 300, immediate: true });

    expect(parseTrackingMessage('vidrift', {
      type: 'vidrift:ended', currentTime: 300, duration: 300,
    })).toEqual({ positionSecs: 300, durationSecs: 300, ended: true, immediate: true });
  });

  it('parses VidBolt ready, timeupdate, and durationchange samples', () => {
    expect(parseTrackingMessage('vidbolt', { type: 'ready' })).toEqual({ ready: true });
    expect(parseTrackingMessage('vidbolt', { type: 'timeupdate', time: 42 }))
      .toEqual({ positionSecs: 42 });
    expect(parseTrackingMessage('vidbolt', { type: 'durationchange', duration: 300 }))
      .toEqual({ durationSecs: 300, immediate: true });
  });

  it('returns null for malformed, unknown, or invalid payloads', () => {
    expect(parseTrackingMessage('vidgold', null)).toBeNull();
    expect(parseTrackingMessage('vidgold', 'PLAYER_EVENT')).toBeNull();
    expect(parseTrackingMessage('vidgold', 42)).toBeNull();
    expect(parseTrackingMessage('vidgold', { type: 'PLAYER_EVENT' })).toBeNull();
    expect(parseTrackingMessage('vidgold', {
      type: 'PLAYER_EVENT',
      data: { event: 'unknown', currentTime: 42, duration: 300 },
    })).toBeNull();
    expect(parseTrackingMessage('vidgold', {
      type: 'PLAYER_EVENT',
      data: { event: 'timeupdate', currentTime: Number.NaN, duration: 300 },
    })).toBeNull();
    expect(parseTrackingMessage('vidgold', {
      type: 'PLAYER_EVENT',
      data: { event: 'timeupdate', currentTime: -1, duration: 300 },
    })).toBeNull();
    expect(parseTrackingMessage('vidgold', {
      type: 'PLAYER_EVENT',
      data: { event: 'timeupdate', currentTime: '42', duration: 300 },
    })).toBeNull();
    expect(parseTrackingMessage('vidrift', { type: 'vidrift:unknown', currentTime: 42 })).toBeNull();
    expect(parseTrackingMessage('vidrift', { type: 'vidrift:progress', currentTime: -2 })).toBeNull();
    expect(parseTrackingMessage('vidbolt', { type: 'unknown' })).toBeNull();
    expect(parseTrackingMessage('vidbolt', { type: 'timeupdate', time: -1 })).toBeNull();
    expect(parseTrackingMessage('nxsha', { type: 'ready' })).toBeNull();
  });
});

describe('resume and state commands', () => {
  it('builds the provider-specific resume messages', () => {
    expect(buildResumeMessages('vidgold', 90)).toEqual([{ type: 'SET_TIME', time: 90 }]);
    expect(buildResumeMessages('vidmario', 90)).toEqual([{ type: 'SET_TIME', time: 90 }]);
    expect(buildResumeMessages('vidqueen', 90)).toEqual([{ type: 'SET_TIME', time: 90 }]);
    expect(buildResumeMessages('vidrift', 90)).toEqual([{ type: 'vidrift:resume', currentTime: 90 }]);
    expect(buildResumeMessages('vidbolt', 90)).toEqual([
      { type: 'seek', time: 90 }, { type: 'play' },
    ]);
    expect(buildResumeMessages('nxsha', 90)).toEqual([]);
  });

  it('requests an initial VidRift state only', () => {
    expect(buildStateRequest('vidrift')).toEqual([{ type: 'vidrift:get-state' }]);
    expect(buildStateRequest('vidgold')).toEqual([]);
    expect(buildStateRequest('vidbolt')).toEqual([]);
  });
});
