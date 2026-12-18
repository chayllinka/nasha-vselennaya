// ============================================================================
// Procedural Cosmic Sound Engine (Pure Web Audio API — Zero External Audio)
// ============================================================================

const STORAGE_KEY_MUTE = 'our_universe_audio_muted';
const STORAGE_KEY_VOL = 'our_universe_audio_volume';

// Lydian / Pentatonic cosmic frequencies (Hz) for crystalline overtones & chords
const COSMIC_CHIME_NOTES = [523.25, 587.33, 659.25, 739.99, 783.99, 880.0, 987.77, 1174.66, 1318.51];
const STAR_CHORD_NOTES = [261.63, 329.63, 392.0, 493.88, 587.33, 783.99]; // Cmaj9 + G5

// C418 / Minecraft-inspired warm A Major / Lydian palette (harmonizes with the A1/E2/A2 drone)
const FELT_PIANO_SCALE = [
    220.00, // A3
    246.94, // B3
    277.18, // C#4
    293.66, // D4
    329.63, // E4
    369.99, // F#4
    415.30, // G#4
    440.00, // A4
    493.88, // B4
    554.37, // C#5
    659.25, // E5
    739.99  // F#5
];

const C418_CHORDS = [
    [220.00, 277.18, 329.63, 493.88], // Amaj9
    [185.00, 277.18, 329.63, 415.30], // F#m9
    [146.83, 220.00, 277.18, 369.99], // Dmaj9
    [164.81, 246.94, 329.63, 415.30], // Eadd9
    [220.00, 246.94, 329.63, 554.37], // Aadd9
    [185.00, 220.00, 329.63, 493.88]  // F#m11
];

const C418_MOTIFS = [
    [4, 7, 6, 4],     // E4 -> A4 -> G#4 -> E4
    [2, 4, 7, 8],     // C#4 -> E4 -> A4 -> B4
    [5, 4, 2, 0],     // F#4 -> E4 -> C#4 -> A3
    [7, 9, 10, 8],    // A4 -> C#5 -> E5 -> B4
    [0, 4, 5, 4],     // A3 -> E4 -> F#4 -> E4
    [9, 7, 5, 4],     // C#5 -> A4 -> F#4 -> E4
    [4, 6, 7],        // E4 -> G#4 -> A4
    [8, 7, 4, 2]      // B4 -> A4 -> E4 -> C#4
];

class CosmicSoundEngine {
    constructor() {
        this.ctx = null;
        this.masterGain = null;
        this.ambientGain = null;
        this.sfxGain = null;
        this.noiseBuffer = null;

        this.initialized = false;
        this.ambientStarted = false;
        this.ambientNodes = [];
        this.chimeTimer = null;
        this.pianoTimer = null;
        this.pianoBus = null;
        this.droneFilter = null;
        this.droneOscs = [];
        this._lastChordIdx = -1;
        this._lastMotifIdx = -1;
        this._lastSpatialCheck = 0;
        this._lastPulsarPulse = 0;
        this._lastVoyagerPing = 0;
        this._currentRedshift = 0;
        this._ducked = false;
        this._baseAmbientGain = 0.34;
        this._streamDest = null;

        this.muted = this._loadMuted();
        this.volume = this._loadVolume();
        this._listeners = new Set();
        this._gestureBound = false;
        this._uiDelegateBound = false;
        this._visibilityBound = false;
    }

    _loadMuted() {
        try {
            return localStorage.getItem(STORAGE_KEY_MUTE) === '1';
        } catch {
            return false;
        }
    }

    _loadVolume() {
        try {
            const raw = parseFloat(localStorage.getItem(STORAGE_KEY_VOL));
            return Number.isFinite(raw) ? Math.max(0, Math.min(1, raw)) : 0.72;
        } catch {
            return 0.72;
        }
    }

    _saveState() {
        try {
            localStorage.setItem(STORAGE_KEY_MUTE, this.muted ? '1' : '0');
            localStorage.setItem(STORAGE_KEY_VOL, String(this.volume));
        } catch {
            // ignore storage errors in private mode
        }
    }

    _notify() {
        this._listeners.forEach((fn) => {
            try { fn({ muted: this.muted, volume: this.volume }); } catch {}
        });
    }

    onChange(fn) {
        if (typeof fn === 'function') this._listeners.add(fn);
        return () => this._listeners.delete(fn);
    }

    isMuted() {
        return this.muted;
    }

    /**
     * Binds first-gesture unlock so AudioContext strictly obeys browser autoplay policy.
     * Safe to call multiple times.
     */
    init() {
        if (!this._gestureBound && typeof window !== 'undefined') {
            this._gestureBound = true;
            const unlockHandler = () => {
                this.unlock();
                if (this.ctx && this.ctx.state === 'running') {
                    window.removeEventListener('pointerdown', unlockHandler, true);
                    window.removeEventListener('keydown', unlockHandler, true);
                    window.removeEventListener('touchstart', unlockHandler, true);
                    window.removeEventListener('click', unlockHandler, true);
                }
            };
            window.addEventListener('pointerdown', unlockHandler, { capture: true, passive: true });
            window.addEventListener('keydown', unlockHandler, { capture: true, passive: true });
            window.addEventListener('touchstart', unlockHandler, { capture: true, passive: true });
            window.addEventListener('click', unlockHandler, { capture: true, passive: true });
        }
        this._bindGlobalUIClicks();
        this._bindVisibilityHandler();
        return this;
    }

