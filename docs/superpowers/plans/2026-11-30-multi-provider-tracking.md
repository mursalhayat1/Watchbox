# Multi-Provider Tracking Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add VidGold, VidRift, VidMario, and VidQueen to the Watchbox Source switcher, theme every player to the site, and give each new player real playback tracking and resume.

**Architecture:** Extend the existing dependency-free `src/lib/embed-providers.ts` into the single provider catalog (id, label, origin, bridge kind) and themed URL builder. Add a pure `src/lib/player-tracking.ts` for message parsing and resume commands. `MediaPlayerModal` gets one origin/source-checked message listener for every tracked provider, with a seek-target guard, throttled absolute saves, and the existing additive estimate only as a no-sample fallback. Security origins are added to both CSP copies and the provider allowlist.

**Tech Stack:** Vite + React 18 + TypeScript, pnpm, vitest (jsdom), localStorage progress in `src/hooks/usePlaybackProgress.ts`.

**Spec:** `docs/superpowers/specs/2026-11-30-multi-provider-tracking-design.md`

## Global Constraints

- Package manager is pnpm. There is no root `test` script: run tests with `npx vitest run <file>`. Typecheck with `npx tsc -b`.
- Root tests import source with relative paths, matching the existing tests.
- `src/lib/embed-providers.ts` and `src/lib/player-tracking.ts` stay dependency-free (no React, framer-motion, or TMDB imports).
- Do not add a `sandbox` attribute to the iframe. VidRift's docs explicitly say sandbox breaks playback.
- Exact theme values: accent `0e7490`, dark player base `081418`, icons `ffffff`, font `Inter`. `secondarycolor` is the player's full background, not a second accent.
- Exact provider origins: `https://player.vidgold.net`, `https://embed.vidrift.net`, `https://player.vidmario.net`, `https://vidqueen.st`.
- Keep `watchbox_embed_provider` and the default provider `vidbolt`.
- Keep NxSha, ScreenScape, and Cinextream URLs/tracking/referrer behavior unchanged.
- CSP exists twice: `server/security-headers.ts` and `vercel.json`. They must stay byte-identical.
- No server-side progress storage and no new dependencies.
- Referrer policy: `screenscape` → `origin`, `vidrift` → `strict-origin-when-cross-origin`, all others → `no-referrer`.
- The modal remains the only episode navigator. TV URLs hide provider-owned next/episode controls.

## Review Focus

These are the failure modes most likely to bite a viewer; each is pinned to a task test.

1. **Message noise from another origin or another window** must not move progress. Pinned: Task 4 VidGold test rejects wrong origin and wrong `event.source`.
2. **A startup `0` frame after Resume** must not overwrite the saved position before the seek lands. Pinned: Task 4 VidGold test sends `timeupdate 0` after Resume and asserts the saved position is still 90 until `seeked 90`.
3. **A bridged provider that never emits a sample** must not wipe progress with `0/0` on close. Pinned: Task 4 no-sample fallback test.
4. **Switching Source mid-playback or while the Resume overlay is open** must carry the position, not start at 0 or auto-play behind the overlay. Pinned: Task 5 switch tests.
5. **TV `ended` followed by Next** must not mark the same episode twice. Pinned: Task 5 TV ended + Next test.

---

### Task 1: Provider catalog, themed URLs, allowed origins, saved-provider validation

**Files:**
- Modify: `src/lib/embed-providers.ts` (whole file)
- Modify: `src/lib/navigation-security.ts:1-6`
- Modify: `src/components/movie/MediaPlayerModal.tsx:13-24`
- Modify: `tests/embed-providers.test.ts` (whole file)
- Modify: `tests/media-player-modal.test.tsx:26-62`

**Interfaces:**
- Consumes: `validateProviderUrl` from `./navigation-security`.
- Produces:
  - `export type EmbedProvider = 'nxsha' | 'screenscape' | 'cinextream' | 'vidbolt' | 'vidgold' | 'vidrift' | 'vidmario' | 'vidqueen'`
  - `export type ProviderBridge = 'vidbolt' | 'player-event' | 'vidrift'`
  - `export interface ProviderConfig { id: EmbedProvider; label: string; origin: string; bridge?: ProviderBridge }`
  - `export const PROVIDERS: ProviderConfig[]` in the order NxSha, ScreenScape, Cinextream, VidBolt, VidGold, VidRift, VidMario, VidQueen.
  - `export function getProviderConfig(provider: EmbedProvider): ProviderConfig`
  - `export function isEmbedProvider(value: unknown): value is EmbedProvider`
  - `buildEmbedUrl(provider, mediaType, tmdbId, season = 1, episode = 1): string` with the same signature.
