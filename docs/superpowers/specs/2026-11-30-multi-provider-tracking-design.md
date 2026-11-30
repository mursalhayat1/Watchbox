# VidGold, VidRift, VidMario, VidQueen — design (2026-11-30)

## Intent & why

Add four embed players to the Watchbox media player's Source switcher, themed to the site, with real playback tracking and resume. User request:

> Add all these players to the watchbox if customized is available for any player. Customize it in my website theme: https://vidgold.net/#embed , https://vidrift.net/, https://vidmario.net/, https://vidqueen.st/ , https://vidbolt.pro/

VidBolt is already present. Asked whether to add theme only or also real tracking, the user chose **"Go with B; it's tracking all things."** So each new provider gets its documented postMessage progress/resume integration, not the session-length estimate. The estimate never learns duration, which is why resume and TV auto-watch barely work for untracked providers.

## Goals

- **VidGold, VidRift, VidMario, VidQueen** appear in the Source switcher after VidBolt; the choice persists in `watchbox_embed_provider`; default stays VidBolt.
- Correct URL shapes:
  - VidGold: `https://player.vidgold.net/embed/movie/{tmdb}` / `.../embed/tv/{tmdb}/{s}/{e}`
  - VidRift: `https://embed.vidrift.net/embed/movie/{tmdb}` / `.../embed/tv/{tmdb}/{s}/{e}`
  - VidMario: `https://player.vidmario.net/embed/movie/{tmdb}` / `.../embed/tv/{tmdb}/{s}/{e}`
  - VidQueen: `https://vidqueen.st/embed/movie/{tmdb}` / `.../embed/tv/{tmdb}/{s}/{e}`
- **Theme params** (site cinema cyan `#0e7490`, dark teal-black base `#081418`, white icons, Inter):
  - VidGold / VidMario / VidQueen: `primarycolor=0e7490&secondarycolor=081418&iconcolor=ffffff`. `secondarycolor` is the player's full background, not an accent — a bright value would turn the whole player cyan.
  - VidRift: `brandColor=0e7490&font=Inter&caps=0&autonext=0`.
  - VidBolt: `?theme=0e7490`.
  - NxSha keeps `?color=%230e7490`; ScreenScape and Cinextream unchanged.
- **The modal stays the only episode navigator.** On TV URLs, hide the providers' own next/episode controls so a viewer cannot make the iframe play a different S/E while the modal attributes progress to the old one:
  - VidGold / VidMario / VidQueen: `showNextEpisode=false&hideepisodelist=true`. Their bootstrap script otherwise forces `showNextEpisode=true`.
  - VidRift: `hide=next,episodes` (also covers the Up Next card), alongside `autonext=0`.
  - VidBolt: `nextEpisodeButton=false&episodesButton=false`.
  - Movie URLs carry theme params only.
- **Real tracking + resume**:
  - VidGold / VidMario / VidQueen: origin-scoped `PLAYER_EVENT` messages; absolute `currentTime`/`duration`; resume via `{ type: 'SET_TIME', time }`, which their shared player code queues until the video is ready.
  - VidRift: origin-scoped `vidrift:progress` / `vidrift:paused` / `vidrift:unpaused` / `vidrift:state`; resume via `{ type: 'vidrift:resume', currentTime }`, documented safe before ready; `vidrift:get-state` requested after load for an initial snapshot.
  - VidBolt: existing `ready` / `timeupdate` / `durationchange` + `seek`/`play` flow unchanged.
  - Existing `saveMovieProgress` / `saveTVProgress` gets absolute values, so TV duration-based auto-watch and resume start working for these providers.
  - On TV `ended`, save position = duration and fire `onEpisodeLeft` once for that episode, so the server watch row and DetailPage grid refresh happen, not just the local ≥90% mark.