    _bindVisibilityHandler() {
        if (this._visibilityBound || typeof document === 'undefined') return;
        this._visibilityBound = true;
        document.addEventListener('visibilitychange', () => {
            if (!this.ctx) return;
            if (document.hidden) {
                if (this.ctx.state === 'running') {
                    this.ctx.suspend().catch(() => {});
                }
            } else if (!this.muted && this.ctx.state === 'suspended') {
                this.ctx.resume().catch(() => {});
            }
        });
    }

    _bindGlobalUIClicks() {
        if (this._uiDelegateBound || typeof document === 'undefined') return;
        this._uiDelegateBound = true;
        document.addEventListener('click', (e) => {
            const target = e.target && e.target.closest
                ? e.target.closest('button, .nav-btn, .lib-tab-btn, .lab-tile, .profile-item, .placement-option, .avatar-option, .saved-counter-pill, #user-badge')
                : null;
            if (!target) return;
            // Avoid double-firing on buttons that explicitly trigger custom SFX
            if (target.dataset && target.dataset.sfx) {
                this.play(target.dataset.sfx);
                return;
            }
            if (target.id === 'btn-sound-toggle' || target.id === 'btn-home') return;
            if (target.classList.contains('close-btn') || target.hasAttribute('data-close')) {
                this.play('modalClose');
            } else if (target.classList.contains('nav-btn') || target.classList.contains('lib-tab-btn')) {
                this.play('tab');
            } else {
                this.play('click');
            }
        }, { passive: true });
    }

    /**
     * Creates/resumes AudioContext on user gesture and starts generative space ambient.
     */
    unlock() {
        if (typeof window === 'undefined') return false;
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return false;

        if (!this.ctx) {
            try {
                this.ctx = new AudioCtx();
                this.masterGain = this.ctx.createGain();
                this.ambientGain = this.ctx.createGain();
                this.sfxGain = this.ctx.createGain();

                // Soft limiter / compressor to guarantee zero clipping
                const compressor = this.ctx.createDynamicsCompressor();
                compressor.threshold.value = -16;
                compressor.knee.value = 18;
                compressor.ratio.value = 4;
                compressor.attack.value = 0.01;
                compressor.release.value = 0.25;

                this.ambientGain.gain.value = this._ducked ? 0.05 : this._baseAmbientGain;
                this.sfxGain.gain.value = 0.85;
                this.masterGain.gain.value = this.muted ? 0.0001 : this.volume;

                this.ambientGain.connect(compressor);
                this.sfxGain.connect(compressor);
                compressor.connect(this.masterGain);
                this.masterGain.connect(this.ctx.destination);

                this.noiseBuffer = this._createNoiseBuffer(2.0);
                this.initialized = true;
            } catch {
                return false;
            }
        }

        if (this.ctx.state === 'suspended') {
            this.ctx.resume().catch(() => {});
        }

        if (!this.ambientStarted && !this.muted) {
            this._startAmbient();
        }
        return true;
    }

    _createNoiseBuffer(durationSec) {
        const sr = this.ctx.sampleRate;
        const length = Math.floor(sr * durationSec);
        const buffer = this.ctx.createBuffer(1, length, sr);
        const data = buffer.getChannelData(0);
        // Pink-ish noise via simple Paul Kellet filter approximation for warmer space whoosh
        let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
        for (let i = 0; i < length; i++) {
            const white = Math.random() * 2 - 1;
            b0 = 0.99886 * b0 + white * 0.0555179;
            b1 = 0.99332 * b1 + white * 0.0750759;
            b2 = 0.96900 * b2 + white * 0.1538520;
            b3 = 0.86650 * b3 + white * 0.3104856;
            b4 = 0.55000 * b4 + white * 0.5329522;
            b5 = -0.7616 * b5 - white * 0.0168980;
            data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.08;
            b6 = white * 0.115926;
        }
        return buffer;
    }

    _startAmbient() {
        if (!this.ctx || this.ambientStarted) return;
        this.ambientStarted = true;
        const now = this.ctx.currentTime;

        // Main breathing low-pass filter for the space drone
        const droneFilter = this.ctx.createBiquadFilter();
        droneFilter.type = 'lowpass';
        droneFilter.frequency.setValueAtTime(280, now);
        droneFilter.Q.value = 1.8;
        this.droneFilter = droneFilter;

        // LFO slowly breathing the filter cutoff (period ~18 seconds)
        const filterLfo = this.ctx.createOscillator();
        const filterLfoGain = this.ctx.createGain();
        filterLfo.type = 'sine';
        filterLfo.frequency.value = 0.055;
        filterLfoGain.gain.value = 170;
        filterLfo.connect(filterLfoGain);
        filterLfoGain.connect(droneFilter.frequency);
        filterLfo.start(now);

        // Subtle space shimmer delay
        const delay = this.ctx.createDelay(1.2);
        delay.delayTime.value = 0.42;
        const delayFeedback = this.ctx.createGain();
        delayFeedback.gain.value = 0.32;
        const delayFilter = this.ctx.createBiquadFilter();
        delayFilter.type = 'lowpass';
        delayFilter.frequency.value = 1200;

        droneFilter.connect(this.ambientGain);
        droneFilter.connect(delay);
        delay.connect(delayFilter);
        delayFilter.connect(delayFeedback);
        delayFeedback.connect(delay);
        delayFilter.connect(this.ambientGain);

        // Multi-layered cosmic drone oscillators (A1 = 55Hz, E2 = 82.41Hz, A2 = 110Hz, C#3/B2 airy pad)
        const layers = [
            { freq: 55.0, type: 'sine', gain: 0.36, detune: 0 },
            { freq: 82.41, type: 'triangle', gain: 0.14, detune: -4 },
            { freq: 110.0, type: 'sine', gain: 0.16, detune: 5 },
            { freq: 164.81, type: 'sine', gain: 0.07, detune: -7 },
            { freq: 220.0, type: 'triangle', gain: 0.035, detune: 9 }
        ];

        // Fade in ambient smoothly over 3.5 seconds
        const droneBus = this.ctx.createGain();
        droneBus.gain.setValueAtTime(0.0001, now);
        droneBus.gain.exponentialRampToValueAtTime(0.85, now + 3.5);
        droneBus.connect(droneFilter);

        this.droneOscs = [];
        layers.forEach((layer) => {
            const osc = this.ctx.createOscillator();
            const g = this.ctx.createGain();
            osc.type = layer.type;
            osc.frequency.value = layer.freq;
            osc.detune.value = layer.detune;
            g.gain.value = layer.gain;
            osc.connect(g);
            g.connect(droneBus);
            osc.start(now);
            this.ambientNodes.push(osc, g);
            this.droneOscs.push({ osc, baseDetune: layer.detune });
        });

        this.ambientNodes.push(filterLfo, filterLfoGain, droneFilter, droneBus, delay, delayFeedback, delayFilter);

        // Setup warm felt-piano / Rhodes bus with delicate tape delay & soft hall reverb
        this._setupFeltPianoBus();

        // Schedule rare crystalline overtones
        this._scheduleCrystallineOvertone();

        // Schedule gentle C418-inspired felt-piano phrases & warm chords
        this._scheduleFeltPianoPhrase(true);
    }