- The modal's `getSavedProvider()` keeps reading `watchbox_embed_provider`, but validates with `isEmbedProvider` instead of a hardcoded union.

- [ ] **Step 1: Write the failing provider and URL tests**

Replace `tests/embed-providers.test.ts` with tests covering the catalog, saved-provider validation, every exact URL, and exact-origin validation. Use this URL table:

```ts
const URL_CASES: Array<[
  EmbedProvider, 'movie' | 'tv', number, number, number, string,
]> = [
  ['nxsha', 'movie', 550, 1, 1, 'https://nxsha.space/embed/movie/550?color=%230e7490'],
  ['nxsha', 'tv', 1399, 2, 5, 'https://nxsha.space/embed/tv/1399/2/5?color=%230e7490'],
  ['screenscape', 'movie', 550, 1, 1, 'https://screenscape.me/embed?tmdb=550&type=movie'],
  ['screenscape', 'tv', 1399, 2, 5, 'https://screenscape.me/embed?tmdb=1399&type=tv&s=2&e=5'],
  ['cinextream', 'movie', 550, 1, 1, 'https://cinextream.cc/api/embed/movie/550'],
  ['cinextream', 'tv', 1399, 2, 5, 'https://cinextream.cc/api/embed/tv/1399/2/5'],
  ['vidbolt', 'movie', 550, 1, 1, 'https://vidbolt.pro/movie/550?theme=0e7490'],
  ['vidbolt', 'tv', 1399, 2, 5, 'https://vidbolt.pro/tv/1399/2/5?theme=0e7490&nextEpisodeButton=false&episodesButton=false'],
  ['vidgold', 'movie', 550, 1, 1, 'https://player.vidgold.net/embed/movie/550?primarycolor=0e7490&secondarycolor=081418&iconcolor=ffffff'],
  ['vidgold', 'tv', 1399, 2, 5, 'https://player.vidgold.net/embed/tv/1399/2/5?primarycolor=0e7490&secondarycolor=081418&iconcolor=ffffff&showNextEpisode=false&hideepisodelist=true'],
  ['vidrift', 'movie', 550, 1, 1, 'https://embed.vidrift.net/embed/movie/550?brandColor=0e7490&font=Inter&caps=0'],
  ['vidrift', 'tv', 1399, 2, 5, 'https://embed.vidrift.net/embed/tv/1399/2/5?brandColor=0e7490&font=Inter&caps=0&autonext=0&hide=next%2Cepisodes'],
  ['vidmario', 'movie', 550, 1, 1, 'https://player.vidmario.net/embed/movie/550?primarycolor=0e7490&secondarycolor=081418&iconcolor=ffffff'],
  ['vidmario', 'tv', 1399, 2, 5, 'https://player.vidmario.net/embed/tv/1399/2/5?primarycolor=0e7490&secondarycolor=081418&iconcolor=ffffff&showNextEpisode=false&hideepisodelist=true'],
  ['vidqueen', 'movie', 550, 1, 1, 'https://vidqueen.st/embed/movie/550?primarycolor=0e7490&secondarycolor=081418&iconcolor=ffffff'],
  ['vidqueen', 'tv', 1399, 2, 5, 'https://vidqueen.st/embed/tv/1399/2/5?primarycolor=0e7490&secondarycolor=081418&iconcolor=ffffff&showNextEpisode=false&hideepisodelist=true'],
];

it.each(URL_CASES)('builds the %s %s URL', (provider, mediaType, tmdbId, season, episode, expected) => {
  expect(buildEmbedUrl(provider, mediaType, tmdbId, season, episode)).toBe(expected);
});
```

