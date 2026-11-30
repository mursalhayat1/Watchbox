import { getProviderConfig, type EmbedProvider } from './embed-providers';

export type TrackingKind = 'vidbolt' | 'player-event' | 'vidrift';

export interface TrackingSample {
  positionSecs?: number;
  durationSecs?: number;
  ended?: boolean;
  ready?: boolean;
  immediate?: boolean;
  seeked?: boolean;
}

export interface PlayerCommand {
  type: string;
  [key: string]: unknown;
}

const PLAYER_EVENTS = new Set(['timeupdate', 'pause', 'seeked', 'ended']);
const VIDRIFT_EVENTS = new Set([
  'vidrift:progress',
  'vidrift:paused',
  'vidrift:unpaused',
  'vidrift:state',
  'vidrift:ended',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finiteNonNegative(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : undefined;
}

function readNumber(record: Record<string, unknown>, key: string): number | undefined | null {
  if (!Object.prototype.hasOwnProperty.call(record, key)) return undefined;
  return finiteNonNegative(record[key]) ?? null;
}

function readTimes(record: Record<string, unknown>): Pick<TrackingSample, 'positionSecs' | 'durationSecs'> | null {
  const positionSecs = readNumber(record, 'currentTime');
  const durationSecs = readNumber(record, 'duration');
  if (positionSecs === null || durationSecs === null) return null;
  return {
    ...(positionSecs !== undefined ? { positionSecs } : {}),
    ...(durationSecs !== undefined ? { durationSecs } : {}),
  };
}

function parsePlayerEvent(data: Record<string, unknown>): TrackingSample | null {
  if (data.type !== 'PLAYER_EVENT' || !isRecord(data.data)) return null;
  const event = data.data.event;
  if (typeof event !== 'string' || !PLAYER_EVENTS.has(event)) return null;
  const times = readTimes(data.data);
  if (!times) return null;

  return {
    ...times,
    ...(event === 'pause' || event === 'seeked' || event === 'ended'
      ? { immediate: true }
      : {}),
    ...(event === 'seeked' ? { seeked: true } : {}),
    ...(event === 'ended' ? { ended: true } : {}),
  };
}

function parseVidRift(data: Record<string, unknown>): TrackingSample | null {
  const type = data.type;
  if (typeof type !== 'string' || !VIDRIFT_EVENTS.has(type)) return null;
  const times = readTimes(data);
  if (!times) return null;

  return {
    ...times,
    ...(type !== 'vidrift:progress' ? { immediate: true } : {}),
    ...(type === 'vidrift:ended' ? { ended: true } : {}),
  };
}

function parseVidBolt(data: Record<string, unknown>): TrackingSample | null {
  if (data.type === 'ready') return { ready: true };
  if (data.type === 'timeupdate') {
    const positionSecs = finiteNonNegative(data.time);
    return positionSecs === undefined ? null : { positionSecs };
  }
  if (data.type === 'durationchange') {
    const durationSecs = finiteNonNegative(data.duration);
    return durationSecs === undefined ? null : { durationSecs, immediate: true };
  }
  return null;
}

export function trackingKind(provider: EmbedProvider): TrackingKind | null {
  return getProviderConfig(provider).bridge ?? null;
}

export function parseTrackingMessage(
  provider: EmbedProvider,
  data: unknown,
): TrackingSample | null {
  if (!isRecord(data)) return null;
  const kind = trackingKind(provider);
  if (kind === 'player-event') return parsePlayerEvent(data);
  if (kind === 'vidrift') return parseVidRift(data);
  if (kind === 'vidbolt') return parseVidBolt(data);
  return null;
}

export function buildResumeMessages(
  provider: EmbedProvider,
  positionSecs: number,
): PlayerCommand[] {
  const kind = trackingKind(provider);
  if (kind === 'player-event') return [{ type: 'SET_TIME', time: positionSecs }];
  if (kind === 'vidrift') return [{ type: 'vidrift:resume', currentTime: positionSecs }];
  if (kind === 'vidbolt') {
    return [
      { type: 'seek', time: positionSecs },
      { type: 'play' },
    ];
  }
  return [];
}

export function buildStateRequest(provider: EmbedProvider): PlayerCommand[] {
  return trackingKind(provider) === 'vidrift'
    ? [{ type: 'vidrift:get-state' }]
    : [];
}