    _createSoftReverbImpulse(durationSec = 2.7, decay = 2.6) {
        const sr = this.ctx.sampleRate;
        const length = Math.floor(sr * durationSec);
        const impulse = this.ctx.createBuffer(2, length, sr);
        for (let ch = 0; ch < 2; ch++) {
            const data = impulse.getChannelData(ch);
            let lp = 0;
            for (let i = 0; i < length; i++) {
                const env = Math.pow(1 - i / length, decay);
                const white = (Math.random() * 2 - 1);
                // Gentle one-pole lowpass so the reverb tail is velvety, never harsh
                lp = lp * 0.84 + white * 0.16;
                data[i] = lp * env * 0.48;
            }
        }
        return impulse;
    }

    _setupFeltPianoBus() {
        if (!this.ctx || !this.ambientGain || this.pianoBus) return;
        const pianoBus = this.ctx.createGain();
        pianoBus.gain.value = 0.88;

        // Dry path
        const dryGain = this.ctx.createGain();
        dryGain.gain.value = 0.78;
        pianoBus.connect(dryGain);
        dryGain.connect(this.ambientGain);

        // Warm tape-like stereo echo
        const pDelay = this.ctx.createDelay(1.5);
        pDelay.delayTime.value = 0.56;
        const pDelayFilter = this.ctx.createBiquadFilter();
        pDelayFilter.type = 'lowpass';
        pDelayFilter.frequency.value = 960;
        const pDelayFeedback = this.ctx.createGain();
        pDelayFeedback.gain.value = 0.28;
        const pDelayWet = this.ctx.createGain();
        pDelayWet.gain.value = 0.34;

        pianoBus.connect(pDelay);
        pDelay.connect(pDelayFilter);
        pDelayFilter.connect(pDelayFeedback);
        pDelayFeedback.connect(pDelay);
        pDelayFilter.connect(pDelayWet);
        pDelayWet.connect(this.ambientGain);

        this.ambientNodes.push(pianoBus, dryGain, pDelay, pDelayFilter, pDelayFeedback, pDelayWet);

        // Soft algorithmic hall reverb (graceful fallback if Convolver unavailable)
        try {
            const convolver = this.ctx.createConvolver();
            convolver.buffer = this._createSoftReverbImpulse(2.8, 2.7);
            const revWet = this.ctx.createGain();
            revWet.gain.value = 0.42;
            pianoBus.connect(convolver);
            convolver.connect(revWet);
            revWet.connect(this.ambientGain);
            this.ambientNodes.push(convolver, revWet);
        } catch {
            // Delay path alone is already lush and safe
        }

        this.pianoBus = pianoBus;
    }

    _scheduleFeltPianoPhrase(initial = false) {
        if (this.pianoTimer) clearTimeout(this.pianoTimer);
        // Generous breathing space between phrases so the music stays serene and never fatigues
        const delayMs = initial
            ? 3800 + Math.random() * 2400
            : 9000 + Math.random() * 8500;

        this.pianoTimer = setTimeout(() => {
            if (!this.muted && this.ctx && this.ctx.state === 'running' && document.visibilityState !== 'hidden') {
                this._playC418Phrase();
            }
            this._scheduleFeltPianoPhrase(false);
        }, delayMs);
    }