Also assert:
- `PROVIDERS.map(p => p.id)` equals the eight ids in order; labels are `NxSha`, `ScreenScape`, `Cinextream`, `VidBolt`, `VidGold`, `VidRift`, `VidMario`, `VidQueen`.
- `getProviderConfig('vidgold')` has origin `https://player.vidgold.net` and `bridge: 'player-event'`; `vidrift` has `bridge: 'vidrift'`; `vidbolt` has `bridge: 'vidbolt'`; `nxsha` has no bridge.
- `isEmbedProvider` accepts each of the eight and rejects `'unknown'`, `null`, `42`.
- `validateProviderUrl` accepts a movie URL for each of the four new origins and rejects `https://player.vidgold.net.attacker.example/embed/movie/550` and `http://vidqueen.st/embed/movie/550`.

In `tests/media-player-modal.test.tsx`:
- Change the default provider expectation to `https://vidbolt.pro/movie/550?theme=0e7490`.
- Expand the no-sandbox `it.each` list to all eight ids.
- Add: saving `vidgold` in `watchbox_embed_provider` renders the VidGold URL; saving `bogus` falls back to VidBolt.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run tests/embed-providers.test.ts tests/media-player-modal.test.tsx`

Expected: FAIL — new provider ids/types and URLs do not exist, and the default VidBolt URL lacks `theme=0e7490`.

- [ ] **Step 3: Implement the catalog and URL builder**

In `src/lib/embed-providers.ts`:

```ts
export type EmbedProvider = 'nxsha' | 'screenscape' | 'cinextream' | 'vidbolt'
  | 'vidgold' | 'vidrift' | 'vidmario' | 'vidqueen';
export type ProviderBridge = 'vidbolt' | 'player-event' | 'vidrift';

export interface ProviderConfig {
  id: EmbedProvider;
  label: string;
  origin: string;
  bridge?: ProviderBridge;
}
```

Build `PROVIDERS` with these exact entries:

```ts
{ id: 'nxsha', label: 'NxSha', origin: 'https://nxsha.space' },
{ id: 'screenscape', label: 'ScreenScape', origin: 'https://screenscape.me' },
{ id: 'cinextream', label: 'Cinextream', origin: 'https://cinextream.cc' },
{ id: 'vidbolt', label: 'VidBolt', origin: 'https://vidbolt.pro', bridge: 'vidbolt' },
{ id: 'vidgold', label: 'VidGold', origin: 'https://player.vidgold.net', bridge: 'player-event' },
{ id: 'vidrift', label: 'VidRift', origin: 'https://embed.vidrift.net', bridge: 'vidrift' },
{ id: 'vidmario', label: 'VidMario', origin: 'https://player.vidmario.net', bridge: 'player-event' },
{ id: 'vidqueen', label: 'VidQueen', origin: 'https://vidqueen.st', bridge: 'player-event' },
```

Add `isEmbedProvider` using `PROVIDERS.some(...)`. Add `getProviderConfig` that finds the entry and throws on an unknown id.

In `buildEmbedUrl`, keep the existing ScreenScape, Cinextream, and NxSha branches exactly as they are. Add:

- VidBolt: movie `/movie/{id}`, TV `/tv/{id}/{s}/{e}`; params `theme=0e7490`; TV also `nextEpisodeButton=false&episodesButton=false`.
- VidGold / VidMario / VidQueen: `getProviderConfig(provider).origin` + `/embed/movie/{id}` or `/embed/tv/{id}/{s}/{e}`; params `primarycolor=0e7490&secondarycolor=081418&iconcolor=ffffff`; TV also `showNextEpisode=false&hideepisodelist=true`.
- VidRift: `https://embed.vidrift.net/embed/movie/{id}` or `/embed/tv/{id}/{s}/{e}`; params `brandColor=0e7490&font=Inter&caps=0`; TV also `autonext=0&hide=next,episodes`. Use `URLSearchParams` so the comma encodes as `%2C`.
- Pass every final URL through `approvedEmbedUrl`.

In `src/lib/navigation-security.ts`, add the four new origins to `PROVIDER_ORIGINS` after `https://vidbolt.pro`.

In `MediaPlayerModal.tsx`, import `isEmbedProvider`; replace the hardcoded `if (v === ...)` with `if (isEmbedProvider(v)) return v;`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run tests/embed-providers.test.ts tests/media-player-modal.test.tsx`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/embed-providers.ts src/lib/navigation-security.ts src/components/movie/MediaPlayerModal.tsx tests/embed-providers.test.ts tests/media-player-modal.test.tsx
git commit -m "feat: add themed VidGold VidRift VidMario and VidQueen providers"
```

