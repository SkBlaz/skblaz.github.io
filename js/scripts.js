// Black hole background (WebGL2) using trimmed Blackhole shaders/assets
// --------------------------------------------------------------------

(function startBlackHole() {
    const canvas = document.getElementById("myCanvas");
    if (!canvas) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

    if (reducedMotion.matches) {
        reducedMotion.addEventListener("change", startBlackHole, { once: true });
        return;
    }

    function showUnavailable() {
        document.body.classList.add("bh-static", "bh-show-still");
    }

    const gl = canvas.getContext("webgl2", {
        antialias: false,
        alpha: false,
        premultipliedAlpha: false,
        preserveDrawingBuffer: false,
        powerPreference: "high-performance"
    });

    if (!gl) {
        showUnavailable();
        return;
    }

    const MAX_DPR = 1.0;
    const lowEndDevice = ((navigator.hardwareConcurrency || 8) <= 4) || ((navigator.deviceMemory || 8) <= 4);
    const detailSlider = document.getElementById("detailSlider");
    const detailValue = document.getElementById("detailValue");
    const DETAIL_STEP = 0.01;
    const DETAIL_LEVELS = Array.from({ length: 101 }, (_, i) => i / 100);
    const DETAIL_APPLY_DEBOUNCE_MS = 120;
    const LOW_DETAIL_PROFILE = {
        baseRenderScale: lowEndDevice ? 0.52 : 0.62,
        minRenderScale: lowEndDevice ? 0.30 : 0.35,
        maxRenderScale: lowEndDevice ? 0.72 : 0.8,
        frameCheckMs: 700,
        perfDropThreshold: 1.08,
        perfRiseThreshold: 0.78,
        adiskNoiseLod: 1.0,
        shaderStepSize: 0.12,
        shaderTraceIterations: 168,
        shaderDiskSampleStride: 3
    };
    const HIGH_DETAIL_PROFILE = {
        baseRenderScale: 1.0,
        minRenderScale: 1.0,
        maxRenderScale: 1.0,
        frameCheckMs: 1400,
        perfDropThreshold: 1.25,
        perfRiseThreshold: 0.75,
        adiskNoiseLod: 2.0,
        shaderStepSize: 0.1,
        shaderTraceIterations: 220,
        shaderDiskSampleStride: 1
    };
    const preferGeodesics = new URLSearchParams(location.search).get("renderer") !== "legacy";
    const SCALE_STEP = 0.05;
    const START_PIXELS = lowEndDevice ? 480 * 270 : 720 * 405;

    const lerp = (a, b, t) => a + (b - a) * t;
    const lerpInt = (a, b, t) => Math.round(lerp(a, b, t));
    function createDetailProfile(level) {
        return {
            baseRenderScale: lerp(LOW_DETAIL_PROFILE.baseRenderScale, HIGH_DETAIL_PROFILE.baseRenderScale, level),
            minRenderScale: lerp(LOW_DETAIL_PROFILE.minRenderScale, HIGH_DETAIL_PROFILE.minRenderScale, level),
            maxRenderScale: lerp(LOW_DETAIL_PROFILE.maxRenderScale, HIGH_DETAIL_PROFILE.maxRenderScale, level),
            frameCheckMs: lerpInt(LOW_DETAIL_PROFILE.frameCheckMs, HIGH_DETAIL_PROFILE.frameCheckMs, level),
            perfDropThreshold: lerp(LOW_DETAIL_PROFILE.perfDropThreshold, HIGH_DETAIL_PROFILE.perfDropThreshold, level),
            perfRiseThreshold: lerp(LOW_DETAIL_PROFILE.perfRiseThreshold, HIGH_DETAIL_PROFILE.perfRiseThreshold, level),
            adiskNoiseLod: lerp(LOW_DETAIL_PROFILE.adiskNoiseLod, HIGH_DETAIL_PROFILE.adiskNoiseLod, level),
            shaderStepSize: lerp(LOW_DETAIL_PROFILE.shaderStepSize, HIGH_DETAIL_PROFILE.shaderStepSize, level),
            shaderTraceIterations: lerpInt(LOW_DETAIL_PROFILE.shaderTraceIterations, HIGH_DETAIL_PROFILE.shaderTraceIterations, level),
            shaderDiskSampleStride: lerpInt(LOW_DETAIL_PROFILE.shaderDiskSampleStride, HIGH_DETAIL_PROFILE.shaderDiskSampleStride, level)
        };
    }
    const DETAIL_PROFILES = DETAIL_LEVELS.map((level) => createDetailProfile(level));

    let detailLevel = DETAIL_LEVELS[0];
    let baseRenderScale = DETAIL_PROFILES[0].baseRenderScale;
    let minRenderScale = DETAIL_PROFILES[0].minRenderScale;
    let maxRenderScale = DETAIL_PROFILES[0].maxRenderScale;
    let frameCheckMs = DETAIL_PROFILES[0].frameCheckMs;
    let perfDropThreshold = DETAIL_PROFILES[0].perfDropThreshold;
    let perfRiseThreshold = DETAIL_PROFILES[0].perfRiseThreshold;
    let adiskNoiseLod = DETAIL_PROFILES[0].adiskNoiseLod;
    let shaderStepSize = DETAIL_PROFILES[0].shaderStepSize;
    let shaderTraceIterations = DETAIL_PROFILES[0].shaderTraceIterations;
    let shaderDiskSampleStride = DETAIL_PROFILES[0].shaderDiskSampleStride;

    let width = 0;
    let height = 0;
    let renderW = 0;
    let renderH = 0;
    let renderScale = baseRenderScale;

    let mainProgram = null;
    let toneProgram = null;
    let quad = null;
    let rafId = 0;
    let contextLost = false;
    let renderFailed = false;

    let texMain = null;
    let fboMain = null;

    let galaxyTex = null;
    let colorTex = null;
    let orbitTex = null;

    const uniformCache = new WeakMap();
    const uniformValueCache = new WeakMap();
    let onDetailProfileChanged = null;
    let detailApplyTimer = 0;

    const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

    function normalizeDetailLevel(rawValue) {
        const numeric = Number(rawValue);
        if (!Number.isFinite(numeric)) return 0;
        const clamped = clamp(numeric, 0, 1);
        return Number((Math.round(clamped / DETAIL_STEP) * DETAIL_STEP).toFixed(2));
    }

    function formatDetailLevel(level) {
        if (Math.abs(level) < 1e-6 || Math.abs(level - 1) < 1e-6) {
            return String(Math.round(level));
        }
        return level.toFixed(2);
    }

    function getDetailProfile(level) {
        const index = Math.max(0, Math.min(DETAIL_PROFILES.length - 1, Math.round(level / DETAIL_STEP)));
        return DETAIL_PROFILES[index];
    }

    function syncDetailControlUI() {
        if (detailSlider) {
            const formatted = formatDetailLevel(detailLevel);
            detailSlider.value = String(detailLevel);
            detailSlider.setAttribute("aria-valuenow", formatted);
        }
        if (detailValue) {
            detailValue.textContent = formatDetailLevel(detailLevel);
        }
    }

    function applyDetailLevel(rawValue) {
        const nextLevel = normalizeDetailLevel(rawValue);
        const profileChanged = nextLevel !== detailLevel;
        detailLevel = nextLevel;
        const profile = getDetailProfile(detailLevel);

        baseRenderScale = profile.baseRenderScale;
        minRenderScale = profile.minRenderScale;
        maxRenderScale = profile.maxRenderScale;
        frameCheckMs = profile.frameCheckMs;
        perfDropThreshold = profile.perfDropThreshold;
        perfRiseThreshold = profile.perfRiseThreshold;
        adiskNoiseLod = profile.adiskNoiseLod;
        shaderStepSize = profile.shaderStepSize;
        shaderTraceIterations = profile.shaderTraceIterations;
        shaderDiskSampleStride = profile.shaderDiskSampleStride;

        syncDetailControlUI();
        if (typeof onDetailProfileChanged === "function") {
            onDetailProfileChanged(profileChanged);
        }

        if (!contextLost && width > 0 && height > 0) {
            resize(true);
        }
    }

    function stopRenderLoop() {
        if (rafId) cancelAnimationFrame(rafId);
        rafId = 0;
    }

    function useStillFrame(error) {
        console.error("Blackhole rendering failed:", error);
        renderFailed = true;
        stopRenderLoop();
        showUnavailable();
    }

    function loadText(url) {
        return fetch(url, { cache: "force-cache" }).then((res) => {
            if (!res.ok) throw new Error(`Failed to load shader: ${url}`);
            return res.text();
        });
    }

    async function loadImageBitmap(url) {
        const res = await fetch(url, { cache: "force-cache" });
        if (!res.ok) throw new Error(`Failed to load image: ${url}`);
        const blob = await res.blob();
        if (self.createImageBitmap) {
            return await createImageBitmap(blob);
        }
        return await new Promise((resolve, reject) => {
            const img = new Image();
            const objectUrl = URL.createObjectURL(blob);
            img.crossOrigin = "anonymous";
            img.onload = () => {
                URL.revokeObjectURL(objectUrl);
                resolve(img);
            };
            img.onerror = () => {
                URL.revokeObjectURL(objectUrl);
                reject(new Error(`Failed to decode image: ${url}`));
            };
            img.src = objectUrl;
        });
    }

    function toGLSL300(src, isFragment) {
        let s = src.replace(/^#version\s+330\s+core/m, "#version 300 es");
        if (isFragment) {
            if (!/precision\s+highp\s+float/.test(s)) {
                s = s.replace("#version 300 es\n", "#version 300 es\nprecision highp float;\n");
            }
            if (!/out\s+vec4\s+fragColor/.test(s)) {
                s = s.replace(/precision highp float;\n/, "precision highp float;\nlayout(location = 0) out vec4 fragColor;\n");
            }
        } else {
            if (!/precision\s+highp\s+float/.test(s)) {
                s = s.replace("#version 300 es\n", "#version 300 es\nprecision highp float;\n");
            }
        }

        // Strip default uniform initializers for GLSL ES compatibility.
        s = s.replace(/uniform\s+(float|int|bool|vec[234])\s+([A-Za-z0-9_]+)\s*=\s*[^;]+;/g, "uniform $1 $2;");
        return s;
    }

    function compileShader(type, source) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
            const msg = gl.getShaderInfoLog(shader) || "unknown";
            gl.deleteShader(shader);
            throw new Error(`Shader compile failed: ${msg}`);
        }
        return shader;
    }

    function createProgram(vsSrc, fsSrc) {
        const vs = compileShader(gl.VERTEX_SHADER, vsSrc);
        const fs = compileShader(gl.FRAGMENT_SHADER, fsSrc);
        const program = gl.createProgram();
        gl.attachShader(program, vs);
        gl.attachShader(program, fs);
        gl.bindAttribLocation(program, 0, "position");
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            const msg = gl.getProgramInfoLog(program) || "unknown";
            gl.deleteProgram(program);
            throw new Error(`Program link failed: ${msg}`);
        }
        gl.deleteShader(vs);
        gl.deleteShader(fs);
        return program;
    }

    function createTexture(widthPx, heightPx) {
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texImage2D(
            gl.TEXTURE_2D,
            0,
            gl.RGBA,
            widthPx,
            heightPx,
            0,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            null
        );
        gl.bindTexture(gl.TEXTURE_2D, null);
        return tex;
    }

    function createFBO(tex) {
        const fbo = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        return fbo;
    }

    function createGalaxyTexturePlaceholder() {
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        const black = new Uint8Array([0, 0, 0, 255]);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, black);
        gl.bindTexture(gl.TEXTURE_2D, null);
        return tex;
    }

    function updateGalaxyTexture(tex, image) {
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
        gl.bindTexture(gl.TEXTURE_2D, null);
    }

    function createColorTexturePlaceholder() {
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        const black = new Uint8Array([0, 0, 0, 255]);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, black);
        gl.bindTexture(gl.TEXTURE_2D, null);
        return tex;
    }

    function setupQuad() {
        const vao = gl.createVertexArray();
        gl.bindVertexArray(vao);

        const vbo = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
        gl.bufferData(
            gl.ARRAY_BUFFER,
            new Float32Array([
                -1, -1, 0,
                 1, -1, 0,
                -1,  1, 0,
                -1,  1, 0,
                 1, -1, 0,
                 1,  1, 0
            ]),
            gl.STATIC_DRAW
        );

        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
        gl.bindVertexArray(null);

        return vao;
    }

    function bindTextureUnit(unit, target, tex) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(target, tex);
    }

    function setTextureUnit(program, uniformName, unit) {
        const loc = getUniformLocation(program, uniformName);
        if (loc !== null) gl.uniform1i(loc, unit);
    }

    function getUniformLocation(program, name) {
        let programCache = uniformCache.get(program);
        if (!programCache) {
            programCache = new Map();
            uniformCache.set(program, programCache);
        }
        if (programCache.has(name)) {
            return programCache.get(name);
        }
        const loc = gl.getUniformLocation(program, name);
        programCache.set(name, loc);
        return loc;
    }

    function areUniformValuesEqual(a, b) {
        if (typeof a === "number" || typeof b === "number") {
            return a === b;
        }
        if (!a || !b || a.length !== b.length) {
            return false;
        }
        for (let i = 0; i < a.length; i++) {
            if (a[i] !== b[i]) return false;
        }
        return true;
    }

    function cloneUniformValue(value) {
        if (typeof value === "number") return value;
        if (value && typeof value.length === "number") return Array.from(value);
        return value;
    }

    function setUniforms(program, uniforms, force = false) {
        let valueCache = uniformValueCache.get(program);
        if (!valueCache) {
            valueCache = new Map();
            uniformValueCache.set(program, valueCache);
        }
        for (const [name, value] of Object.entries(uniforms)) {
            if (!force && valueCache.has(name) && areUniformValuesEqual(valueCache.get(name), value)) {
                continue;
            }
            const loc = getUniformLocation(program, name);
            if (loc === null) continue;
            if (typeof value === "number") {
                gl.uniform1f(loc, value);
            } else if (value.length === 2) {
                gl.uniform2f(loc, value[0], value[1]);
            } else if (value.length === 3) {
                gl.uniform3f(loc, value[0], value[1], value[2]);
            } else if (value.length === 4) {
                gl.uniform4f(loc, value[0], value[1], value[2], value[3]);
            }
            valueCache.set(name, cloneUniformValue(value));
        }
    }

    function resize(resetScale = false) {
        if (contextLost) return;
        const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
        const oldPixels = width * height;
        width = Math.max(1, Math.floor(window.innerWidth * dpr));
        height = Math.max(1, Math.floor(window.innerHeight * dpr));

        if (resetScale || oldPixels !== width * height) {
            // A fixed percentage of a 4K viewport is too expensive for the first frame.
            const pixelScale = Math.sqrt(START_PIXELS / (width * height));
            const profile = getDetailProfile(detailLevel);
            minRenderScale = Math.min(profile.minRenderScale, lerp(pixelScale * 0.65, 1, detailLevel ** 4));
            maxRenderScale = orbitTex && !lowEndDevice ? 1 : profile.maxRenderScale;
            const startup = orbitTex && !lowEndDevice ? 4 / 3 : 1;
            renderScale = Math.min(maxRenderScale, baseRenderScale * startup, lerp(pixelScale * startup, 1, detailLevel ** 4));
        }
        if (canvas.width !== width) canvas.width = width;
        if (canvas.height !== height) canvas.height = height;

        const nextRenderW = Math.max(2, Math.floor(width * renderScale));
        const nextRenderH = Math.max(2, Math.floor(height * renderScale));
        if (nextRenderW === renderW && nextRenderH === renderH) return;
        renderW = nextRenderW;
        renderH = nextRenderH;

        if (texMain) gl.deleteTexture(texMain);
        if (fboMain) gl.deleteFramebuffer(fboMain);

        texMain = createTexture(renderW, renderH);
        fboMain = createFBO(texMain);
    }

    // Spherical symmetry reduces each ray to a planar orbit. Row zero stores the
    // outgoing direction; remaining rows span the incoming arc inside the disk.
    async function buildGeodesics(inner, outer) {
        const count = 1024;
        const segments = 32;
        const width = 2 * count;
        const height = segments + 2;
        const data = new Float32Array(width * height * 2);
        const critical = 1.5 * Math.sqrt(3);
        const x = new Float64Array(512);
        const y = new Float64Array(512);
        const length = new Float64Array(512);
        let n;
        function point(angle, radius) {
            x[n] = radius * Math.cos(angle);
            y[n] = radius * Math.sin(angle);
            if (n) {
                const dx = x[n] - x[n - 1];
                const dy = y[n] - y[n - 1];
                length[n] = length[n - 1] + Math.sqrt(dx * dx + dy * dy);
            }
            n++;
        }

        let sliceStart = performance.now();
        for (let col = 0; col < width; col++) {
            // Keep the profile responsive while the shader and images download.
            if (col % 64 === 0 && performance.now() - sliceStart > 8) {
                if (window.scheduler?.yield) await window.scheduler.yield();
                else await new Promise(resolve => setTimeout(resolve, 0));
                sliceStart = performance.now();
            }
            const escapes = col >= count;
            const t = (col % count) / (count - 1);
            // Concentrate columns on both sides of the photon sphere, never
            // interpolating an escaping direction with a captured ray.
            const b = escapes
                ? critical + Math.max(1e-6, (40 - critical) * t ** 4)
                : Math.max(0.001, critical * t);
            const step = Math.min(0.01, b / 128);
            const acceleration = w => w * (1.5 * w / b - 1);
            let w = 0;
            let v = 1;
            n = 0;
            let turn = 0;

            // RK4 for w = b/r, w'' + w = 3w^2/(2b), in Schwarzschild-radius units.
            for (let i = 0; i < 3000; i++) {
                const k1 = acceleration(w);
                const v2 = v + step * k1 / 2;
                const k2 = acceleration(w + step * v / 2);
                const v3 = v + step * k2 / 2;
                const k3 = acceleration(w + step * v2 / 2);
                const v4 = v + step * k3;
                const k4 = acceleration(w + step * v3);
                const nextW = w + step * (v + 2 * v2 + 2 * v3 + v4) / 6;
                const nextV = v + step * (k1 + 2 * k2 + 2 * k3 + k4) / 6;
                if (w < b / outer && nextW >= b / outer) {
                    point(step * (i + (b / outer - w) / (nextW - w)), outer);
                }
                const reachedInner = w < b / inner && nextW >= b / inner;
                if (reachedInner) {
                    point(step * (i + (b / inner - w) / (nextW - w)), inner);
                    if (!escapes) break;
                }
                if (nextV <= 0) {
                    turn = step * (i + v / (v - nextV));
                    if (n && !reachedInner && w < b / inner) point(turn, b / Math.max(w, nextW));
                    break;
                } else if (nextW >= b / outer && nextW < b / inner) {
                    point((i + 1) * step, b / nextW);
                }
                w = nextW;
                v = nextV;
            }
            if (escapes) {
                if (!turn) throw new Error("Unresolved photon orbit");
                data[2 * col] = Math.cos(2 * turn);
                data[2 * col + 1] = Math.sin(2 * turn);
            }
            if (!n) {
                // Tangent continuation avoids a discontinuity at the last disk column.
                point(turn, outer);
            }
            let j = 0;
            for (let row = 0; row <= segments; row++) {
                const distance = length[n - 1] * row / segments;
                while (j < n - 1 && length[j + 1] < distance) j++;
                const k = Math.min(j + 1, n - 1);
                const f = (distance - length[j]) / (length[k] - length[j] || 1);
                const offset = 2 * ((row + 1) * width + col);
                data[offset] = lerp(x[j], x[k], f);
                data[offset + 1] = lerp(y[j], y[k], f);
            }
        }
        return { width, height, data };
    }

    async function init() {
        const ASSET_VER = "20260209-84";
        const MAIN_SHADER_VER = "20261218-07";

        const CAMERA_TUNING = {
            approachStart: 1.0,
            approachDuration: 18.0,
            orbitStart: 10.0,
            orbitDuration: 8.0,
            postOrbitStart: 18.0,
            baseDistance: 36.0,
            approachDistanceDelta: 20.0,
            baseHeight: 1.2,
            heightWobbleAmp: 1.0,
            heightWobbleFreq: 0.08,
            orbitHeightBase: 2.0,
            orbitHeightAmp: 4.0,
            orbitHeightFreq: 0.22,
            orbitPhaseBase: 0.18,
            orbitPhaseExtra: 0.12
        };

        const JET_TUNING = {
            base: 0.0,
            flickerBase: 0.55,
            flickerAmp: 0.35,
            flickerFreq: 0.9,
            noiseBase: 0.75,
            noiseAmp: 0.25,
            noiseFreqA: 2.3,
            noiseFreqB: 0.4,
            noisePhase: 2.1,
            introFadeStart: 11.0,
            introFadeEnd: 18.0,
            radius: 1.35,
            length: 20.0
        };

        const BH_PHYSICS_TUNING = {
            spin: 0.52,
            diskInnerRadius: 2.95,
            diskOuterRadius: 12.0,
            diskOpacity: 0.86
        };
        const JETS_ENABLED = JET_TUNING.base > 0.0001;

        function createOrbitTexture(table) {
            const tex = createColorTexturePlaceholder();
            gl.bindTexture(gl.TEXTURE_2D, tex);
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16F, table.width, table.height, 0, gl.RG, gl.FLOAT, table.data);
            if (gl.getError() !== gl.NO_ERROR) {
                gl.deleteTexture(tex);
                throw new Error("Unable to upload geodesic table");
            }
            return tex;
        }

        const MAIN_STATIC_UNIFORMS = {
            mouseX: 0.0,
            mouseY: 0.0,
            frontView: 0.0,
            topView: 0.0,
            cameraRoll: 0.0,
            gravatationalLensing: 1.0,
            renderBlackHole: 1.0,
            mouseControl: 0.0,
            fovScale: 1.0,
            adiskEnabled: 1.0,
            adiskParticle: 1.0,
            adiskHeight: 0.30,
            adiskLit: 0.078,
            adiskDensityV: 0.95,
            adiskDensityH: 2.15,
            adiskNoiseScale: 1.0,
            adiskSpeed: 0.30,
            jetRadius: JET_TUNING.radius,
            jetLength: JET_TUNING.length,
            bhSpin: BH_PHYSICS_TUNING.spin,
            diskInnerRadius: BH_PHYSICS_TUNING.diskInnerRadius,
            diskOuterRadius: BH_PHYSICS_TUNING.diskOuterRadius,
            diskOpacity: BH_PHYSICS_TUNING.diskOpacity
        };
        const TONE_STATIC_UNIFORMS = { gamma: 2.4, tonemappingEnabled: 1.0 };
        const mainFrameUniforms = {
            resolution: [0, 0],
            time: 0.0,
            camDistance: 0.0,
            camHeight: 0.0,
            camOrbitPhase: 0.0,
            camOrbitMix: 0.0,
            jetStrength: 0.0
        };
        const toneFrameUniforms = { resolution: [0, 0] };

        const modal = document.getElementById("blazModal");
        const profileButton = document.getElementById("openProfileModal");
        let glowing = false;
        quad = setupQuad();
        window.addEventListener("resize", () => {
            resetTiming();
            resize(true);
        });

        let lastFrameTime = 0;
        let nextFrameTime = 0;
        let lastPerfCheck = 0;
        let animationTime = 0;
        let sceneReady = false;
        let revealOnFrame = true;
        let frameBudget = 1000 / 30;
        let smoothedFrameMs = frameBudget;
        const timer = gl.getExtension("EXT_disjoint_timer_query_webgl2");
        let query = null;
        let queryFrame = 0;
        let gpuMs = 0;
        let stableChecks = 0;

        function resetTiming() {
            if (query && !contextLost) gl.deleteQuery(query);
            query = null;
            gpuMs = 0;
            stableChecks = 0;
            smoothedFrameMs = frameBudget;
            lastPerfCheck = performance.now();
        }

        function adaptResolution(time, frameDelta) {
            if (minRenderScale === maxRenderScale) return;
            if (query && gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) {
                if (!gl.getParameter(timer.GPU_DISJOINT_EXT)) {
                    const ms = gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6;
                    gpuMs = gpuMs ? lerp(gpuMs, ms, 0.3) : ms;
                } else {
                    gpuMs = 0;
                }
                gl.deleteQuery(query);
                query = null;
            }
            smoothedFrameMs = lerp(smoothedFrameMs, Math.min(frameDelta, frameBudget * 3), 0.1);
            if (time - lastPerfCheck < frameCheckMs) return;
            lastPerfCheck = time;
            const previous = renderScale;
            const step = Math.min(SCALE_STEP, renderScale * 0.1);
            const higherScale = Math.min(maxRenderScale, renderScale + step);
            const projectedMs = gpuMs * (higherScale / renderScale) ** 2;
            if (smoothedFrameMs > frameBudget * perfDropThreshold || gpuMs > frameBudget * 0.97) {
                const cost = Math.max(smoothedFrameMs, gpuMs);
                const drop = cost > frameBudget * 1.5 ? 2 * step : step;
                renderScale = Math.max(minRenderScale, renderScale - drop);
                stableChecks = 0;
            } else if (smoothedFrameMs < frameBudget * 1.03 && projectedMs < frameBudget * perfRiseThreshold) {
                // Without timer queries the capped frame interval can't measure headroom.
                // Probe a higher resolution only after sustained smooth playback.
                if (++stableChecks >= (gpuMs ? 3 : 6)) {
                    renderScale = higherScale;
                    stableChecks = 0;
                }
            } else {
                stableChecks = 0;
            }
            if (renderScale !== previous) {
                resetTiming();
                resize();
            }
        }

        function render(time) {
            if (contextLost) {
                return;
            }
            if (time + 1 < nextFrameTime) {
                rafId = requestAnimationFrame(render);
                return;
            }
            // Keep the cadence across fractional refresh intervals, without catching up after stalls.
            nextFrameTime = Math.max(nextFrameTime + frameBudget, time + frameBudget * 0.5);
            const frameDelta = time - lastFrameTime || frameBudget;
            lastFrameTime = time;
            adaptResolution(time, frameDelta);
            animationTime += frameDelta;
            const t = animationTime * 0.001;
            gl.disable(gl.DEPTH_TEST);
            gl.bindVertexArray(quad);

            // 1) Main black hole render to lower-res target
            gl.useProgram(mainProgram);
            gl.bindFramebuffer(gl.FRAMEBUFFER, fboMain);
            gl.viewport(0, 0, renderW, renderH);
            const approach = clamp((t - CAMERA_TUNING.approachStart) / CAMERA_TUNING.approachDuration, 0.0, 1.0);
            const approachEase = approach * approach * (3.0 - 2.0 * approach);
            const orbitMix = clamp((t - CAMERA_TUNING.orbitStart) / CAMERA_TUNING.orbitDuration, 0.0, 1.0);
            const orbitEase = orbitMix * orbitMix * (3.0 - 2.0 * orbitMix);

            const camDistance = CAMERA_TUNING.baseDistance - CAMERA_TUNING.approachDistanceDelta * approachEase;
            const postOrbit = Math.max(t - CAMERA_TUNING.postOrbitStart, 0.0);
            const camHeight = orbitEase > 0.0
                ? CAMERA_TUNING.orbitHeightBase + CAMERA_TUNING.orbitHeightAmp * Math.sin(postOrbit * CAMERA_TUNING.orbitHeightFreq)
                : CAMERA_TUNING.baseHeight + CAMERA_TUNING.heightWobbleAmp * Math.sin(t * CAMERA_TUNING.heightWobbleFreq);
            const camOrbitPhase = t * CAMERA_TUNING.orbitPhaseBase + postOrbit * CAMERA_TUNING.orbitPhaseExtra;
            // Follow the disk's amber crest on the approaching limb, then the
            // close flyby, high viewpoints and crossings of the disk plane.
            const crest = Math.sin(3 * (Math.PI / 8 - Math.PI / 2) + t * 1.305);
            const glow = (orbitMix === 0 && crest > 0.8)
                || (orbitEase > 0.36 && orbitEase < 0.64)
                || (postOrbit > 0 && (Math.abs(camHeight) < 0.45 || camHeight > 5.9));
            if (glow !== glowing) {
                profileButton.classList.toggle("is-glowing", glow);
                glowing = glow;
            }
            let jetStrength = 0.0;
            if (JETS_ENABLED) {
                const jetFlicker = JET_TUNING.flickerBase + JET_TUNING.flickerAmp * Math.sin(t * JET_TUNING.flickerFreq);
                const jetNoise = JET_TUNING.noiseBase + JET_TUNING.noiseAmp * Math.sin(t * JET_TUNING.noiseFreqA + Math.sin(t * JET_TUNING.noiseFreqB) * JET_TUNING.noisePhase);
                const jetIntroRaw = clamp(
                    (t - JET_TUNING.introFadeStart) / Math.max(JET_TUNING.introFadeEnd - JET_TUNING.introFadeStart, 0.001),
                    0.0,
                    1.0
                );
                const jetIntro = jetIntroRaw * jetIntroRaw * (3.0 - 2.0 * jetIntroRaw);
                jetStrength = JET_TUNING.base * jetFlicker * jetNoise * jetIntro;
            }

            mainFrameUniforms.resolution[0] = renderW;
            mainFrameUniforms.resolution[1] = renderH;
            mainFrameUniforms.time = t;
            mainFrameUniforms.camDistance = camDistance;
            mainFrameUniforms.camHeight = camHeight;
            mainFrameUniforms.camOrbitPhase = camOrbitPhase;
            mainFrameUniforms.camOrbitMix = orbitEase;
            mainFrameUniforms.jetStrength = jetStrength;
            setUniforms(mainProgram, mainFrameUniforms);
            bindTextureUnit(0, gl.TEXTURE_2D, galaxyTex);
            bindTextureUnit(1, gl.TEXTURE_2D, colorTex);
            if (orbitTex) bindTextureUnit(2, gl.TEXTURE_2D, orbitTex);
            const measure = timer && !query && minRenderScale < maxRenderScale && ++queryFrame % 4 === 0;
            if (measure) {
                query = gl.createQuery();
                gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
            }
            gl.drawArrays(gl.TRIANGLES, 0, 6);

            // 2) Tonemap + present
            gl.useProgram(toneProgram);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.viewport(0, 0, width, height);
            toneFrameUniforms.resolution[0] = width;
            toneFrameUniforms.resolution[1] = height;
            setUniforms(toneProgram, toneFrameUniforms);
            bindTextureUnit(0, gl.TEXTURE_2D, texMain);
            gl.drawArrays(gl.TRIANGLES, 0, 6);
            if (measure) gl.endQuery(timer.TIME_ELAPSED_EXT);

            if (revealOnFrame) {
                document.body.classList.remove("bh-static", "bh-show-still");
                revealOnFrame = false;
            }
            rafId = requestAnimationFrame(render);
        }

        function syncRenderLoop() {
            if (!sceneReady || contextLost || renderFailed) return;
            if (reducedMotion.matches || document.hidden || modal?.classList.contains("is-open")) {
                stopRenderLoop();
            } else if (!rafId) {
                lastFrameTime = performance.now();
                nextFrameTime = lastFrameTime + frameBudget;
                resetTiming();
                rafId = requestAnimationFrame(render);
            }
        }

        if (modal) {
            const observer = new MutationObserver(syncRenderLoop);
            observer.observe(modal, { attributes: true, attributeFilter: ["class"] });
        }
        document.addEventListener("visibilitychange", syncRenderLoop);
        reducedMotion.addEventListener("change", (event) => {
            if (event.matches) {
                revealOnFrame = true;
                document.body.classList.add("bh-static", "bh-show-still");
            }
            syncRenderLoop();
        });

        const mainPrograms = new Map();
        let shaderSources = null;
        let skyboxReady = false;
        let losslessSkyboxRequested = false;

        function buildMainShaderSource(mainSrcRaw) {
            if (orbitTex) {
                return toGLSL300(mainSrcRaw, true).replace("#version 300 es", "#version 300 es\n#define SCHWARZSCHILD");
            }
            // Specialize the three strides; step size and iteration count stay uniform.
            const source = mainSrcRaw.replace(
                /uniform float (renderBlackHole|gravatationalLensing|adiskEnabled|adiskParticle|jetStrength) = [^;]+;/g,
                (declaration, name) => {
                    if (name === "jetStrength" && JETS_ENABLED) return declaration;
                    return `const float ${name} = ${(MAIN_STATIC_UNIFORMS[name] ?? 0).toFixed(1)};`;
                }
            );
            return toGLSL300(source, true).replace("const int DISK_STRIDE = 1;", `const int DISK_STRIDE = ${shaderDiskSampleStride};`);
        }

        function selectPrograms() {
            if (!shaderSources) return;

            const key = orbitTex ? "schwarzschild" : shaderDiskSampleStride;
            let program = mainPrograms.get(key);
            if (!program) {
                const vertSrc = toGLSL300(shaderSources.vertSrcRaw, false);
                if (!toneProgram) {
                    toneProgram = createProgram(vertSrc, toGLSL300(shaderSources.toneSrcRaw, true));
                    gl.useProgram(toneProgram);
                    setUniforms(toneProgram, TONE_STATIC_UNIFORMS);
                    setTextureUnit(toneProgram, "texture0", 0);
                }
                program = createProgram(vertSrc, buildMainShaderSource(shaderSources.mainSrcRaw));
                gl.useProgram(program);
                setUniforms(program, MAIN_STATIC_UNIFORMS);
                setTextureUnit(program, "galaxy", 0);
                setTextureUnit(program, "colorMap", 1);
                if (orbitTex) setTextureUnit(program, "orbits", 2);
                mainPrograms.set(key, program);
            }
            mainProgram = program;
            gl.useProgram(mainProgram);
            setUniforms(mainProgram, {
                adiskNoiseLOD: adiskNoiseLod,
                diskSamples: Math.round(6 + 18 * detailLevel),
                traceStep: Number(shaderStepSize.toFixed(2)),
                traceIterations: shaderTraceIterations
            });

            if (!galaxyTex) galaxyTex = createGalaxyTexturePlaceholder();
            if (!colorTex) colorTex = createColorTexturePlaceholder();
        }

        function requestLosslessSkybox() {
            if (detailLevel !== 1 || !skyboxReady || losslessSkyboxRequested || contextLost) return;
            losslessSkyboxRequested = true;
            loadImageBitmap("bhsim/assets/skybox_nebula_dark/equirect.webp").then((image) => {
                if (!contextLost) updateGalaxyTexture(galaxyTex, image);
                image.close?.();
            }).catch((err) => {
                losslessSkyboxRequested = false;
                console.error("Blackhole lossless skybox load failed:", err);
            });
        }

        onDetailProfileChanged = (profileChanged) => {
            resetTiming();
            if (profileChanged && shaderSources) {
                try {
                    selectPrograms();
                } catch (err) {
                    console.error("Blackhole detail switch failed:", err);
                }
            }
            requestLosslessSkybox();
        };

        // Keep the loading background visible until the scene draws.
        const loadScene = async () => {
            const [mainSrcRaw, toneSrcRaw, vertSrcRaw, galaxyEquirect, colorMap, table] = await Promise.all([
                loadText(`bhsim/shader/blackhole_main.frag?v=${MAIN_SHADER_VER}`),
                loadText(`bhsim/shader/tonemapping.frag?v=${ASSET_VER}`),
                loadText(`bhsim/shader/simple.vert?v=${ASSET_VER}`),
                loadImageBitmap("bhsim/assets/skybox_nebula_dark/equirect-compact.webp"),
                loadImageBitmap(`bhsim/assets/color_map.png?v=${ASSET_VER}`),
                preferGeodesics && !JETS_ENABLED
                    ? buildGeodesics(BH_PHYSICS_TUNING.diskInnerRadius, BH_PHYSICS_TUNING.diskOuterRadius)
                        .catch(error => console.warn("Unable to build geodesics; using legacy rays.", error))
                    : null
            ]);
            if (!contextLost) {
                shaderSources = { mainSrcRaw, toneSrcRaw, vertSrcRaw };
                if (table) {
                    try {
                        orbitTex = createOrbitTexture(table);
                        selectPrograms();
                        frameBudget = 1000 / 60;
                    } catch (error) {
                        console.warn("Geodesic rendering unavailable; using legacy rays.", error);
                        if (orbitTex) gl.deleteTexture(orbitTex);
                        orbitTex = null;
                    }
                }
                if (!orbitTex) selectPrograms();
                resize(true);
                updateGalaxyTexture(galaxyTex, galaxyEquirect);
                gl.bindTexture(gl.TEXTURE_2D, colorTex);
                gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, colorMap);
                gl.bindTexture(gl.TEXTURE_2D, null);
                skyboxReady = true;
                requestLosslessSkybox();
                sceneReady = true;
                syncRenderLoop();
            }
            galaxyEquirect.close?.();
            colorMap.close?.();
        };

        await loadScene();
    }

    syncDetailControlUI();
    if (detailSlider) {
        const queueDetailApply = (rawValue) => {
            const previewLevel = normalizeDetailLevel(rawValue);
            const formatted = formatDetailLevel(previewLevel);
            detailSlider.setAttribute("aria-valuenow", formatted);
            if (detailValue) detailValue.textContent = formatted;
            if (detailApplyTimer) clearTimeout(detailApplyTimer);
            detailApplyTimer = window.setTimeout(() => {
                detailApplyTimer = 0;
                applyDetailLevel(previewLevel);
            }, DETAIL_APPLY_DEBOUNCE_MS);
        };
        detailSlider.addEventListener("input", (event) => {
            queueDetailApply(event.target.value);
        });
        detailSlider.addEventListener("change", (event) => {
            if (detailApplyTimer) clearTimeout(detailApplyTimer);
            detailApplyTimer = 0;
            applyDetailLevel(event.target.value);
        });
    }
    applyDetailLevel(0);

    init().catch(useStillFrame);

    canvas.addEventListener("webglcontextlost", (event) => {
        event.preventDefault();
        contextLost = true;
        stopRenderLoop();
        showUnavailable();
    }, false);

    // Rebuild all resources via full page state reload.
    canvas.addEventListener("webglcontextrestored", () => {
        location.reload();
    }, false);
})();