    _playC418Phrase() {
        if (!this.ctx || !this.pianoBus) return;
        const roll = Math.random();

        if (roll < 0.42) {
            // 1. Gentle nostalgic 3-4 note felt-piano motif with slow human rubato
            let motifIdx = Math.floor(Math.random() * C418_MOTIFS.length);
            if (motifIdx === this._lastMotifIdx) motifIdx = (motifIdx + 1) % C418_MOTIFS.length;
            this._lastMotifIdx = motifIdx;
            const motif = C418_MOTIFS[motifIdx];

            let offsetSec = 0;
            motif.forEach((scaleIdx, step) => {
                const freq = FELT_PIANO_SCALE[scaleIdx % FELT_PIANO_SCALE.length];
                const vel = 0.085 + Math.random() * 0.035 - step * 0.006;
                const dur = 4.2 + Math.random() * 1.6;
                this._playFeltPianoNote(freq, { velocity: Math.max(0.055, vel), duration: dur, delaySec: offsetSec });
                offsetSec += 1.05 + Math.random() * 0.85;
            });
        } else if (roll < 0.80) {
            // 2. Warm rolled C418 chord (Subwoofer Lullaby / Sweden style)
            let chordIdx = Math.floor(Math.random() * C418_CHORDS.length);
            if (chordIdx === this._lastChordIdx) chordIdx = (chordIdx + 1) % C418_CHORDS.length;
            this._lastChordIdx = chordIdx;
            const chord = C418_CHORDS[chordIdx];

            chord.forEach((freq, idx) => {
                const arpeggioDelay = idx * (0.14 + Math.random() * 0.07);
                const vel = (idx === 0 ? 0.082 : 0.064) + Math.random() * 0.018;
                this._playFeltPianoNote(freq, {
                    velocity: vel,
                    duration: 5.4 + Math.random() * 1.4,
                    delaySec: arpeggioDelay
                });
            });

            // Optional lingering single upper melody note after the chord blooms
            if (Math.random() > 0.35) {
                const highNote = FELT_PIANO_SCALE[6 + Math.floor(Math.random() * 6)];
                this._playFeltPianoNote(highNote, {
                    velocity: 0.075,
                    duration: 5.0,
                    delaySec: 1.7 + Math.random() * 0.9
                });
            }
        } else {
            // 3. Solitary reflective felt note with long nostalgic tail
            const note = FELT_PIANO_SCALE[Math.floor(Math.random() * FELT_PIANO_SCALE.length)];
            this._playFeltPianoNote(note, {
                velocity: 0.092,
                duration: 6.0,
                delaySec: 0
            });
        }
    }

    _playFeltPianoNote(freq, opts = {}) {
        const destBus = opts.dest || this.pianoBus || this.sfxGain;
        if (!this.ctx || !destBus || !Number.isFinite(freq)) return;
        const now = this.ctx.currentTime + (opts.delaySec || 0);
        const duration = opts.duration || 4.8;
        const velocity = opts.velocity || 0.085;

        // Layer 1: Fundamental warm sine (body)
        const oscMain = this.ctx.createOscillator();
        oscMain.type = 'sine';
        oscMain.frequency.setValueAtTime(freq, now);

        // Layer 2: Slightly detuned soft triangle (warm Rhodes / felt body)
        const oscWarm = this.ctx.createOscillator();
        oscWarm.type = 'triangle';
        oscWarm.frequency.setValueAtTime(freq, now);
        oscWarm.detune.setValueAtTime(-3.5 + (Math.random() * 2 - 1), now);
        const warmGain = this.ctx.createGain();
        warmGain.gain.value = 0.24;

        // Layer 3: Soft 2nd harmonic decaying faster (felt hammer warmth)
        const oscHarm2 = this.ctx.createOscillator();
        oscHarm2.type = 'sine';
        oscHarm2.frequency.setValueAtTime(freq * 2.001, now);
        const harm2Env = this.ctx.createGain();
        harm2Env.gain.setValueAtTime(0.0001, now);
        harm2Env.gain.linearRampToValueAtTime(0.18, now + 0.025);
        harm2Env.gain.exponentialRampToValueAtTime(0.0001, now + Math.min(1.6, duration * 0.4));

        // Layer 4: Subtle 3rd harmonic transient (muffled felt touch)
        const oscHarm3 = this.ctx.createOscillator();
        oscHarm3.type = 'sine';
        oscHarm3.frequency.setValueAtTime(freq * 3.0, now);
        const harm3Env = this.ctx.createGain();
        harm3Env.gain.setValueAtTime(0.0001, now);
        harm3Env.gain.linearRampToValueAtTime(0.038, now + 0.018);
        harm3Env.gain.exponentialRampToValueAtTime(0.0001, now + 0.42);

        // Warm low-pass filter sweeping gently down during decay (signature felt-piano softness)
        const toneFilter = this.ctx.createBiquadFilter();
        toneFilter.type = 'lowpass';
        toneFilter.Q.value = 0.65;
        const startCutoff = Math.min(1800, Math.max(780, freq * 3.2));
        toneFilter.frequency.setValueAtTime(startCutoff, now);
        toneFilter.frequency.exponentialRampToValueAtTime(340, now + duration * 0.85);

        // Amplitude envelope: soft felt attack, natural long release
        const env = this.ctx.createGain();
        const attack = 0.026 + Math.random() * 0.014;
        env.gain.setValueAtTime(0.0001, now);
        env.gain.linearRampToValueAtTime(velocity, now + attack);
        env.gain.exponentialRampToValueAtTime(velocity * 0.42, now + Math.min(0.85, duration * 0.22));
        env.gain.exponentialRampToValueAtTime(0.0001, now + duration);

        oscMain.connect(toneFilter);
        oscWarm.connect(warmGain);
        warmGain.connect(toneFilter);
        oscHarm2.connect(harm2Env);
        harm2Env.connect(toneFilter);
        oscHarm3.connect(harm3Env);
        harm3Env.connect(toneFilter);
        toneFilter.connect(env);

        // Natural piano stereo spread (lower notes slightly left, higher notes slightly right)
        const panner = this.ctx.createStereoPanner ? this.ctx.createStereoPanner() : null;
        if (panner) {
            const pitchNorm = Math.max(-1, Math.min(1, (Math.log2(freq / 330) / 1.6)));
            const panVal = typeof opts.pan === 'number'
                ? opts.pan
                : Math.max(-0.55, Math.min(0.55, pitchNorm * 0.42 + (Math.random() * 0.16 - 0.08)));
            panner.pan.setValueAtTime(panVal, now);
            env.connect(panner);
            panner.connect(destBus);
        } else {
            env.connect(destBus);
        }

        const stopAt = now + duration + 0.12;
        oscMain.start(now);
        oscWarm.start(now);
        oscHarm2.start(now);
        oscHarm3.start(now);
        oscMain.stop(stopAt);
        oscWarm.stop(stopAt);
        oscHarm2.stop(stopAt);
        oscHarm3.stop(stopAt);
    }