---

### Task 2: Allow the four player frames in both CSP copies

**Files:**
- Modify: `server/security-headers.ts:13`
- Modify: `vercel.json:13`
- Modify: `tests/navigation-security.test.ts:105-111`

**Interfaces:**
- Consumes: the exact origins from Task 1.
- Produces: no new exports; the served CSP and the Vercel CSP both permit the new iframes.

- [ ] **Step 1: Extend the CSP test first**

Add these entries to the origin loop in `tests/navigation-security.test.ts`:

```ts
'https://player.vidgold.net',
'https://embed.vidrift.net',
'https://player.vidmario.net',
'https://vidqueen.st',
```

Run: `npx vitest run tests/navigation-security.test.ts`

Expected: FAIL — `CONTENT_SECURITY_POLICY` does not contain the new origins.

- [ ] **Step 2: Update both CSP copies**

In both `server/security-headers.ts` and the `Content-Security-Policy` value in `vercel.json`, change the `frame-src` token list to:

```text
frame-src 'self' https://nxsha.space https://screenscape.me https://cinextream.cc https://vidbolt.pro https://player.vidgold.net https://embed.vidrift.net https://player.vidmario.net https://vidqueen.st https://www.youtube-nocookie.com
```

Keep the string byte-identical between the two files. Do not reorder any other directive.

- [ ] **Step 3: Run the test to verify it passes**

Run: `npx vitest run tests/navigation-security.test.ts`

Expected: PASS, including the byte-equality assertion.

- [ ] **Step 4: Commit**

```bash
git add server/security-headers.ts vercel.json tests/navigation-security.test.ts
git commit -m "security: allow the new player frames in CSP"
```

---

### Task 3: Pure tracking protocol module

**Files:**
- Create: `src/lib/player-tracking.ts`
- Create: `tests/player-tracking.test.ts`

**Interfaces:**
- Consumes: `getProviderConfig`, `type EmbedProvider` from `./embed-providers`.
- Produces:
  - `export type TrackingKind = 'vidbolt' | 'player-event' | 'vidrift'`
  - `export interface TrackingSample { positionSecs?: number; durationSecs?: number; ended?: boolean; ready?: boolean; immediate?: boolean; seeked?: boolean }`
  - `export interface PlayerCommand { type: string; [key: string]: unknown }`
  - `trackingKind(provider: EmbedProvider): TrackingKind | null`
  - `parseTrackingMessage(provider: EmbedProvider, data: unknown): TrackingSample | null`
  - `buildResumeMessages(provider: EmbedProvider, positionSecs: number): PlayerCommand[]`
  - `buildStateRequest(provider: EmbedProvider): PlayerCommand[]`

- [ ] **Step 1: Write the failing parser and command tests**

Use these exact expectations:

```ts
expect(trackingKind('nxsha')).toBeNull();
expect(trackingKind('vidbolt')).toBe('vidbolt');
expect(trackingKind('vidgold')).toBe('player-event');
expect(trackingKind('vidmario')).toBe('player-event');
expect(trackingKind('vidqueen')).toBe('player-event');
expect(trackingKind('vidrift')).toBe('vidrift');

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

expect(parseTrackingMessage('vidbolt', { type: 'ready' })).toEqual({ ready: true });
expect(parseTrackingMessage('vidbolt', { type: 'timeupdate', time: 42 }))
  .toEqual({ positionSecs: 42 });
expect(parseTrackingMessage('vidbolt', { type: 'durationchange', duration: 300 }))
  .toEqual({ durationSecs: 300, immediate: true });

expect(buildResumeMessages('vidgold', 90)).toEqual([{ type: 'SET_TIME', time: 90 }]);
expect(buildResumeMessages('vidmario', 90)).toEqual([{ type: 'SET_TIME', time: 90 }]);
expect(buildResumeMessages('vidqueen', 90)).toEqual([{ type: 'SET_TIME', time: 90 }]);
expect(buildResumeMessages('vidrift', 90)).toEqual([{ type: 'vidrift:resume', currentTime: 90 }]);
expect(buildResumeMessages('vidbolt', 90)).toEqual([
  { type: 'seek', time: 90 }, { type: 'play' },
]);
expect(buildResumeMessages('nxsha', 90)).toEqual([]);
expect(buildStateRequest('vidrift')).toEqual([{ type: 'vidrift:get-state' }]);
expect(buildStateRequest('vidgold')).toEqual([]);
```