- **Security parity**: add all four origins to `PROVIDER_ORIGINS`, both CSP copies (`server/security-headers.ts` and `vercel.json`, byte-identical), and the existing tests. Keep no `sandbox` attribute — VidRift's docs explicitly say sandbox breaks playback, and the other providers share the current unrestricted-iframe posture.
- **Referrer**: VidRift gets `referrerPolicy="strict-origin-when-cross-origin"` as its docs require; ScreenScape keeps `origin`; everything else keeps `no-referrer`.
- Update saved-provider validation to derive from the provider list instead of a hardcoded union, so future providers cannot be silently rejected.

## Non-goals / anti-goals

- No play/pause/volume/seek-bar UI in the modal. Only the resume/start-over commands.
- No autoplay changes and no parent-side auto-advance. Hiding provider episode controls is about keeping progress attribution correct, not adding navigation.
- No `brandLogo` / logo upload. The existing Manus CDN asset is not confirmed to be a Watchbox logo.
- No changes to NxSha, ScreenScape, or Cinextream URLs, tracking, or referrer behavior.
- No switching VidBolt from `.pro` to `.xyz`; the user linked `.pro` and it is live.
- No server-side progress storage; localStorage remains the source of truth.
- No reaction to `vidrift:episode` / `nextup` / provider-internal episode changes. The controls are hidden instead, and the modal owns episode state.

## Constraints

- Vite + React + TypeScript, pnpm, vitest. Modal: `src/components/movie/MediaPlayerModal.tsx`; progress: `src/hooks/usePlaybackProgress.ts`; URL building: `src/lib/embed-providers.ts`.
- CSP is duplicated in `server/security-headers.ts` and `vercel.json`; `tests/navigation-security.test.ts` asserts byte equality.
- Incoming messages must be checked against both the exact provider origin and `event.source === iframe.contentWindow`.
- Resume must not be overwritten by startup frames. When a saved resume exists and the overlay is open, tracking saves are suppressed. After Resume/Start-over, the guard stays until the provider confirms the seek (`PLAYER_EVENT` `seeked`, a VidRift progress/state near the target, or a short timeout).
- A bridged provider that never emits a valid sample must not wipe saved progress with `0/0` on close. `flushProgress` falls back to the additive estimate until the first sample arrives.
- The overlay-undecided skip applies only to bridged providers. NxSha, ScreenScape, and Cinextream keep their existing estimate-on-close behavior.
- VidRift docs: no sandbox; referrer default or `strict-origin-when-cross-origin`.

## Approaches considered

1. **Theme-only add (A)** — lowest risk, but leaves duration unknown; resume and auto-watch stay broken. Rejected by the user in favor of B.
2. **Add + theme + per-provider tracking (B, chosen)** — each provider's documented protocol is small; a pure parser module keeps the modal from growing another tangle of provider branches. This is the selected approach.
3. **Generic remote-control layer** — expose play/pause/volume/quality through one bridge. Overkill; not requested, and the providers expose different capabilities.

## How it's built (decided)

### Provider config and URLs

- Extend `EmbedProvider` with `'vidgold' | 'vidrift' | 'vidmario' | 'vidqueen'`.
- Extend `PROVIDERS` with `{ id, label, origin, bridge }`, where `bridge` is `'vidbolt' | 'player-event' | 'vidrift'` (absent for NxSha, ScreenScape, Cinextream). Keep the existing order, append the new four.
- `buildEmbedUrl` appends provider-specific params with `URLSearchParams` (stable order, encoded exactly as tests expect).
- Export `isEmbedProvider(value): value is EmbedProvider` from the same module; `getSavedProvider()` uses it.

### Tracking module

New pure `src/lib/player-tracking.ts`:

- `trackingKind(provider)` → `'vidbolt' | 'player-event' | 'vidrift' | null`.
- `parseTrackingMessage(provider, data)` → `{ positionSecs?: number; durationSecs?: number; ended?: boolean } | null`:
  - `player-event`: require `{ type: 'PLAYER_EVENT', data: { event, currentTime, duration } }`; accept `timeupdate`, `pause`, `seeked`, `ended`; finite numbers only.
  - `vidrift`: flatten `{ type: 'vidrift:progress' | 'vidrift:paused' | 'vidrift:unpaused' | 'vidrift:state', currentTime, duration }`; finite numbers only.
  - `vidbolt`: existing `timeupdate` / `durationchange` handling can stay in the modal or move here; moving it keeps one listener.