    _scheduleCrystallineOvertone() {
        if (this.chimeTimer) clearTimeout(this.chimeTimer);
        const delayMs = 9500 + Math.random() * 11500;
        this.chimeTimer = setTimeout(() => {
            if (!this.muted && this.ctx && this.ctx.state === 'running' && document.visibilityState !== 'hidden') {
                this._playCrystallineOvertone();
            }
            this._scheduleCrystallineOvertone();
        }, delayMs);
    }

    _playCrystallineOvertone() {
        if (!this.ctx || !this.ambientGain) return;
        const now = this.ctx.currentTime;
        const freq = COSMIC_CHIME_NOTES[Math.floor(Math.random() * COSMIC_CHIME_NOTES.length)];

        const osc = this.ctx.createOscillator();
        const harmonic = this.ctx.createOscillator();
        const env = this.ctx.createGain();
        const panner = this.ctx.createStereoPanner ? this.ctx.createStereoPanner() : null;

        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now);
        harmonic.type = 'sine';
        harmonic.frequency.setValueAtTime(freq * 2.002, now);

        const harmGain = this.ctx.createGain();
        harmGain.gain.value = 0.18;

        env.gain.setValueAtTime(0.0001, now);
        env.gain.linearRampToValueAtTime(0.075, now + 0.65);
        env.gain.exponentialRampToValueAtTime(0.0001, now + 5.2);

        osc.connect(env);
        harmonic.connect(harmGain);
        harmGain.connect(env);

        if (panner) {
            panner.pan.value = (Math.random() * 1.4) - 0.7;
            env.connect(panner);
            panner.connect(this.ambientGain);
        } else {
            env.connect(this.ambientGain);
        }