Also assert malformed payloads return `null`: non-objects, `PLAYER_EVENT` without `data`, unknown event names, `NaN`/negative/string times, unknown VidRift message types, and unknown VidBolt message types.

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/player-tracking.test.ts`

Expected: FAIL — module does not exist.

- [ ] **Step 3: Implement `src/lib/player-tracking.ts`**

Implementation rules:

- `trackingKind` reads `getProviderConfig(provider).bridge ?? null`.
- `finiteNonNegative(value)` returns the number only when it is a finite number `>= 0`.
- `player-event` requires `data.type === 'PLAYER_EVENT'` and an object `data.data`; accept only `timeupdate`, `pause`, `seeked`, `ended`; return available `currentTime`/`duration`; set `immediate: true` for `pause`/`seeked`/`ended`; set `seeked: true` for `seeked`; `ended: true` for `ended`.
- `vidrift` accepts only `vidrift:progress`, `vidrift:paused`, `vidrift:unpaused`, `vidrift:state`, `vidrift:ended`; read flat `currentTime`/`duration`; `progress` is not immediate; every other accepted type is immediate; `ended` sets `ended: true`.
- `vidbolt` returns `{ ready: true }` for `ready`, `{ positionSecs }` for `timeupdate`, and `{ durationSecs, immediate: true }` for `durationchange`. The immediate duration save is required because VidBolt sends `timeupdate` before `durationchange`, and the throttle must not drop the duration.
- `buildResumeMessages` and `buildStateRequest` return the exact arrays above; unknown/untracked providers return `[]`.

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run tests/player-tracking.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/player-tracking.ts tests/player-tracking.test.ts
git commit -m "feat: add player tracking protocol module"
```

---

### Task 4: Modal tracking, seek guard, and provider-specific resume

**Files:**
- Modify: `src/components/movie/MediaPlayerModal.tsx`
- Modify: `tests/media-player-modal.test.tsx`

**Interfaces:**
- Consumes: `buildResumeMessages`, `buildStateRequest`, `parseTrackingMessage`, `trackingKind` (Task 3); `getProviderConfig` (Task 1).
- Produces: no new exports; one message listener handles VidBolt, VidGold, VidMario, VidQueen, and VidRift.

- [ ] **Step 1: Update/write the failing modal tests**

At the top of `tests/media-player-modal.test.tsx`, import `afterEach` and `waitFor`, plus `getTVProgress` for Task 5. Add `afterEach(() => vi.restoreAllMocks())`. Update the existing VidBolt test: after `ready`, send a trusted `timeupdate` at the resume target (e.g. `90`) to clear the seek guard before sending `123`/`durationchange 360`.

Add this VidGold test (this is the core contract):

```ts
it('resumes VidGold, ignores startup zero frames, and saves absolute progress', () => {
  storage.set('watchbox_embed_provider', 'vidgold');
  saveMovieProgress(550, 90, 300);
  render(
    <MediaPlayerModal open onClose={vi.fn()} tmdbId={550} mediaType="movie" title="Test movie" />,
  );

  const iframe = screen.getByTitle('Test movie player') as HTMLIFrameElement;
  expect(iframe.getAttribute('src')).toBe(
    'https://player.vidgold.net/embed/movie/550?primarycolor=0e7490&secondarycolor=081418&iconcolor=ffffff',
  );
  const postMessage = vi.spyOn(iframe.contentWindow!, 'postMessage');
  fireEvent.load(iframe);
  fireEvent.click(screen.getByRole('button', { name: /Resume/ }));
  expect(postMessage).toHaveBeenCalledWith(
    { type: 'SET_TIME', time: 90 },
    'https://player.vidgold.net',
  );

  act(() => {
    // Wrong origin: ignored.
    window.dispatchEvent(new MessageEvent('message', {
      origin: 'https://untrusted.example',
      source: iframe.contentWindow,
      data: { type: 'PLAYER_EVENT', data: { event: 'timeupdate', currentTime: 999, duration: 300 } },
    }));
    // Correct origin, wrong source: ignored.
    window.dispatchEvent(new MessageEvent('message', {
      origin: 'https://player.vidgold.net',
      source: window,
      data: { type: 'PLAYER_EVENT', data: { event: 'timeupdate', currentTime: 888, duration: 300 } },
    }));
    // Startup frame before the seek lands: must not overwrite 90.
    window.dispatchEvent(new MessageEvent('message', {
      origin: 'https://player.vidgold.net',
      source: iframe.contentWindow,
      data: { type: 'PLAYER_EVENT', data: { event: 'timeupdate', currentTime: 0, duration: 300 } },
    }));
  });
  expect(getMovieProgress(550)).toMatchObject({ positionSecs: 90, durationSecs: 300 });

  act(() => {
    window.dispatchEvent(new MessageEvent('message', {
      origin: 'https://player.vidgold.net',
      source: iframe.contentWindow,
      data: { type: 'PLAYER_EVENT', data: { event: 'seeked', currentTime: 90, duration: 300 } },
    }));
    window.dispatchEvent(new MessageEvent('message', {
      origin: 'https://player.vidgold.net',
      source: iframe.contentWindow,
      data: { type: 'PLAYER_EVENT', data: { event: 'pause', currentTime: 123, duration: 360 } },
    }));
  });
  expect(getMovieProgress(550)).toMatchObject({ positionSecs: 123, durationSecs: 360 });
});
```