- `buildResumeMessages(provider, positionSecs)` → ordered messages:
  - `vidgold` / `vidmario` / `vidqueen`: `[{ type: 'SET_TIME', time }]`
  - `vidrift`: `[{ type: 'vidrift:resume', currentTime }]`
  - `vidbolt`: `[{ type: 'seek', time }, { type: 'play' }]`
  - others: `[]`
- `buildStateRequest(provider)` → `[{ type: 'vidrift:get-state' }]` for VidRift, otherwise `[]`.

### Modal

- One tracking effect for all eight providers, active while `open`:
  - validate `event.origin === provider.origin` and `event.source === iframeRef.current?.contentWindow`;
  - parse with `parseTrackingMessage`;
  - update `playerPositionRef` / `playerDurationRef` and set `bridgeSampledRef`;
  - save through the existing helpers unless the overlay is undecided (`resumePendingRef`);
  - on TV `ended`, save position = duration and call `onEpisodeLeft` once for that episode; for movies just save.
- Throttle routine saves (constant, e.g. 5s) but always save on `pause`, `seeked`, `ended`, provider switch, episode change, and close.
- Resume / Start over:
  - set refs and hide overlay as today;
  - send the provider's messages via `postMessage(msg, provider.origin)`;
  - keep a seek target guard until the provider confirms (`seeked` / a sample near the target / timeout), so startup frames at 0 cannot overwrite the saved position.
- `flushProgress`:
  - bridged provider with at least one real sample → save the last absolute refs;
  - bridged provider with no sample yet → fall back to the existing additive estimate;
  - untracked provider → existing additive estimate;
  - while the resume overlay is undecided, skip only for bridged providers; untracked providers keep today's behavior.
- Provider switch:
  - flush the old provider, then capture the resulting saved position;
  - if the resume overlay is still open, keep it and let Resume/Start over drive the new provider;
  - otherwise set a pending switch-resume position, reset loaded/ready state, and send the new provider's resume command from `handleIframeLoad` (VidBolt still waits for `ready`). This prevents the first `timeupdate` at 0 from wiping the position that was just flushed.
  - Add a test for switching mid-playback and for switching while the overlay is open.
- `handleIframeLoad`: set loaded, request VidRift state, and consume any pending switch-resume position.
- `referrerPolicy`: `screenscape` → `origin`, `vidrift` → `strict-origin-when-cross-origin`, all others → `no-referrer`.

### Security and tests

- Add `https://player.vidgold.net`, `https://embed.vidrift.net`, `https://player.vidmario.net`, `https://vidqueen.st` to `PROVIDER_ORIGINS`, `server/security-headers.ts` `frame-src`, and the identical `vercel.json` CSP string.
- Update:
  - `tests/embed-providers.test.ts`: exact movie/TV URLs and params for all new providers; VidBolt now includes `?theme=0e7490`; existing NxSha/ScreenScape/Cinextream assertions unchanged; origin acceptance/rejection for all eight.
  - `tests/media-player-modal.test.tsx`: default VidBolt URL with theme; no-sandbox/allow loop over all eight; switch behavior including mid-playback resume and switch-while-overlay; VidBolt ready/seek/progress; new VidGold resume + progress + untrusted-origin test; VidRift resume + progress test; TV `ended` fires `onEpisodeLeft`; bridged no-sample fallback preserves progress; saved-provider validation.
  - `tests/navigation-security.test.ts`: CSP origin loop includes the four new origins; byte-equality still asserted.
  - New `tests/player-tracking.test.ts`: parser and command unit tests for `player-event`, `vidrift`, `vidbolt`, and unknown/malformed payloads.
- `tests/server-security-headers.test.ts` needs no change unless the CSP assertion is exact.

## Left to the builder

- Throttle interval, resume-guard timeout, and exact parser return shape; keep them small and testable.
- Ref names and effect dependency wiring inside the modal.
- Exact test phrasing; behavior above is the contract.