        osc.start(now);
        harmonic.start(now);
        osc.stop(now + 5.4);
        harmonic.stop(now + 5.4);
    }

    setMuted(muted) {
        this.muted = Boolean(muted);
        this._saveState();

        if (!this.muted) {
            this.unlock();
        }
        if (this.ctx && this.masterGain) {
            const now = this.ctx.currentTime;
            this.masterGain.gain.cancelScheduledValues(now);
            this.masterGain.gain.setTargetAtTime(this.muted ? 0.0001 : this.volume, now, 0.06);
        }
        this._notify();
        return this.muted;
    }

    toggleMute() {
        const next = !this.muted;
        this.setMuted(next);
        if (!next) {
            this.play('toggle');
        }
        return next;
    }

    setVolume(val) {
        this.volume = Math.max(0, Math.min(1, Number(val) || 0));
        this._saveState();
        if (this.ctx && this.masterGain && !this.muted) {
            this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.05);
        }
        this._notify();
    }

    /**
     * Smoothly lowers C418 ambient while a voice memory is playing or recording,
     * and restores it gently afterwards.
     */
    setDucking(active) {
        this._ducked = Boolean(active);
        if (this.ctx && this.ambientGain) {
            const now = this.ctx.currentTime;
            const target = this._ducked ? 0.045 : this._baseAmbientGain;
            this.ambientGain.gain.cancelScheduledValues(now);
            this.ambientGain.gain.setTargetAtTime(target, now, this._ducked ? 0.18 : 0.35);
        }
    }

    /**
     * Returns a MediaStream of the master bus so WebM video export can mux live C418 ambient.
     */
    getAudioStream() {
        try {
            if (!this.ctx || !this.masterGain || typeof this.ctx.createMediaStreamDestination !== 'function') {
                return null;
            }
            if (!this._streamDest) {
                this._streamDest = this.ctx.createMediaStreamDestination();
                this.masterGain.connect(this._streamDest);
            }
            return this._streamDest.stream || null;
        } catch {
            return null;
        }
    }

    /**
     * Play a procedural SFX by name.
     * Supported: click, tab, toggle, modalOpen, modalClose, starBorn, portal, comet, whoosh, photo, wish, toast
     */
    play(type = 'click', opts = {}) {
        if (this.muted) return;
        if (!this.ctx) {
            // Only create/resume if called inside a user gesture
            this.unlock();
        }
        if (!this.ctx || this.ctx.state !== 'running') return;

        switch (type) {
            case 'click':
                this._sfxClick(680, 0.055, 0.14);
                break;
            case 'tab':
                this._sfxClick(860, 0.065, 0.13);
                break;
            case 'toggle':
                this._sfxClick(1040, 0.05, 0.15);
                break;
            case 'open':
            case 'modalOpen':
                this._sfxModal(true);
                break;
            case 'close':
            case 'modalClose':
                this._sfxModal(false);
                break;
            case 'star':
            case 'ignite':
            case 'starBorn':
                this._sfxStarBorn();
                break;
            case 'portal':
            case 'portalOpen':
                this._sfxPortal();
                break;
            case 'comet':
                this._sfxComet();
                break;
            case 'wish':
                this._sfxWish();
                break;
            case 'fly':
            case 'camera':
            case 'whoosh':
                this._sfxWhoosh(opts.duration || 0.72);
                break;
            case 'photo':
            case 'shutter':
                this._sfxPhoto();
                break;
            case 'toast':
            case 'notify':
                this._sfxToast();
                break;
            case 'gargantuaRelease':
            case 'blackhole':
                this._sfxGargantuaRelease();
                break;
            default:
                this._sfxClick(720, 0.05, 0.12);
        }
    }

    _sfxClick(freq, duration, peakGain) {
        const now = this.ctx.currentTime;
        const osc = this.ctx.createOscillator();
        const env = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.58, now + duration);

        env.gain.setValueAtTime(0.0001, now);
        env.gain.linearRampToValueAtTime(peakGain, now + 0.006);
        env.gain.exponentialRampToValueAtTime(0.0001, now + duration);

        osc.connect(env);
        env.connect(this.sfxGain);
        osc.start(now);
        osc.stop(now + duration + 0.02);
    }

    _sfxModal(opening) {
        const now = this.ctx.currentTime;
        const notes = opening ? [392.0, 587.33] : [523.25, 349.23];
        notes.forEach((f, idx) => {
            const t = now + idx * 0.055;
            const osc = this.ctx.createOscillator();
            const env = this.ctx.createGain();
            osc.type = 'triangle';
            osc.frequency.setValueAtTime(f, t);
            osc.frequency.exponentialRampToValueAtTime(opening ? f * 1.04 : f * 0.95, t + 0.22);

            env.gain.setValueAtTime(0.0001, t);
            env.gain.linearRampToValueAtTime(0.11, t + 0.018);
            env.gain.exponentialRampToValueAtTime(0.0001, t + 0.26);

            osc.connect(env);
            env.connect(this.sfxGain);
            osc.start(t);
            osc.stop(t + 0.28);
        });
    }

    _sfxStarBorn() {
        const now = this.ctx.currentTime;
        STAR_CHORD_NOTES.forEach((freq, i) => {
            const t = now + i * 0.065;
            const osc = this.ctx.createOscillator();
            const overtone = this.ctx.createOscillator();
            const env = this.ctx.createGain();

            osc.type = 'sine';
            osc.frequency.setValueAtTime(freq, t);
            overtone.type = 'triangle';
            overtone.frequency.setValueAtTime(freq * 2, t);

            const overGain = this.ctx.createGain();
            overGain.gain.value = 0.16;

            env.gain.setValueAtTime(0.0001, t);
            env.gain.linearRampToValueAtTime(0.12, t + 0.04);
            env.gain.exponentialRampToValueAtTime(0.0001, t + 1.85);

            osc.connect(env);
            overtone.connect(overGain);
            overGain.connect(env);
            env.connect(this.sfxGain);

            osc.start(t);
            overtone.start(t);
            osc.stop(t + 1.95);
            overtone.stop(t + 1.95);
        });
    }

    _sfxPortal() {
        const now = this.ctx.currentTime;
        // Mystical resonant sweep
        const osc1 = this.ctx.createOscillator();
        const osc2 = this.ctx.createOscillator();
        const filter = this.ctx.createBiquadFilter();
        const env = this.ctx.createGain();

        osc1.type = 'sawtooth';
        osc2.type = 'sine';
        osc1.frequency.setValueAtTime(146.83, now); // D3
        osc1.frequency.exponentialRampToValueAtTime(293.66, now + 0.85);
        osc2.frequency.setValueAtTime(220.0, now);  // A3
        osc2.frequency.exponentialRampToValueAtTime(440.0, now + 0.85);

        filter.type = 'bandpass';
        filter.Q.value = 5.5;
        filter.frequency.setValueAtTime(260, now);
        filter.frequency.exponentialRampToValueAtTime(2200, now + 0.7);
        filter.frequency.exponentialRampToValueAtTime(620, now + 1.45);

        env.gain.setValueAtTime(0.0001, now);
        env.gain.linearRampToValueAtTime(0.18, now + 0.2);
        env.gain.exponentialRampToValueAtTime(0.0001, now + 1.55);

        osc1.connect(filter);
        osc2.connect(filter);
        filter.connect(env);
        env.connect(this.sfxGain);

        osc1.start(now);
        osc2.start(now);
        osc1.stop(now + 1.6);
        osc2.stop(now + 1.6);
    }

    _sfxComet() {
        const now = this.ctx.currentTime;
        const sparkleNotes = [1174.66, 987.77, 880.0, 1318.51, 1567.98];
        sparkleNotes.forEach((f, i) => {
            const t = now + i * 0.055;
            const osc = this.ctx.createOscillator();
            const env = this.ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(f, t);
            osc.frequency.exponentialRampToValueAtTime(f * 1.06, t + 0.35);

            env.gain.setValueAtTime(0.0001, t);
            env.gain.linearRampToValueAtTime(0.1, t + 0.015);
            env.gain.exponentialRampToValueAtTime(0.0001, t + 0.55);

            osc.connect(env);
            env.connect(this.sfxGain);
            osc.start(t);
            osc.stop(t + 0.6);
        });
    }

    _sfxWish() {
        const now = this.ctx.currentTime;
        const notes = [523.25, 659.25, 783.99, 1046.5, 1318.51];
        notes.forEach((f, i) => {
            const t = now + i * 0.07;
            const osc = this.ctx.createOscillator();
            const env = this.ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(f, t);

            env.gain.setValueAtTime(0.0001, t);
            env.gain.linearRampToValueAtTime(0.11, t + 0.02);
            env.gain.exponentialRampToValueAtTime(0.0001, t + 1.1);

            osc.connect(env);
            env.connect(this.sfxGain);
            osc.start(t);
            osc.stop(t + 1.15);
        });
    }

    _sfxWhoosh(duration = 0.72) {
        if (!this.noiseBuffer) return;
        const now = this.ctx.currentTime;
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuffer;

        const filter = this.ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.Q.value = 1.6;
        filter.frequency.setValueAtTime(220, now);
        filter.frequency.exponentialRampToValueAtTime(1450, now + duration * 0.42);
        filter.frequency.exponentialRampToValueAtTime(190, now + duration);

        const env = this.ctx.createGain();
        env.gain.setValueAtTime(0.0001, now);
        env.gain.linearRampToValueAtTime(0.26, now + duration * 0.35);
        env.gain.exponentialRampToValueAtTime(0.0001, now + duration);

        src.connect(filter);
        filter.connect(env);
        env.connect(this.sfxGain);
        src.start(now);
        src.stop(now + duration + 0.05);
    }

    _sfxPhoto() {
        const now = this.ctx.currentTime;
        // Crisp mechanical shutter click + soft crystalline confirm
        if (this.noiseBuffer) {
            const src = this.ctx.createBufferSource();
            src.buffer = this.noiseBuffer;
            const hp = this.ctx.createBiquadFilter();
            hp.type = 'highpass';
            hp.frequency.value = 1800;
            const env = this.ctx.createGain();
            env.gain.setValueAtTime(0.0001, now);
            env.gain.linearRampToValueAtTime(0.28, now + 0.005);
            env.gain.exponentialRampToValueAtTime(0.0001, now + 0.07);
            src.connect(hp);
            hp.connect(env);
            env.connect(this.sfxGain);
            src.start(now);
            src.stop(now + 0.08);
        }
        this._sfxClick(1318.51, 0.24, 0.11);
    }

    _sfxToast() {
        const now = this.ctx.currentTime;
        [783.99, 1046.5].forEach((f, idx) => {
            const t = now + idx * 0.08;
            const osc = this.ctx.createOscillator();
            const env = this.ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(f, t);
            env.gain.setValueAtTime(0.0001, t);
            env.gain.linearRampToValueAtTime(0.09, t + 0.015);
            env.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
            osc.connect(env);
            env.connect(this.sfxGain);
            osc.start(t);
            osc.stop(t + 0.35);
        });
    }

    _sfxGargantuaRelease() {
        const now = this.ctx.currentTime;
        // 1. Deep sub-bass gravity swell with redshifted downward pitch glide
        const subOsc = this.ctx.createOscillator();
        const subFilter = this.ctx.createBiquadFilter();
        const subEnv = this.ctx.createGain();
        subOsc.type = 'sine';
        subOsc.frequency.setValueAtTime(72, now);
        subOsc.frequency.exponentialRampToValueAtTime(28, now + 2.5);
        subFilter.type = 'lowpass';
        subFilter.frequency.setValueAtTime(190, now);
        subFilter.frequency.exponentialRampToValueAtTime(65, now + 2.5);
        subEnv.gain.setValueAtTime(0.0001, now);
        subEnv.gain.linearRampToValueAtTime(0.28, now + 0.35);
        subEnv.gain.exponentialRampToValueAtTime(0.0001, now + 2.65);
        subOsc.connect(subFilter);
        subFilter.connect(subEnv);
        subEnv.connect(this.sfxGain);
        subOsc.start(now);
        subOsc.stop(now + 2.75);

        // 2. Redshifted disappearing crystalline spark (440Hz -> 165Hz)
        const sparkOsc = this.ctx.createOscillator();
        const sparkFilter = this.ctx.createBiquadFilter();
        const sparkEnv = this.ctx.createGain();
        sparkOsc.type = 'triangle';
        sparkOsc.frequency.setValueAtTime(440, now + 0.08);
        sparkOsc.frequency.exponentialRampToValueAtTime(164.81, now + 2.2);
        sparkFilter.type = 'lowpass';
        sparkFilter.frequency.setValueAtTime(1600, now + 0.08);
        sparkFilter.frequency.exponentialRampToValueAtTime(240, now + 2.2);
        sparkEnv.gain.setValueAtTime(0.0001, now + 0.08);
        sparkEnv.gain.linearRampToValueAtTime(0.11, now + 0.25);
        sparkEnv.gain.exponentialRampToValueAtTime(0.0001, now + 2.35);
        sparkOsc.connect(sparkFilter);
        sparkFilter.connect(sparkEnv);
        sparkEnv.connect(this.sfxGain);
        sparkOsc.start(now + 0.08);
        sparkOsc.stop(now + 2.45);

        // 3. Soft vacuum inhale whoosh
        if (this.noiseBuffer) {
            const src = this.ctx.createBufferSource();
            src.buffer = this.noiseBuffer;
            const lp = this.ctx.createBiquadFilter();
            lp.type = 'lowpass';
            lp.frequency.setValueAtTime(720, now);
            lp.frequency.exponentialRampToValueAtTime(110, now + 2.0);
            const env = this.ctx.createGain();
            env.gain.setValueAtTime(0.0001, now);
            env.gain.linearRampToValueAtTime(0.16, now + 0.65);
            env.gain.exponentialRampToValueAtTime(0.0001, now + 2.1);
            src.connect(lp);
            lp.connect(env);
            env.connect(this.sfxGain);
            src.start(now);
            src.stop(now + 2.15);
        }
    }

    /**
     * Plays a unique C418-Lydian felt-piano melody derived from a constellation's stars.
     */
    playConstellationMelody(stars = []) {
        if (this.muted) return false;
        if (!this.ctx) this.unlock();
        if (!this.ctx || this.ctx.state !== 'running') return false;

        const list = Array.isArray(stars) ? stars.filter(Boolean) : [];
        const maxNotes = Math.min(8, Math.max(3, list.length || 4));
        const dest = this.pianoBus || this.sfxGain;

        let offsetSec = 0.05;
        for (let i = 0; i < maxNotes; i++) {
            const s = list[i];
            let seed = i * 7 + 3;
            if (s) {
                const sx = Number.isFinite(s.x) ? s.x : 0;
                const sy = Number.isFinite(s.y) ? s.y : 0;
                const ts = s.date ? Date.parse(s.date) : (s.createdAt || 0);
                seed = Math.abs(Math.round(sx * 0.13 + sy * 0.17 + (Number.isFinite(ts) ? (ts / 86400000) : 0) + i * 3));
            }
            const noteIdx = seed % FELT_PIANO_SCALE.length;
            const freq = FELT_PIANO_SCALE[noteIdx];
            const vel = 0.105 - i * 0.004;
            this._playFeltPianoNote(freq, {
                velocity: Math.max(0.065, vel),
                duration: 3.8 + (i === maxNotes - 1 ? 1.8 : 0),
                delaySec: offsetSec,
                dest
            });
            offsetSec += 0.52 + (seed % 3) * 0.14;
        }
        return true;
    }

    /**
     * Spatial "Music of the Spheres" updater called from 3D render loop.
     * Adds Pulsar radio pulse, Gargantua acoustic redshift, and Voyager beacon without disturbing the C418 ambient.
     */
    updateSpatialAudio(params = {}) {
        if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
        const nowMs = typeof params.time === 'number' ? params.time : performance.now();
        if (nowMs - this._lastSpatialCheck < 100) return;
        this._lastSpatialCheck = nowMs;

        const cam = params.cameraPos;
        if (!cam) return;

        // 1. Gargantua Black Hole: acoustic gravitational redshift (lowpass + gentle pitch dip)
        let targetRedshift = 0;
        if (params.blackHolePos) {
            const b = params.blackHolePos;
            const bhDist = Math.hypot(cam.x - b.x, cam.y - b.y, cam.z - b.z);
            if (bhDist < 580) {
                targetRedshift = Math.max(0, Math.min(1, 1 - (bhDist - 120) / 460));
            }
        }
        if (Math.abs(targetRedshift - this._currentRedshift) > 0.015) {
            this._currentRedshift += (targetRedshift - this._currentRedshift) * 0.18;
            const t = this.ctx.currentTime;
            if (this.droneFilter) {
                const targetCutoff = 280 - this._currentRedshift * 155; // 280Hz -> 125Hz
                this.droneFilter.frequency.setTargetAtTime(targetCutoff, t, 0.25);
            }
            if (this.droneOscs && this.droneOscs.length) {
                const pitchDipCents = -42 * this._currentRedshift;
                for (let i = 0; i < this.droneOscs.length; i++) {
                    const item = this.droneOscs[i];
                    item.osc.detune.setTargetAtTime(item.baseDetune + pitchDipCents, t, 0.25);
                }
            }
        }

        // 2. Pulsar PSR-Vela: soft rhythmic radio lighthouse pulse when nearby
        if (params.pulsarPos) {
            const p = params.pulsarPos;
            const pDist = Math.hypot(cam.x - p.x, cam.y - p.y, cam.z - p.z);
            if (pDist < 540 && (nowMs - this._lastPulsarPulse) >= 1150) {
                this._lastPulsarPulse = nowMs;
                const prox = Math.max(0.08, Math.min(1, 1 - pDist / 540));
                this._playSpatialPulsarPulse(prox);
            }
        }

        // 3. Voyager Probe: soft radio direction-finding beacon (stronger in 1st person)
        if (params.voyagerPos) {
            const v = params.voyagerPos;
            const vDist = Math.hypot(cam.x - v.x, cam.y - v.y, cam.z - v.z);
            const maxRange = params.firstPersonMode ? 880 : 340;
            if (vDist < maxRange) {
                const prox = Math.max(0.06, Math.min(1, 1 - vDist / maxRange));
                const intervalMs = 1950 - prox * 1280; // 1.95s far -> 0.67s very close
                if (nowMs - this._lastVoyagerPing >= intervalMs) {
                    this._lastVoyagerPing = nowMs;
                    this._playVoyagerPing(prox);
                }
            }
        }
    }

    _playSpatialPulsarPulse(proximity) {
        if (!this.ctx || !this.ambientGain) return;
        const now = this.ctx.currentTime;
        const osc = this.ctx.createOscillator();
        const over = this.ctx.createOscillator();
        const bp = this.ctx.createBiquadFilter();
        const env = this.ctx.createGain();

        osc.type = 'sine';
        osc.frequency.setValueAtTime(587.33, now); // D5
        over.type = 'triangle';
        over.frequency.setValueAtTime(1174.66, now);

        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(920, now);
        bp.Q.value = 3.2;

        const peak = 0.02 + proximity * 0.065;
        env.gain.setValueAtTime(0.0001, now);
        env.gain.linearRampToValueAtTime(peak, now + 0.02);
        env.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);

        osc.connect(bp);
        over.connect(bp);
        bp.connect(env);
        env.connect(this.ambientGain);

        osc.start(now);
        over.start(now);
        osc.stop(now + 0.38);
        over.stop(now + 0.38);
    }

    _playVoyagerPing(proximity) {
        if (!this.ctx || !this.ambientGain) return;
        const now = this.ctx.currentTime;
        // Nostalgic two-tone telemetry beacon (E5 -> F#5)
        const freqs = [659.25, 739.99];
        const peak = 0.022 + proximity * 0.075;
        freqs.forEach((f, idx) => {
            const t = now + idx * 0.13;
            const osc = this.ctx.createOscillator();
            const env = this.ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(f, t);
            env.gain.setValueAtTime(0.0001, t);
            env.gain.linearRampToValueAtTime(peak, t + 0.015);
            env.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
            osc.connect(env);
            env.connect(this.ambientGain);
            osc.start(t);
            osc.stop(t + 0.28);
        });
    }
}

export const soundEngine = new CosmicSoundEngine();
export default soundEngine;