Add a VidRift test:
- Save 90/300, selected provider `vidrift`.
- URL must be `https://embed.vidrift.net/embed/movie/550?brandColor=0e7490&font=Inter&caps=0`.
- `fireEvent.load` posts `{ type: 'vidrift:get-state' }` to `https://embed.vidrift.net`.
- Click Resume posts `{ type: 'vidrift:resume', currentTime: 90 }`.
- Dispatch `vidrift:state` at 90/300, then `vidrift:paused` at 123/360; progress saves 123/360.

Add a no-sample fallback test:
- Mock `Date.now` with a mutable `now`, select `vidgold`, save 10/1000 (1%, so no overlay), render, load, advance `now` by 30s, click the Close button (`getByRole('button', { name: 'Close' })`).
- Expect `getMovieProgress(550)` to be `{ positionSecs: 40, durationSecs: 1000 }` (existing 10 + 30), proving no `0/0` wipe.

Add a referrer test: `vidrift` iframe has `referrerpolicy="strict-origin-when-cross-origin"` and no `sandbox`.

Run: `npx vitest run tests/media-player-modal.test.tsx`

Expected: FAIL — the new providers are selectable but their messages are not tracked, and the old VidBolt effect only listens to `vidbolt`.

- [ ] **Step 2: Add tracking refs and helpers**

Add refs:

```ts
const bridgeSampledRef = useRef(false);
const pendingResumeRef = useRef<number | null>(null);
const seekTargetRef = useRef<number | null>(null);
const seekGuardUntilRef = useRef(0);
const lastSaveAtRef = useRef(0);
```

Add helpers inside the component:

- `postCommands(commands: PlayerCommand[])`: post each command to `getProviderConfig(provider).origin` when `iframeRef.current?.contentWindow` exists.
- `beginSeekGuard(position)`: set `seekTargetRef.current = position` and `seekGuardUntilRef.current = Date.now() + 8000`.
- `sendResume(position)`: if `trackingKind(provider) === null`, clear `pendingResumeRef` and return; otherwise `postCommands(buildResumeMessages(provider, position))`, `beginSeekGuard(position)`, and clear `pendingResumeRef`.

Reset `bridgeSampledRef`, `pendingResumeRef`, `seekTargetRef`, `seekGuardUntilRef`, and `lastSaveAtRef` in the open/media-change effect and the season/episode reset effect. Remove `pendingVidboltResumeRef`; use `pendingResumeRef` for all providers.

- [ ] **Step 3: Replace the VidBolt-only effect with one tracking listener**

The effect runs when `open` and `trackingKind(provider) !== null`. It must:

- Reject `event.origin !== getProviderConfig(provider).origin`.
- Reject `event.source !== iframeRef.current?.contentWindow`.
- Parse with `parseTrackingMessage`.
- On `ready`: set `vidboltReadyRef = true`, `setLoaded(true)`, and if `pendingResumeRef.current !== null`, call `sendResume(pending)`.
- On a sample while `seekTargetRef.current !== null`: clear the guard when `sample.ended`, `sample.seeked`, `abs(sample.positionSecs - target) <= 5`, or `Date.now() >= seekGuardUntilRef.current`. If the guard is still active and the sample has a position, update duration only when positive and return — this is the startup-0 protection.
- Otherwise update `playerPositionRef` / `playerDurationRef` (only assign a positive duration; ignore `0` duration samples so startup `0/0` frames cannot clear a saved duration) and set `bridgeSampledRef = true`.
- Save through a local `saveProgress(position, duration, force)`:
  - skip when `resumePendingRef.current` is true;
  - throttle routine saves to one per 5000ms via `lastSaveAtRef`;
  - force saves for `sample.immediate`.
- `sample.ended` is handled in Task 5.

- [ ] **Step 4: Wire resume, load, flush, and referrer**

`handleIframeLoad`:
- set `loaded`, fire `onPlayStart` once as today;
- if `pendingResumeRef.current !== null` and provider is not `vidbolt`, call `sendResume(pending)` (VidBolt waits for `ready`);
- then `postCommands(buildStateRequest(provider))` (VidRift gets an initial state snapshot).

`flushProgress`:
- if the provider has a tracking kind and `resumePendingRef.current` is true, return;
- if it has a tracking kind and `bridgeSampledRef.current` is true, save the absolute refs and return;
- otherwise keep the existing additive estimate (this is the fallback for bridged providers that never emit and for untracked providers).

Resume overlay:
- Resume: set refs from saved progress, hide overlay, set `resumePendingRef = false`; if provider is VidBolt and not ready, set `pendingResumeRef = position`; otherwise call `sendResume(position)`.
- Start over: hide overlay, set position/duration to 0, save 0/0, `resumePendingRef = false`; use the same VidBolt-ready or `sendResume(0)` branch.
- Untracked providers keep the old behavior (no postMessage).

Referrer policy:
```tsx
referrerPolicy={
  provider === 'screenscape' ? 'origin'
    : provider === 'vidrift' ? 'strict-origin-when-cross-origin'
    : 'no-referrer'
}
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx vitest run tests/media-player-modal.test.tsx tests/player-tracking.test.ts`

Expected: PASS, including the VidBolt, VidGold, VidRift, no-sample, and referrer tests.

- [ ] **Step 6: Commit**

```bash
git add src/components/movie/MediaPlayerModal.tsx tests/media-player-modal.test.tsx
git commit -m "feat: track and resume the new embed providers"
```

---

### Task 5: Provider switching and TV ended handling

**Files:**
- Modify: `src/components/movie/MediaPlayerModal.tsx`
- Modify: `tests/media-player-modal.test.tsx`

**Interfaces:**
- Consumes: Task 4 refs/helpers.
- Produces: no new exports; switching carries position, and TV `ended` marks the episode once.

- [ ] **Step 1: Write the failing switch and ended tests**

Add a TV season mock at the top of the test file so Next is enabled:

```ts
vi.mock('../src/services/tmdb', () => ({
  getTVSeason: vi.fn(async () => ({
    episodes: Array.from({ length: 10 }, (_, i) => ({ episode_number: i + 1 })),
  })),
}));
```

Add a mid-playback switch test:
- Select `vidgold`, render a movie, load, send trusted `PLAYER_EVENT` `timeupdate 120/300`.
- Switch to `VidRift`.
- Spy on the new iframe's `postMessage`, load it, and expect the first two calls to be `{ type: 'vidrift:resume', currentTime: 120 }` then `{ type: 'vidrift:get-state' }`.
- Expect saved progress to remain 120/300.

Add a switch-while-overlay test:
- Select `vidbolt`, save 90/300, render, load so the Resume overlay is visible.
- Switch to `VidGold`; spy on the new iframe; load it.
- Expect no postMessage on load and the Resume overlay still visible.
- Click Resume; expect `{ type: 'SET_TIME', time: 90 }` to `https://player.vidgold.net`.

Add a TV ended + Next test:
- Select `vidgold`, render TV `tmdbId=1399`, `initialSeason=2`, `initialEpisode=5`, `totalSeasons=2`, with `onEpisodeLeft` spy.
- Wait for the Next button to enable (season mock).
- Load the iframe.
- Dispatch `PLAYER_EVENT` `ended` 300/300.
- Expect `onEpisodeLeft(2, 5)` once and `getTVProgress(1399)` position/duration 300 with `watchedEpisodes` containing `2-5`.
- Click Next; expect `onEpisodeLeft` still called once (the ended guard suppresses the duplicate).

