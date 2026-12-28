const MEDIA = Object.freeze({
  heroVideo: encodeURI("./pluuuh.mp4"),
  giftVideo: encodeURI("./эдик.mp4"),
  trackAudio: encodeURI("./новогодний дрипчик.mp3"),
  cover: encodeURI("./cover.jpg"),
});

(function () {
  "use strict";

  const TIMER_DURATION_MS = 15 * 60 * 1000;
  const BEAT = 60 / 84;
  const MOTIF = [293.66, 349.23, 440, 523.25, 440, 349.23, 329.63, 293.66];
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  const ui = {
    siteHeader: $(".site-header"),
    main: $("main"),
    hero: $("#hero"),
    heroVideo: $("#heroVideo"),
    event: $("#event"),
    countdown: $("#countdown"),
    timerMinutes: $("#timerMinutes"),
    timerSeconds: $("#timerSeconds"),
    timerProgress: $("#timerProgress"),
    audioHint: $("#audioHint"),
    giftButton: $("#giftButton"),
    giftModal: $("#giftModal"),
    modalDialog: $(".modal__dialog", $("#giftModal")),
    modalClose: $(".modal__close", $("#giftModal")),
    giftVideo: $("#giftVideo"),
    soundToggle: $("#soundToggle"),
    canvas: $("#confettiCanvas"),
    playerWrap: $("#playerWrap"),
    musicPlayer: $("#musicPlayer"),
    coverShell: $("#coverShell"),
    coverImage: $("#coverImage"),
    playButton: $("#playButton"),
    playStateLabel: $("#playStateLabel"),
    progressBar: $("#progressBar"),
    currentTime: $("#currentTime"),
    durationTime: $("#durationTime"),
    volumeBar: $("#volumeBar"),
    trackAudio: $("#trackAudio"),
  };

  const state = {
    stage: "hero",
    enteredTimer: false,
    timerStatus: "idle",
    timerRemaining: TIMER_DURATION_MS,
    timerDeadline: 0,
    timerTicker: 0,
    soundIntent: true,
    heroMutedByPolicy: false,
    suspenseBlocked: false,
    suspenseMuted: false,
    giftOpen: false,
    giftRestore: null,
    modalPreviouslyFocused: null,
    seeking: false,
    hasPlayedTrack: false,
  };

  const suspense = {
    ctx: null,
    master: null,
    bus: null,
    sources: [],
    scheduler: 0,
    nextBeatTime: 0,
    beatIndex: 0,
    built: false,
    stopping: false,
  };

  function configureMedia() {
    ui.heroVideo.src = MEDIA.heroVideo;
    ui.giftVideo.src = MEDIA.giftVideo;
    ui.trackAudio.src = MEDIA.trackAudio;
    ui.coverImage.src = MEDIA.cover;
    ui.trackAudio.volume = Number(ui.volumeBar.value) / 100;
    setRangeFill(ui.progressBar, 0);
    setRangeFill(ui.volumeBar, Number(ui.volumeBar.value));
  }

  async function attemptHeroPlayback() {
    ui.heroVideo.muted = false;
    const playPromise = ui.heroVideo.play();
    if (!playPromise || typeof playPromise.then !== "function") {
      updateSoundUI(true, false);
      return;
    }
    try {
      await playPromise;
      state.heroMutedByPolicy = false;
      state.soundIntent = true;
      updateSoundUI(true, false);
    } catch (error) {
      state.heroMutedByPolicy = true;
      state.soundIntent = true;
      ui.heroVideo.muted = true;
      try { await ui.heroVideo.play(); } catch (_) {}
      updateSoundUI(false, true);
    }
  }

  async function unlockHeroAudio() {
    if (!state.soundIntent || state.stage !== "hero") return;
    ui.heroVideo.muted = false;
    try {
      const promise = ui.heroVideo.play();
      if (promise && typeof promise.then === "function") await promise;
      state.heroMutedByPolicy = false;
      updateSoundUI(true, false);
    } catch (_) {
      ui.heroVideo.muted = true;
      state.heroMutedByPolicy = true;
      updateSoundUI(false, true);
    }
  }

  function ensureAudioContext() {
    if (suspense.ctx && suspense.ctx.state !== "closed") return suspense.ctx;
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    try { suspense.ctx = new Ctor(); } catch (_) { suspense.ctx = null; }
    return suspense.ctx;
  }

  function primeAudioContext() {
    if (state.stage === "player") return;
    const ctx = ensureAudioContext();
    if (ctx && ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
  }

  function handleFirstGesture(event) {
    if (state.giftOpen) return;
    if (event && event.target instanceof Element && event.target.closest("#soundToggle")) return;
    primeAudioContext();
    if (state.stage === "hero" && state.heroMutedByPolicy && state.soundIntent) {
      void unlockHeroAudio();
    } else if (state.stage === "timer" && state.suspenseBlocked && state.soundIntent) {
      void startSuspenseAudio();
    }
  }

  function updateSoundUI(isOn, isBlocked) {
    ui.soundToggle.classList.toggle("is-muted", !isOn);
    ui.soundToggle.classList.toggle("is-blocked", Boolean(isBlocked));
    ui.soundToggle.setAttribute("aria-pressed", String(Boolean(isOn)));
    const label = isOn ? "Выключить звук" : "Включить звук";
    ui.soundToggle.setAttribute("aria-label", label);
    ui.soundToggle.title = label;
  }

  function showAudioHint(show) {
    ui.audioHint.hidden = !show;
  }

  function buildSuspenseGraph() {
    if (suspense.built || !suspense.ctx) return;
    const ctx = suspense.ctx;
    const now = ctx.currentTime;
    const duration = TIMER_DURATION_MS / 1000;
    const stopAt = now + duration + 8;

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -18;
    compressor.knee.value = 18;
    compressor.ratio.value = 5;
    compressor.attack.value = 0.02;
    compressor.release.value = 0.55;
    compressor.connect(ctx.destination);

    const master = ctx.createGain();
    master.gain.value = 0;
    master.connect(compressor);
    master.gain.setValueAtTime(0.0001, now);
    master.gain.exponentialRampToValueAtTime(0.68, now + 3.2);

    const bus = ctx.createGain();
    bus.gain.value = 1;
    bus.connect(master);
    suspense.master = master;
    suspense.bus = bus;

    const addSource = (node, start = now, end = stopAt) => {
      try { node.start(start); node.stop(end); } catch (_) {}
      suspense.sources.push(node);
    };

    const padFilter = ctx.createBiquadFilter();
    padFilter.type = "lowpass";
    padFilter.Q.value = 2.6;
    padFilter.frequency.setValueAtTime(170, now);
    padFilter.frequency.exponentialRampToValueAtTime(900, now + 28);
    padFilter.frequency.exponentialRampToValueAtTime(2500, now + duration * 0.94);

    const padGain = ctx.createGain();
    padGain.gain.setValueAtTime(0.0001, now);
    padGain.gain.exponentialRampToValueAtTime(0.026, now + 6);
    padGain.gain.exponentialRampToValueAtTime(0.135, now + duration * 0.9);
    padGain.gain.linearRampToValueAtTime(0.15, now + duration * 0.985);
    padFilter.connect(padGain);
    padGain.connect(bus);

    const padLfo = ctx.createOscillator();
    const padLfoDepth = ctx.createGain();
    padLfo.frequency.value = 0.073;
    padLfoDepth.gain.value = 360;
    padLfo.connect(padLfoDepth);
    padLfoDepth.connect(padFilter.detune);
    addSource(padLfo);

    const padNotes = [73.42, 110, 146.83, 174.61, 220, 293.66];
    const padTypes = ["sawtooth", "triangle", "sawtooth", "triangle", "sawtooth", "triangle"];
    const padDetunes = [-7, 5, -4, 8, -9, 4];
    const padLevels = [0.13, 0.16, 0.11, 0.09, 0.08, 0.055];
    padNotes.forEach((frequency, index) => {
      const osc = ctx.createOscillator();
      const level = ctx.createGain();
      osc.type = padTypes[index];
      osc.frequency.value = frequency;
      osc.detune.value = padDetunes[index];
      level.gain.value = padLevels[index];
      osc.connect(level);
      level.connect(padFilter);
      addSource(osc);
    });

    const bassTone = ctx.createGain();
    bassTone.gain.setValueAtTime(0.0001, now);
    bassTone.gain.exponentialRampToValueAtTime(0.12, now + 6);
    bassTone.gain.exponentialRampToValueAtTime(0.18, now + duration * 0.94);
    const bassPulse = ctx.createGain();
    bassPulse.gain.value = 0.55;
    bassPulse.connect(bassTone);
    bassTone.connect(bus);
    const pulseLfo = ctx.createOscillator();
    const pulseDepth = ctx.createGain();
    pulseLfo.type = "sine";
    pulseLfo.frequency.value = 1 / (BEAT * 2);
    pulseDepth.gain.value = 0.42;
    pulseLfo.connect(pulseDepth);
    pulseDepth.connect(bassPulse.gain);
    addSource(pulseLfo);

    const sub = ctx.createOscillator();
    const subLevel = ctx.createGain();
    sub.type = "sine";
    sub.frequency.value = 36.71;
    subLevel.gain.value = 0.68;
    sub.connect(subLevel);
    subLevel.connect(bassPulse);
    addSource(sub);

    const bassSaw = ctx.createOscillator();
    const bassFilter = ctx.createBiquadFilter();
    const bassLevel = ctx.createGain();
    bassSaw.type = "sawtooth";
    bassSaw.frequency.value = 55;
    bassFilter.type = "lowpass";
    bassFilter.frequency.value = 135;
    bassFilter.Q.value = 4.5;
    bassLevel.gain.value = 0.28;
    bassSaw.connect(bassFilter);
    bassFilter.connect(bassLevel);
    bassLevel.connect(bassPulse);
    addSource(bassSaw);

    suspense.nextBeatTime = now + 0.16;
    suspense.beatIndex = 0;
    scheduleSuspenseWindow();
    suspense.scheduler = window.setInterval(scheduleSuspenseWindow, 90);
    suspense.built = true;
  }

  function scheduleSuspenseWindow() {
    const ctx = suspense.ctx;
    if (!ctx || suspense.stopping) return;
    if (suspense.nextBeatTime < ctx.currentTime - 0.06) {
      const skipped = Math.ceil((ctx.currentTime - suspense.nextBeatTime + 0.06) / BEAT);
      suspense.nextBeatTime += skipped * BEAT;
      suspense.beatIndex += skipped;
    }
    while (suspense.nextBeatTime < ctx.currentTime + 0.28) {
      scheduleSuspenseBeat(ctx, suspense.nextBeatTime, suspense.beatIndex);
      suspense.beatIndex += 1;
      suspense.nextBeatTime += BEAT;
    }
  }

  function scheduleSuspenseBeat(ctx, time, index) {
    const bus = suspense.bus;
    if (!bus) return;

    const tick = ctx.createOscillator();
    const tickGain = ctx.createGain();
    tick.type = "triangle";
    tick.frequency.setValueAtTime(index % 2 === 0 ? 1850 : 1480, time);
    tick.frequency.exponentialRampToValueAtTime(index % 2 === 0 ? 1180 : 980, time + 0.045);
    tickGain.gain.setValueAtTime(0.0001, time);
    tickGain.gain.exponentialRampToValueAtTime(index % 4 === 0 ? 0.048 : 0.032, time + 0.004);
    tickGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.07);
    tick.connect(tickGain);
    tickGain.connect(bus);
    tick.start(time);
    tick.stop(time + 0.08);

    if (index % 2 === 0) {
      const kick = ctx.createOscillator();
      const kickGain = ctx.createGain();
      kick.type = "sine";
      kick.frequency.setValueAtTime(92, time);
      kick.frequency.exponentialRampToValueAtTime(43, time + 0.34);
      kickGain.gain.setValueAtTime(0.0001, time);
      kickGain.gain.exponentialRampToValueAtTime(0.23, time + 0.014);
      kickGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.48);
      kick.connect(kickGain);
      kickGain.connect(bus);
      kick.start(time);
      kick.stop(time + 0.5);
    }

    if (index % 4 === 0) {
      const bar = Math.floor(index / 4);
      const frequency = MOTIF[bar % MOTIF.length];
      const chimeGain = ctx.createGain();
      const chimeFilter = ctx.createBiquadFilter();
      chimeFilter.type = "lowpass";
      chimeFilter.frequency.value = 1750;
      chimeGain.gain.setValueAtTime(0.0001, time);
      chimeGain.gain.exponentialRampToValueAtTime(0.036, time + 0.025);
      chimeGain.gain.exponentialRampToValueAtTime(0.0001, time + 2.75);
      chimeFilter.connect(chimeGain);
      chimeGain.connect(bus);
      [["sine", 0, 0.75], ["triangle", 7, 0.32]].forEach(([type, detune, level]) => {
        const osc = ctx.createOscillator();
        const oscGain = ctx.createGain();
        osc.type = type;
        osc.frequency.value = frequency;
        osc.detune.value = detune;
        oscGain.gain.value = level;
        osc.connect(oscGain);
        oscGain.connect(chimeFilter);
        osc.start(time);
        osc.stop(time + 2.9);
      });
    }
  }

  function setSuspenseGain(isOn) {
    const ctx = suspense.ctx;
    const master = suspense.master;
    if (!ctx || !master || ctx.state === "closed") return;
    const now = ctx.currentTime;
    const gain = master.gain;
    const current = Math.max(0.0001, gain.value);
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(current, now);
    if (isOn) gain.exponentialRampToValueAtTime(0.68, now + 0.22);
    else gain.exponentialRampToValueAtTime(0.0001, now + 0.2);
  }

  async function startSuspenseAudio() {
    if (state.timerStatus === "finished") return;
    state.suspenseMuted = !state.soundIntent;
    const ctx = ensureAudioContext();
    if (!ctx) {
      state.suspenseBlocked = false;
      showAudioHint(false);
      updateSoundUI(false, false);
      return;
    }
    buildSuspenseGraph();
    state.suspenseBlocked = false;
    try { await ctx.resume(); } catch (_) {}
    if (ctx.state !== "running") {
      state.suspenseBlocked = true;
      showAudioHint(true);
      updateSoundUI(false, true);
      return;
    }
    showAudioHint(false);
    if (state.suspenseMuted) {
      setSuspenseGain(false);
      updateSoundUI(false, false);
    } else {
      setSuspenseGain(true);
      updateSoundUI(true, false);
    }
  }

  function stopSuspenseSources() {
    suspense.sources.forEach((source) => {
      try { source.stop(); } catch (_) {}
    });
    suspense.sources = [];
    if (suspense.ctx && suspense.ctx.state !== "closed") suspense.ctx.close().catch(() => {});
  }

  function fadeOutSuspense() {
    if (suspense.scheduler) {
      window.clearInterval(suspense.scheduler);
      suspense.scheduler = 0;
    }
    suspense.stopping = true;
    const ctx = suspense.ctx;
    const master = suspense.master;
    if (!ctx || !master || ctx.state === "closed") {
      stopSuspenseSources();
      return;
    }
    const now = ctx.currentTime;
    const gain = master.gain;
    const current = Math.max(0.0001, gain.value);
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(current, now);
    gain.exponentialRampToValueAtTime(0.0001, now + 2.2);
    gain.setValueAtTime(0, now + 2.25);
    window.setTimeout(stopSuspenseSources, 2400);
  }

  function formatTime(value) {
    if (!Number.isFinite(value) || value < 0) return "0:00";
    const total = Math.floor(value);
    return Math.floor(total / 60) + ":" + String(total % 60).padStart(2, "0");
  }

  function setRangeFill(input, percent) {
    input.style.setProperty("--range-progress", Math.max(0, Math.min(100, percent)).toFixed(2) + "%");
  }

  function pluralNumber(value, one, few, many) {
    const mod10 = value % 10;
    const mod100 = value % 100;
    if (mod10 === 1 && mod100 !== 11) return one;
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
    return many;
  }

  function updateCountdown(remainingMs) {
    const remaining = Math.max(0, remainingMs);
    const totalSeconds = Math.ceil(remaining / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    ui.timerMinutes.textContent = String(minutes).padStart(2, "0");
    ui.timerSeconds.textContent = String(seconds).padStart(2, "0");
    const progress = remaining / TIMER_DURATION_MS;
    ui.timerProgress.style.transform = "scaleX(" + Math.max(0, Math.min(1, progress)).toFixed(6) + ")";
    const minuteWord = pluralNumber(minutes, "минуту", "минуты", "минут");
    ui.countdown.setAttribute("aria-label", "До премьеры " + minutes + " " + minuteWord + " " + seconds + " секунд");
  }

  function tickCountdown() {
    if (state.timerStatus !== "running") return;
    const remaining = state.timerDeadline - Date.now();
    state.timerRemaining = Math.max(0, remaining);
    updateCountdown(state.timerRemaining);
    if (remaining <= 0) finishTimer();
  }

  function startTimerTicker() {
    if (state.timerTicker) return;
    state.timerTicker = window.setInterval(tickCountdown, 100);
  }

  function enterTimerStage() {
    if (state.enteredTimer) return;
    state.enteredTimer = true;
    state.stage = "timer";
    ui.event.classList.add("is-engaged");
    ui.heroVideo.muted = true;
    const heroPromise = ui.heroVideo.play();
    if (heroPromise && typeof heroPromise.catch === "function") heroPromise.catch(() => {});
    state.heroMutedByPolicy = false;
    state.timerStatus = "running";
    state.timerDeadline = Date.now() + state.timerRemaining;
    state.suspenseMuted = !state.soundIntent;
    updateCountdown(state.timerRemaining);
    startTimerTicker();
    void startSuspenseAudio();
  }

  function pauseTimerForModal() {
    if (state.timerStatus !== "running") return false;
    state.timerRemaining = Math.max(0, state.timerDeadline - Date.now());
    state.timerStatus = "paused";
    if (state.timerTicker) {
      window.clearInterval(state.timerTicker);
      state.timerTicker = 0;
    }
    if (suspense.ctx && suspense.ctx.state === "running") suspense.ctx.suspend().catch(() => {});
    return true;
  }

  function resumeTimerAfterModal() {
    if (state.timerStatus !== "paused") return;
    state.timerDeadline = Date.now() + state.timerRemaining;
    state.timerStatus = "running";
    startTimerTicker();
    if (state.soundIntent && suspense.ctx) {
      suspense.ctx.resume().then(() => {
        state.suspenseBlocked = false;
        showAudioHint(false);
        setSuspenseGain(true);
        updateSoundUI(true, false);
      }).catch(() => {
        state.suspenseBlocked = true;
        showAudioHint(true);
        updateSoundUI(false, true);
      });
    } else {
      updateSoundUI(false, false);
    }
  }

  function finishTimer() {
    if (state.timerStatus === "finished") return;
    state.timerStatus = "finished";
    state.timerRemaining = 0;
    if (state.timerTicker) {
      window.clearInterval(state.timerTicker);
      state.timerTicker = 0;
    }
    updateCountdown(0);
    ui.countdown.classList.add("is-leaving");
    fadeOutSuspense();
    const reveal = () => {
      ui.countdown.hidden = true;
      ui.playerWrap.hidden = false;
      state.stage = "player";
      showAudioHint(false);
      updateSoundUI(!ui.trackAudio.muted, false);
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => ui.playerWrap.classList.add("is-visible"));
      });
    };
    window.setTimeout(reveal, reducedMotion.matches ? 60 : 640);
  }

  function togglePlayback() {
    if (ui.trackAudio.paused) {
      if (ui.trackAudio.ended || (Number.isFinite(ui.trackAudio.duration) && ui.trackAudio.currentTime >= ui.trackAudio.duration - 0.05)) {
        ui.trackAudio.currentTime = 0;
      }
      const promise = ui.trackAudio.play();
      if (promise && typeof promise.catch === "function") {
        promise.catch(() => {
          ui.playStateLabel.textContent = "Нажми Play ещё раз";
        });
      }
    } else {
      ui.trackAudio.pause();
    }
  }

  function syncProgress() {
    const duration = ui.trackAudio.duration;
    if (!Number.isFinite(duration) || duration <= 0) return;
    const percent = Math.max(0, Math.min(1, ui.trackAudio.currentTime / duration));
    if (!state.seeking) ui.progressBar.value = String(Math.round(percent * 1000));
    setRangeFill(ui.progressBar, percent * 100);
    ui.currentTime.textContent = formatTime(ui.trackAudio.currentTime);
    ui.progressBar.setAttribute("aria-valuetext", formatTime(ui.trackAudio.currentTime) + " из " + formatTime(duration));
  }

  function seekFromRange() {
    const duration = ui.trackAudio.duration;
    if (!Number.isFinite(duration) || duration <= 0) return;
    const value = Number(ui.progressBar.value);
    const percent = Math.max(0, Math.min(1, value / 1000));
    setRangeFill(ui.progressBar, percent * 100);
    if (ui.trackAudio.readyState >= 1) ui.trackAudio.currentTime = percent * duration;
    ui.currentTime.textContent = formatTime(percent * duration);
  }

  function syncDuration() {
    const duration = ui.trackAudio.duration;
    if (!Number.isFinite(duration) || duration <= 0) return;
    ui.durationTime.textContent = formatTime(duration);
    ui.progressBar.disabled = false;
    syncProgress();
  }

  function updateVolume() {
    const value = Math.max(0, Math.min(100, Number(ui.volumeBar.value)));
    ui.trackAudio.volume = value / 100;
    setRangeFill(ui.volumeBar, value);
    if (value > 0 && ui.trackAudio.muted) {
      ui.trackAudio.muted = false;
      updateSoundUI(true, false);
    } else if (value === 0) {
      ui.trackAudio.muted = true;
      updateSoundUI(false, false);
    }
  }

  function setPlayButton(playing) {
    ui.playButton.dataset.playing = String(playing);
    ui.playButton.setAttribute("aria-label", playing ? "Поставить трек на паузу" : "Воспроизвести трек «Новогодний дрипчик»");
    ui.musicPlayer.classList.toggle("is-playing", playing);
  }

  function openGift() {
    if (state.giftOpen) return;
    state.giftOpen = true;
    state.modalPreviouslyFocused = document.activeElement;
    state.giftRestore = {
      heroWasPlaying: !ui.heroVideo.paused,
      heroMuted: ui.heroVideo.muted,
      playerWasPlaying: !ui.trackAudio.paused,
      playerMuted: ui.trackAudio.muted,
      timerWasRunning: pauseTimerForModal(),
    };
    ui.heroVideo.pause();
    ui.trackAudio.pause();
    ui.giftButton.classList.add("is-opening");
    burstConfetti();
    window.setTimeout(() => ui.giftButton.classList.remove("is-opening"), 520);

    document.body.classList.add("is-modal-open");
    if (ui.siteHeader) ui.siteHeader.inert = true;
    if (ui.main) ui.main.inert = true;
    ui.giftModal.setAttribute("aria-hidden", "false");
    ui.giftModal.classList.add("is-open");
    ui.giftButton.setAttribute("aria-expanded", "true");

    try { ui.giftVideo.currentTime = 0; } catch (_) {}
    ui.giftVideo.muted = false;
    ui.giftVideo.volume = 1;
    const playPromise = ui.giftVideo.play();
    if (playPromise && typeof playPromise.catch === "function") playPromise.catch(() => {});
    window.setTimeout(() => ui.modalClose.focus({ preventScroll: true }), 40);
  }

  function closeGift() {
    if (!state.giftOpen) return;
    ui.giftVideo.pause();
    try { ui.giftVideo.currentTime = 0; } catch (_) {}
    ui.giftModal.classList.remove("is-open");
    ui.giftModal.setAttribute("aria-hidden", "true");
    ui.giftButton.setAttribute("aria-expanded", "false");
    document.body.classList.remove("is-modal-open");
    if (ui.siteHeader) ui.siteHeader.inert = false;
    if (ui.main) ui.main.inert = false;
    state.giftOpen = false;

    const restore = state.giftRestore;
    state.giftRestore = null;
    if (restore) {
      if (restore.timerWasRunning) resumeTimerAfterModal();
      if (restore.playerWasPlaying) {
        ui.trackAudio.muted = restore.playerMuted;
        const promise = ui.trackAudio.play();
        if (promise && typeof promise.catch === "function") promise.catch(() => {});
      }
      if (restore.heroWasPlaying) {
        if (state.stage === "hero") {
          ui.heroVideo.muted = restore.heroMuted;
          const promise = ui.heroVideo.play();
          if (promise && typeof promise.catch === "function") promise.catch(() => {});
          if (restore.heroMuted) {
            state.heroMutedByPolicy = true;
            updateSoundUI(false, true);
          }
        } else {
          ui.heroVideo.muted = true;
          const promise = ui.heroVideo.play();
          if (promise && typeof promise.catch === "function") promise.catch(() => {});
        }
      }
      if (state.stage === "player") updateSoundUI(!ui.trackAudio.muted, false);
      else if (state.stage === "timer") updateSoundUI(!state.suspenseMuted && Boolean(suspense.ctx && suspense.ctx.state === "running"), false);
    }
    const target = state.modalPreviouslyFocused && document.contains(state.modalPreviouslyFocused)
      ? state.modalPreviouslyFocused
      : ui.giftButton;
    target.focus({ preventScroll: true });
  }

  function trapModalFocus(event) {
    if (!state.giftOpen) return;
    if (event.key === "Escape") {
      event.preventDefault();
      closeGift();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = $$("button:not([disabled]), video[controls], [href], [tabindex]:not([tabindex='-1'])", ui.giftModal)
      .filter((element) => element.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && (document.activeElement === first || !ui.giftModal.contains(document.activeElement))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  const confetti = {
    ctx: null,
    width: 0,
    height: 0,
    dpr: 1,
    particles: [],
    frame: 0,
    last: 0,
  };

  function resizeCanvas() {
    confetti.dpr = Math.min(window.devicePixelRatio || 1, 2);
    confetti.width = window.innerWidth;
    confetti.height = window.innerHeight;
    ui.canvas.width = Math.round(confetti.width * confetti.dpr);
    ui.canvas.height = Math.round(confetti.height * confetti.dpr);
    ui.canvas.style.width = confetti.width + "px";
    ui.canvas.style.height = confetti.height + "px";
    confetti.ctx = ui.canvas.getContext("2d");
    confetti.ctx.setTransform(confetti.dpr, 0, 0, confetti.dpr, 0, 0);
  }

  function burstConfetti() {
    resizeCanvas();
    const rect = ui.giftButton.getBoundingClientRect();
    const originX = rect.left + rect.width * 0.52;
    const originY = rect.top + rect.height * 0.62;
    const colors = ["#e52b37", "#0e8a5a", "#f2b83b", "#ff6974", "#ffffff", "#b91623"];
    const count = reducedMotion.matches ? 18 : 78;
    for (let i = 0; i < count; i += 1) {
      const angle = (-Math.PI * 0.88) + Math.random() * (Math.PI * 0.76);
      const speed = (reducedMotion.matches ? 330 : 520) + Math.random() * (reducedMotion.matches ? 280 : 560);
      confetti.particles.push({
        x: originX + (Math.random() - 0.5) * 18,
        y: originY + (Math.random() - 0.5) * 14,
        vx: Math.cos(angle) * speed + 90,
        vy: Math.sin(angle) * speed - 120,
        gravity: 860 + Math.random() * 360,
        width: 5 + Math.random() * 7,
        height: 3 + Math.random() * 7,
        color: colors[i % colors.length],
        rotation: Math.random() * Math.PI,
        spin: (Math.random() - 0.5) * 12,
        age: 0,
        life: 1.45 + Math.random() * 1.15,
        shape: i % 4,
        sway: 20 + Math.random() * 35,
        phase: Math.random() * Math.PI * 2,
      });
    }
    if (!confetti.frame) {
      confetti.last = performance.now();
      confetti.frame = window.requestAnimationFrame(drawConfetti);
    }
  }

  function drawConfetti(now) {
    const ctx = confetti.ctx;
    if (!ctx) return;
    const delta = Math.min((now - confetti.last) / 1000, 0.034);
    confetti.last = now;
    ctx.clearRect(0, 0, confetti.width, confetti.height);
    const alive = [];
    confetti.particles.forEach((particle) => {
      particle.age += delta;
      if (particle.age >= particle.life || particle.y > confetti.height + 50) return;
      particle.vy += particle.gravity * delta;
      particle.vx *= Math.pow(0.992, delta * 60);
      particle.x += particle.vx * delta + Math.sin(particle.phase + particle.age * 7) * particle.sway * delta;
      particle.y += particle.vy * delta;
      particle.rotation += particle.spin * delta;
      const progress = particle.age / particle.life;
      const alpha = progress > 0.72 ? 1 - (progress - 0.72) / 0.28 : 1;
      ctx.save();
      ctx.translate(particle.x, particle.y);
      ctx.rotate(particle.rotation);
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.fillStyle = particle.color;
      if (particle.shape === 0) ctx.fillRect(-particle.width / 2, -particle.height / 2, particle.width, particle.height);
      else if (particle.shape === 1) {
        ctx.beginPath();
        ctx.arc(0, 0, particle.width * 0.42, 0, Math.PI * 2);
        ctx.fill();
      } else if (particle.shape === 2) {
        const size = particle.width * 0.68;
        ctx.beginPath();
        for (let point = 0; point < 8; point += 1) {
          const radius = point % 2 === 0 ? size : size * 0.34;
          const angle = point * Math.PI / 4;
          const x = Math.cos(angle) * radius;
          const y = Math.sin(angle) * radius;
          if (point === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.fillRect(-particle.width / 2, -1.1, particle.width, 2.2);
      }
      ctx.restore();
      alive.push(particle);
    });
    confetti.particles = alive;
    if (alive.length) {
      confetti.frame = window.requestAnimationFrame(drawConfetti);
    } else {
      ctx.clearRect(0, 0, confetti.width, confetti.height);
      confetti.frame = 0;
    }
  }

  function checkScrollPosition() {
    if (state.enteredTimer) return;
    const threshold = ui.event.offsetTop - window.innerHeight * 0.45;
    if (window.scrollY >= threshold) enterTimerStage();
  }

  async function toggleSound() {
    if (state.giftOpen) return;
    if (state.stage === "hero") {
      if (state.heroMutedByPolicy || ui.heroVideo.muted) {
        state.soundIntent = true;
        await unlockHeroAudio();
      } else {
        state.soundIntent = false;
        ui.heroVideo.muted = true;
        updateSoundUI(false, false);
      }
      return;
    }
    if (state.stage === "timer") {
      const isAudible = !state.suspenseMuted && Boolean(suspense.ctx && suspense.ctx.state === "running") && !state.suspenseBlocked;
      if (!isAudible) {
        state.soundIntent = true;
        state.suspenseMuted = false;
        await startSuspenseAudio();
      } else {
        state.soundIntent = false;
        state.suspenseMuted = true;
        if (suspense.ctx && suspense.ctx.state === "running") setSuspenseGain(false);
        showAudioHint(false);
        updateSoundUI(false, false);
      }
      return;
    }
    if (state.stage === "player") {
      if (ui.trackAudio.muted || Number(ui.volumeBar.value) === 0) {
        if (Number(ui.volumeBar.value) === 0) {
          ui.volumeBar.value = "86";
          setRangeFill(ui.volumeBar, 86);
          ui.trackAudio.volume = 0.86;
        }
        ui.trackAudio.muted = false;
        state.soundIntent = true;
        updateSoundUI(true, false);
      } else {
        ui.trackAudio.muted = true;
        state.soundIntent = false;
        updateSoundUI(false, false);
      }
    }
  }

  function bindEvents() {
    const gestureOptions = { passive: true };
    ["pointerdown", "touchstart", "click", "wheel"].forEach((eventName) => {
      window.addEventListener(eventName, handleFirstGesture, gestureOptions);
    });
    window.addEventListener("keydown", handleFirstGesture);
    window.addEventListener("scroll", handleFirstGesture, { passive: true });

    ui.soundToggle.addEventListener("click", () => { void toggleSound(); });
    $$("[data-scroll-event]").forEach((button) => {
      button.addEventListener("click", () => {
        enterTimerStage();
        ui.event.scrollIntoView({ behavior: reducedMotion.matches ? "auto" : "smooth", block: "start" });
      });
    });

    ui.giftButton.addEventListener("click", openGift);
    ui.giftModal.addEventListener("keydown", trapModalFocus);
    $$("[data-gift-close]").forEach((element) => element.addEventListener("click", closeGift));

    ui.playButton.addEventListener("click", togglePlayback);
    ui.trackAudio.addEventListener("loadedmetadata", syncDuration);
    ui.trackAudio.addEventListener("durationchange", syncDuration);
    ui.trackAudio.addEventListener("timeupdate", syncProgress);
    ui.trackAudio.addEventListener("play", () => {
      state.hasPlayedTrack = true;
      setPlayButton(true);
      ui.playStateLabel.textContent = "Сейчас играет";
      updateSoundUI(!ui.trackAudio.muted, false);
    });
    ui.trackAudio.addEventListener("pause", () => {
      setPlayButton(false);
      if (!ui.trackAudio.ended) ui.playStateLabel.textContent = state.hasPlayedTrack ? "Пауза" : "Нажми Play";
    });
    ui.trackAudio.addEventListener("ended", () => {
      setPlayButton(false);
      ui.playStateLabel.textContent = "Можно послушать ещё раз";
      ui.currentTime.textContent = "0:00";
      ui.progressBar.value = "0";
      setRangeFill(ui.progressBar, 0);
    });

    ui.progressBar.addEventListener("pointerdown", () => { state.seeking = true; });
    ui.progressBar.addEventListener("input", seekFromRange);
    ["pointerup", "pointercancel", "change"].forEach((eventName) => {
      ui.progressBar.addEventListener(eventName, () => {
        state.seeking = false;
        seekFromRange();
      });
    });
    ui.volumeBar.addEventListener("input", updateVolume);

    ui.coverImage.addEventListener("load", () => ui.coverImage.classList.add("is-loaded"));
    ui.coverImage.addEventListener("error", () => {
      ui.coverImage.classList.remove("is-loaded");
      ui.coverShell.classList.add("is-missing");
    });

    window.addEventListener("resize", () => {
      if (confetti.frame) resizeCanvas();
      checkScrollPosition();
    }, { passive: true });
    window.addEventListener("load", checkScrollPosition, { once: true });
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && state.timerStatus === "running") tickCountdown();
    });
  }

  function init() {
    configureMedia();
    updateCountdown(TIMER_DURATION_MS);
    bindEvents();
    void attemptHeroPlayback();
    checkScrollPosition();
    updateSoundUI(false, true);
  }

  init();
})();