Run: `npx vitest run tests/media-player-modal.test.tsx`

Expected: FAIL — switch currently resets to 0, and ended does not call `onEpisodeLeft`.

- [ ] **Step 2: Add ended state and dedupe**

Add `const endedEpisodeRef = useRef<string | null>(null);` and reset it on open, provider switch, and episode change.

In the tracking listener's `sample.ended` branch:
- compute `duration = sample.durationSecs && sample.durationSecs > 0 ? sample.durationSecs : playerDurationRef.current`;
- compute `position = sample.positionSecs ?? duration`;
- update refs and force-save;
- for TV, if `endedEpisodeRef.current !== `${season}-${episode}``, set it and call `onEpisodeLeft?.(season, episode)` once.

In `gotoEpisode`, before firing the existing forward-step `onEpisodeLeft`, skip when `endedEpisodeRef.current === `${season}-${episode}``. Then flush, reset tracking refs, hide resume, reset player refs to 0, and set the new season/episode.

- [ ] **Step 3: Carry position across provider changes**

In `handleProviderChange(next)`:
- if `next === provider`, just close the menu;
- `flushProgress(season, episode)`;
- read the resulting saved progress; compute `carry` only when the saved TV entry matches the current season/episode;
- capture `keepOverlay = showResume`;
- switch/save/close as today;
- reset `loaded`, `started`, `vidboltReadyRef`, `bridgeSampledRef`, `seekTargetRef`, `seekGuardUntilRef`, `endedEpisodeRef`, `openedAtRef`, and `lastSaveAtRef`;
- if `keepOverlay`, keep `resumePendingRef = true` and `pendingResumeRef = null` so the overlay drives the new provider;
- otherwise set `resumePendingRef = false`; if `carry > 0`, set `pendingResumeRef = carry` and the player refs to the saved position/duration, else clear both.

`handleIframeLoad` already consumes `pendingResumeRef` for non-VidBolt; VidBolt waits for `ready`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run tests/media-player-modal.test.tsx`

Expected: PASS, including both switch tests and the TV ended/Next test.

- [ ] **Step 5: Commit**

```bash
git add src/components/movie/MediaPlayerModal.tsx tests/media-player-modal.test.tsx
git commit -m "feat: preserve position across provider switches and mark TV endings"
```

---

### Task 6: Full verification, smoke check, and plan commit

**Files:**
- Verify only; commit: `docs/superpowers/plans/2026-11-30-multi-provider-tracking.md`

- [ ] **Step 1: Run the focused suites**

```bash
npx vitest run tests/embed-providers.test.ts tests/player-tracking.test.ts tests/media-player-modal.test.tsx tests/navigation-security.test.ts tests/server-security-headers.test.ts
```

Expected: all pass.

- [ ] **Step 2: Run the full gate**

```bash
npx vitest run
npx tsc -b
npx biome lint src/lib/embed-providers.ts src/lib/player-tracking.ts src/lib/navigation-security.ts src/components/movie/MediaPlayerModal.tsx tests/embed-providers.test.ts tests/player-tracking.test.ts tests/media-player-modal.test.tsx tests/navigation-security.test.ts
```

Expected: all suites pass, typecheck clean, no new lint errors. If a failure reproduces on the base commit in a file this plan does not touch, note it as pre-existing.

- [ ] **Step 3: Manual smoke check (dev server)**

Run `pnpm dev`, open a movie, and check:
1. Source menu shows all eight providers; VidBolt is still the default.
2. VidGold/VidRift/VidMario/VidQueen load and show the cyan/dark theme.
3. Play a movie, close, reopen: Resume appears; Resume seeks, Start over seeks to 0.
4. TV: finish an episode; the episode ticks; clicking Next does not double-mark.
5. Switch Source mid-playback: the new player resumes at the same position.
6. VidRift loads without a sandbox error; its iframe uses `strict-origin-when-cross-origin`.

- [ ] **Step 4: Commit the plan**

```bash
git add docs/superpowers/plans/2026-11-30-multi-provider-tracking.md
git commit -m "docs: multi-provider tracking implementation plan"
```
