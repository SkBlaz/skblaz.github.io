#version 330 core

const float PI = 3.14159265359;
const float EPSILON = 0.0001;
const float INFINITY = 1000000.0;

out vec4 fragColor;

uniform vec2 resolution; // viewport resolution in pixels
uniform float mouseX;
uniform float mouseY;

uniform float time; // time elapsed in seconds
uniform sampler2D galaxy;
uniform sampler2D colorMap;

uniform float frontView = 0.0;
uniform float topView = 0.0;
uniform float cameraRoll = 0.0;

uniform float gravatationalLensing = 1.0;
uniform float renderBlackHole = 1.0;
uniform float mouseControl = 0.0;
uniform float fovScale = 1.0;
uniform float camDistance = 15.0;
uniform float camHeight = 0.0;
uniform float camOrbitPhase = 0.0;
uniform float camOrbitMix = 0.0;
uniform float traceStep = 0.1;
uniform float traceIterations = 220.0;

uniform float adiskEnabled = 1.0;
uniform float adiskParticle = 1.0;
uniform float adiskHeight = 0.2;
uniform float adiskLit = 0.5;
uniform float adiskDensityV = 1.0;
uniform float adiskDensityH = 1.0;
uniform float adiskNoiseScale = 1.0;
uniform float adiskNoiseLOD = 5.0;
uniform float adiskSpeed = 0.5;
uniform float jetStrength = 0.0;
uniform float jetRadius = 1.2;
uniform float jetLength = 18.0;
uniform float bhSpin = 0.0;
uniform float diskInnerRadius = 2.6;
uniform float diskOuterRadius = 12.0;
uniform float diskOpacity = 1.0;

#ifdef SCHWARZSCHILD
uniform highp sampler2D orbits;
uniform float diskSamples;
float axialMomentum;
float observerLapse;
#endif

struct Ring {
  vec3 center;
  vec3 normal;
  float innerRadius;
  float outerRadius;
  float rotateSpeed;
};

///----
/// Simplex 3D Noise
/// by Ian McEwan, Ashima Arts
vec4 permute(vec4 x) { return mod(((x * 34.0) + 1.0) * x, 289.0); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

float snoise(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);

  // First corner
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);

  // Other corners
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);

  //  x0 = x0 - 0. + 0.0 * C
  vec3 x1 = x0 - i1 + 1.0 * C.xxx;
  vec3 x2 = x0 - i2 + 2.0 * C.xxx;
  vec3 x3 = x0 - 1. + 3.0 * C.xxx;

  // Permutations
  i = mod(i, 289.0);
  vec4 p = permute(permute(permute(i.z + vec4(0.0, i1.z, i2.z, 1.0)) + i.y +
                           vec4(0.0, i1.y, i2.y, 1.0)) +
                   i.x + vec4(0.0, i1.x, i2.x, 1.0));

  // Gradients
  // ( N*N points uniformly over a square, mapped onto an octahedron.)
  float n_ = 1.0 / 7.0; // N=7
  vec3 ns = n_ * D.wyz - D.xzx;

  vec4 j = p - 49.0 * floor(p * ns.z * ns.z); //  mod(p,N*N)

  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_); // mod(j,N)

  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);

  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);

  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));

  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;

  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);

  // Normalise gradients
  vec4 norm =
      taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x;
  p1 *= norm.y;
  p2 *= norm.z;
  p3 *= norm.w;

  // Mix final noise value
  vec4 m =
      max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 42.0 *
         dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}
///----

float ringDistance(vec3 rayOrigin, vec3 rayDir, Ring ring) {
  float denominator = dot(rayDir, ring.normal);
  float constant = -dot(ring.center, ring.normal);
  if (abs(denominator) < EPSILON) {
    return -1.0;
  } else {
    float t = -(dot(rayOrigin, ring.normal) + constant) / denominator;
    if (t < 0.0) {
      return -1.0;
    }

    vec3 intersection = rayOrigin + t * rayDir;

    // Compute distance to ring center
    float d = length(intersection - ring.center);
    if (d >= ring.innerRadius && d <= ring.outerRadius) {
      return t;
    }
    return -1.0;
  }
}

vec3 panoramaColor(sampler2D tex, vec3 dir) {
  vec3 n = normalize(dir);
  vec2 uv = vec2(atan(n.z, n.x) / (2.0 * PI) + 0.5,
                 0.5 - asin(clamp(n.y, -1.0, 1.0)) / PI);
  uv.x = fract(uv.x);
  uv.y = clamp(uv.y, 0.001, 0.999);
  return texture(tex, uv).rgb;
}

vec3 accel(float h2, vec3 pos, float r2) {
  float r3 = r2 * sqrt(r2);
  vec3 acc = -1.5 * h2 * pos / (r3 * r2);
  // Subtle frame-dragging-inspired perturbation around the spin axis.
  vec3 spinAxis = vec3(0.0, 1.0, 0.0);
  acc += 0.006 * bhSpin * cross(spinAxis, pos) / r3;
  return acc;
}

vec4 quadFromAxisAngle(vec3 axis, float angle) {
  vec4 qr;
  float half_angle = (angle * 0.5) * 3.14159 / 180.0;
  qr.x = axis.x * sin(half_angle);
  qr.y = axis.y * sin(half_angle);
  qr.z = axis.z * sin(half_angle);
  qr.w = cos(half_angle);
  return qr;
}

vec4 quadConj(vec4 q) { return vec4(-q.x, -q.y, -q.z, q.w); }

vec4 quat_mult(vec4 q1, vec4 q2) {
  vec4 qr;
  qr.x = (q1.w * q2.x) + (q1.x * q2.w) + (q1.y * q2.z) - (q1.z * q2.y);
  qr.y = (q1.w * q2.y) - (q1.x * q2.z) + (q1.y * q2.w) + (q1.z * q2.x);
  qr.z = (q1.w * q2.z) + (q1.x * q2.y) - (q1.y * q2.x) + (q1.z * q2.w);
  qr.w = (q1.w * q2.w) - (q1.x * q2.x) - (q1.y * q2.y) - (q1.z * q2.z);
  return qr;
}

vec3 rotateVector(vec3 position, vec3 axis, float angle) {
  vec4 qr = quadFromAxisAngle(axis, angle);
  vec4 qr_conj = quadConj(qr);
  vec4 q_pos = vec4(position.x, position.y, position.z, 0);

  vec4 q_tmp = quat_mult(qr, q_pos);
  qr = quat_mult(q_tmp, qr_conj);

  return vec3(qr.x, qr.y, qr.z);
}

#define IN_RANGE(x, a, b) (((x) > (a)) && ((x) < (b)))

void cartesianToSpherical(in vec3 xyz, out float rho, out float phi,
                          out float theta) {
  rho = sqrt((xyz.x * xyz.x) + (xyz.y * xyz.y) + (xyz.z * xyz.z));
  phi = asin(xyz.y / rho);
  theta = atan(xyz.z, xyz.x);
}

// Convert from Cartesian to spherical coord (rho, phi, theta)
// https://en.wikipedia.org/wiki/Spherical_coordinate_system
vec3 toSpherical(vec3 p) {
  float rho = sqrt((p.x * p.x) + (p.y * p.y) + (p.z * p.z));
  float theta = atan(p.z, p.x);
  float phi = asin(p.y / rho);
  return vec3(rho, theta, phi);
}

vec3 toSpherical2(vec3 pos) {
  vec3 radialCoords;
  radialCoords.x = length(pos) * 1.5 + 0.55;
  radialCoords.y = atan(-pos.x, -pos.z) * 1.5;
  radialCoords.z = abs(pos.y);
  return radialCoords;
}

void ringColor(vec3 rayOrigin, vec3 rayDir, Ring ring, inout float minDistance,
               inout vec3 color) {
  float distance = ringDistance(rayOrigin, normalize(rayDir), ring);
  if (distance >= EPSILON && distance < minDistance &&
      distance <= length(rayDir) + EPSILON) {
    minDistance = distance;

    vec3 intersection = rayOrigin + normalize(rayDir) * minDistance;
    vec3 ringColor;

    {
      float dist = length(intersection);

      float v = clamp((dist - ring.innerRadius) /
                          (ring.outerRadius - ring.innerRadius),
                      0.0, 1.0);

      vec3 base = cross(ring.normal, vec3(0.0, 0.0, 1.0));
      float angle = acos(dot(normalize(base), normalize(intersection)));
      if (dot(cross(base, intersection), ring.normal) < 0.0)
        angle = -angle;

      float u = 0.5 - 0.5 * angle / PI;
      // HACK
      u += time * ring.rotateSpeed;

      vec3 color = vec3(0.0, 0.5, 0.0);
      // HACK
      float alpha = 0.5;
      ringColor = vec3(color);
    }

    color += ringColor;
  }
}

mat3 lookAt(vec3 origin, vec3 target, float roll) {
  vec3 rr = vec3(sin(roll), cos(roll), 0.0);
  vec3 ww = normalize(target - origin);
  vec3 uu = normalize(cross(ww, rr));
  vec3 vv = normalize(cross(uu, ww));

  return mat3(uu, vv, ww);
}

float sqrLength(vec3 a) { return dot(a, a); }

vec3 boostColor(vec3 c, float saturation, float gain) {
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  vec3 sat = mix(vec3(l), c, saturation);
  return sat * gain;
}

vec3 gradeDeepSpace(vec3 src, float structureMask, float starMask) {
  float magenta = max(0.0, min(src.r, src.b) - src.g * 0.72);
  float magMask = smoothstep(0.01, 0.18, magenta);
  float warmBlob = smoothstep(0.78, 1.55, src.r + src.g) *
                   (1.0 - smoothstep(0.18, 0.46, src.b));
  vec3 c = src;
  c = mix(c, c * vec3(0.78, 0.92, 1.06), magMask * 0.65);
  c = mix(c, c * vec3(0.64, 0.80, 1.06), warmBlob * 0.92);

  // Keep only a tiny warm accent in structures.
  vec3 warmDust = vec3(0.90, 0.74, 0.42) * structureMask;
  c += warmDust * 0.006;

  vec3 starCol = src * vec3(0.98, 1.00, 1.04) + vec3(0.003, 0.005, 0.010);
  c = mix(c, starCol, starMask * 0.62);
  return clamp(boostColor(c, 1.03, 0.98), vec3(0.0), vec3(5.0));
}

vec3 suppressWarmArtifacts(vec3 c) {
  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float warm =
      max(0.0, c.r - c.b * 0.94) * max(0.0, c.g - c.b * 0.90);
  float warmMask = smoothstep(0.0, 0.16, warm) * smoothstep(0.05, 0.85, lum);
  vec3 cooled = vec3(c.r * 0.68 + c.b * 0.20, c.g * 0.84 + c.b * 0.12,
                     c.b * 1.06 + c.g * 0.04);
  return mix(c, cooled, warmMask * 0.92);
}

#ifdef SCHWARZSCHILD
float orbitNoise(float radius, float azimuth, float latitude, float age, float omega) {
  float phase = azimuth + age * omega;
  // Embed the angle on a circle so the pattern joins across atan's branch cut.
  vec3 p = vec3(radius, 2.0 * cos(phase), 2.0 * sin(phase) + latitude);
  float noise = 0.5 + 0.5 * snoise(p * adiskNoiseScale);
  if (adiskNoiseLOD >= 2.0) noise *= 0.5 + 0.5 * snoise(p * (4.0 * adiskNoiseScale));
  return noise;
}
#endif

void adiskColor(vec3 pos, vec3 toObserver, float pathLength, inout vec3 color, float alpha) {
  // The density ellipsoid cannot contribute outside the disk's vertical extent.
  if (abs(pos.y) >= adiskHeight) {
    return;
  }

  float innerRadius = max(2.6, diskInnerRadius);
  float outerRadius = max(innerRadius + 0.5, diskOuterRadius);

  float r = length(pos);
  if (r <= innerRadius * 1.02 || r >= outerRadius) return;

  // Density linearly decreases as the distance to the blackhole center
  // increases.
  float density = max(
      0.0, 1.0 - length(pos.xyz / vec3(outerRadius, adiskHeight, outerRadius)));
  if (density < 0.001) {
    return;
  }

  density *= pow(1.0 - abs(pos.y) / adiskHeight, adiskDensityV);

  // ISCO-like cutoff to keep the inner disk physically plausible.
  density *= smoothstep(innerRadius, innerRadius * 1.1, r);
  // Keep a visible hot rim while still avoiding a flat inner blob.
  density *= smoothstep(innerRadius * 1.02, innerRadius * 1.65, r);

  // Avoid the shader computation when density is very small.
  if (density < 0.001) {
    return;
  }

  vec3 sphericalCoord = vec3(r, 2.0 * atan(pos.z, pos.x), 4.0 * asin(pos.y / r));

  density *= 1.0 / pow(sphericalCoord.x, adiskDensityH);
  density *= 6000.0;
  density = min(density, 1.0);

  if (adiskParticle < 0.5) {
    color += vec3(0.35, 0.55, 1.0) * density * 0.02;
    return;
  }

#ifdef SCHWARZSCHILD
  // Keplerian angular velocity, normalized at r=6. Crossfade two staggered
  // patterns so differential rotation never winds the noise below pixel scale.
  float omega = adiskSpeed * pow(6.0 / r, 1.5);
  float age = mod(time, 16.0);
  float azimuth = sphericalCoord.y * 0.5;
  float noise = mix(orbitNoise(r, azimuth, sphericalCoord.z, age, omega),
                    orbitNoise(r, azimuth, sphericalCoord.z, mod(age + 8.0, 16.0), omega),
                    smoothstep(0.0, 8.0, abs(age - 8.0)));
#else
  float noise = 1.0;
  for (int i = 0; i < int(adiskNoiseLOD); i++) {
    noise *= 0.5 * snoise(sphericalCoord * pow(float(i + 1), 2.0) * adiskNoiseScale) + 0.5;
    if (i % 2 == 0) {
      sphericalCoord.y += time * adiskSpeed;
    } else {
      sphericalCoord.y -= time * adiskSpeed;
    }
  }
#endif

  float radialT = clamp((r - innerRadius) / (outerRadius - innerRadius), 0.0, 1.0);
  vec3 dustColor = texture(colorMap, vec2(radialT, 0.5)).rgb;
#ifdef SCHWARZSCHILD
  float swirlBand = 0.5 + 0.5 * sin(4.0 * azimuth + sphericalCoord.z * 0.45 + time * 1.31);
  float amberBand = 0.5 + 0.5 * sin(3.0 * azimuth - sphericalCoord.z * 0.60 + time * 1.305);
#else
  float swirlBand =
      0.5 + 0.5 * sin(sphericalCoord.y * 1.7 + sphericalCoord.z * 0.45 + time * 0.8);
  float amberBand =
      0.5 + 0.5 * sin(sphericalCoord.y * 1.35 - sphericalCoord.z * 0.60 + time * 0.90);
#endif
  float coolMask = smoothstep(0.25, 0.85, radialT);
  float spiralMask =
      smoothstep(0.62, 0.98, swirlBand * (0.65 + 0.35 * abs(noise)));
  float amberMask = smoothstep(0.38, 0.96, amberBand);
  vec3 warmTint = vec3(1.74, 1.24, 0.50);
  vec3 coolTint = vec3(0.62, 0.82, 1.12);
  vec3 cobaltTint = vec3(0.54, 0.76, 1.15);
  vec3 amberTint = vec3(2.15, 1.34, 0.34);
  vec3 tint = mix(warmTint, coolTint, coolMask);
  tint = mix(tint, cobaltTint, spiralMask * 0.62);
  tint = mix(tint, amberTint,
             amberMask * (0.20 + 0.30 * (1.0 - radialT)) * (0.55 + 0.45 * abs(noise)));
  dustColor *= mix(vec3(1.0), tint, 0.74);
  float dustMagenta = max(0.0, min(dustColor.r, dustColor.b) - dustColor.g * 0.75);
  float dustMagMask = smoothstep(0.01, 0.20, dustMagenta);
  dustColor.r = mix(dustColor.r, dustColor.g * 0.78, dustMagMask);
  dustColor = boostColor(dustColor, 1.10, 1.00);
  dustColor = mix(dustColor, suppressWarmArtifacts(dustColor), 0.08);
  float sparkle =
      smoothstep(0.78, 1.0, abs(noise)) * (0.11 + 0.14 * (1.0 - radialT));
  dustColor += tint * sparkle;

  // Thin-disk flux peaks at r/rin = 49/36. From 1.02 to 4.1 the
  // color-corrected temperature saturates the palette, but the gain still varies.
  float u = innerRadius / r;
  float ntFlux = u * u * u * (1.0 - sqrt(u));
  const float colorCorr = 1.65;
  float tColor = outerRadius <= 4.1 * innerRadius
      ? 1.0 : min(1.0, sqrt(sqrt(ntFlux)) * colorCorr * 2.8);
  vec3 bbColor = texture(colorMap, vec2(tColor, 0.5)).rgb;
  float intensityCorr = ntFlux / pow(colorCorr, 4.0);
  float thermalGain = 4.2 * pow(max(intensityCorr, 1e-4), 0.55);
  bbColor *= vec3(1.52, 1.08, 0.48);
  dustColor = mix(dustColor, bbColor, 0.58);
  dustColor = mix(vec3(dot(dustColor, vec3(0.2126, 0.7152, 0.0722))), dustColor,
                  0.93);
  float warmOffset = (tColor - 0.58) / 0.22;
  float warmBand = exp(-warmOffset * warmOffset);
  dustColor = mix(dustColor, dustColor * vec3(1.26, 1.13, 0.68), 0.58 * warmBand);
  float hotOffset = (radialT - 0.06) / 0.08;
  float innerHot = exp(-hotOffset * hotOffset);
  float hotStructure = smoothstep(0.45, 0.95, amberMask * (0.65 + 0.35 * abs(noise)));
  dustColor += vec3(2.30, 1.55, 0.36) * innerHot * hotStructure * 0.56;
  dustColor *= thermalGain;

  float rxy = max(length(pos.xz), EPSILON);
#ifdef SCHWARZSCHILD
  // Circular geodesic speed in the local static frame; the conserved angular
  // momentum gives the line-of-sight component even for higher-order images.
  float lapse = sqrt(1.0 - 1.0 / r);
  float beta = sqrt(0.5 / (r - 1.0));
  float mu = clamp(axialMomentum * lapse / rxy, -1.0, 1.0);
  float shift = lapse * sqrt(1.0 - beta * beta) / (observerLapse * (1.0 - beta * mu));
#else
  vec3 tangential = vec3(-pos.z / rxy, 0.0, pos.x / rxy);
  float betaBase = sqrt(clamp(0.5 / max(r, innerRadius + EPSILON), 0.0, 0.68));
  float beta = clamp(betaBase * (1.0 + 0.06 * bhSpin), 0.0, 0.68);
  float gamma = inversesqrt(max(1.0 - beta * beta, 0.1));
  float doppler = 1.0 / max(gamma * (1.0 - dot(beta * tangential, toObserver)), 0.3);
  float gravShift = sqrt(max(1.0 - 1.0 / max(r, 1.001), 0.06));
  float shift = clamp(doppler * gravShift, 0.6, 1.4);
#endif
  float beaming = pow(shift, 1.7);
  float emissionProfile = 0.34 + 2.25 * pow(1.0 - radialT, 0.62);
  float noiseAmp = mix(0.64, 1.0, abs(noise));

  // Preserve the original low-detail exposure (one sample per 0.36 units).
  color += density * adiskLit * dustColor * alpha * noiseAmp * beaming * diskOpacity * emissionProfile * (pathLength / 0.36);
}

void sampleDiskSegment(vec3 start, vec3 end, inout vec3 color, float alpha) {
  if (min(start.y, end.y) >= adiskHeight || max(start.y, end.y) <= -adiskHeight) return;

  // Clip to the thin disk before sampling, even if both endpoints are outside.
  vec3 delta = end - start;
  float enter = 0.0;
  float exitT = 1.0;
  if (abs(delta.y) > EPSILON) {
    float a = (-adiskHeight - start.y) / delta.y;
    float b = (adiskHeight - start.y) / delta.y;
    enter = max(0.0, min(a, b));
    exitT = min(1.0, max(a, b));
  }
  vec3 midpoint = start + delta * (0.5 * (enter + exitT));
  adiskColor(midpoint, -normalize(delta), length(delta) * (exitT - enter), color, alpha);
}

void jetColor(vec3 pos, inout vec3 color, inout float alpha) {
  if (jetStrength <= 0.0) return;
  float r = length(pos.xz);
  float y = abs(pos.y);
  if (y <= 0.6) return;

  float core = smoothstep(jetRadius, 0.0, r);
  float along = smoothstep(0.6, jetLength, y);
  float fade = smoothstep(jetLength, jetLength * 1.4, y);
  float jet = core * along * (1.0 - fade);
  if (jet <= 0.0001) return;

  vec3 jetCol = vec3(0.62, 0.84, 1.25);
  color += jetCol * jetStrength * jet * alpha;
}

const float SKYBOX_ROTATION_OFFSET = 2.35619449; // 135 deg, moves cube seam away from startup view
const float SKYBOX_ROTATION_SPEED = 0.0;         // keep skybox static to avoid seam drift on startup
const float BASE_CAMERA_YAW = 0.39269908;        // 22.5 deg startup yaw offset

vec3 sampleGalaxySeamless(vec3 dir) {
  // Equirectangular sky sampling with isotropic blur.
  // Avoid direction-axis seam blending to prevent moving vertical bands.
  vec3 n = normalize(dir);
  vec2 uv = vec2(atan(n.z, n.x) / (2.0 * PI) + 0.5,
                 0.5 - asin(clamp(n.y, -1.0, 1.0)) / PI);
  uv.x = fract(uv.x);
  uv.y = clamp(uv.y, 0.001, 0.999);

  vec2 texel = 1.0 / vec2(textureSize(galaxy, 0));
  vec3 c0 = texture(galaxy, uv).rgb;
  vec3 c1 = texture(galaxy, vec2(fract(uv.x + texel.x), uv.y)).rgb;
  vec3 c2 = texture(galaxy, vec2(fract(uv.x - texel.x), uv.y)).rgb;
  vec3 c3 = texture(galaxy, vec2(uv.x, clamp(uv.y + texel.y, 0.001, 0.999))).rgb;
  vec3 c4 = texture(galaxy, vec2(uv.x, clamp(uv.y - texel.y, 0.001, 0.999))).rgb;
  vec3 blur = c0 * 0.40 + (c1 + c2 + c3 + c4) * 0.15;

  float lum = dot(c0, vec3(0.2126, 0.7152, 0.0722));
  float maxCh = max(max(c0.r, c0.g), c0.b);
  float minCh = min(min(c0.r, c0.g), c0.b);
  float sat = maxCh - minCh;
  float starMask = smoothstep(0.42, 1.0, lum) * (1.0 - smoothstep(0.05, 0.24, sat));
  float contrastMask = smoothstep(0.03, 0.28, length(c0 - blur));
  float ridge = abs(snoise(vec3(n.x * 10.0, n.y * 22.0, n.z * 10.0)));
  float ridgeMask = smoothstep(0.58, 0.90, ridge) * (1.0 - starMask);
  float structureMask = clamp(contrastMask * 0.72 + ridgeMask * 0.38, 0.0, 1.0);

  vec3 nebula = mix(c0, blur, 0.10 + 0.62 * starMask);
  nebula = boostColor(nebula, 1.08, 1.00);
  nebula = gradeDeepSpace(nebula, structureMask, starMask);
  // Soften high-latitude blob artifacts and keep poles cool/deep.
  float northMask = 1.0 - smoothstep(0.02, 0.24, uv.y);
  float southMask = smoothstep(0.76, 0.98, uv.y);
  float poleMask = clamp(max(northMask, southMask), 0.0, 1.0);
  vec3 poleBlur = (c0 + c1 + c2 + c3 + c4) * 0.20;
  vec3 poleCool = poleBlur * vec3(0.82, 0.94, 1.08);
  nebula = mix(nebula, poleCool, poleMask * 0.58);

  float warmBlob = smoothstep(0.48, 1.02, nebula.r + nebula.g) *
                   (1.0 - smoothstep(0.24, 0.52, nebula.b));
  warmBlob *= 1.0 - starMask * 0.85;
  nebula = mix(nebula, nebula * vec3(0.62, 0.86, 1.06), warmBlob * 0.95);
  nebula = suppressWarmArtifacts(nebula);
  return clamp(nebula, vec3(0.0), vec3(5.0));
}

#ifdef SCHWARZSCHILD
// Integrate from infinity to the observer, not through the strong field.
// Six-point Gauss-Legendre with u = t(2-t) resolves grazing camera rays.
float cameraAngle(float w, float invR) {
  const vec3 nodes = vec3(0.2386191861, 0.6612093865, 0.9324695142);
  const vec3 weights = vec3(0.4679139346, 0.3607615730, 0.1713244924);
  vec3 a = 0.5 * (1.0 + nodes);
  vec3 b = 1.0 - a;
  vec3 u = 1.0 - a * a;
  vec3 v = 1.0 - b * b;
  vec3 f = a * inversesqrt(1.0 - w * w * u * u * (1.0 - invR * u));
  vec3 g = b * inversesqrt(1.0 - w * w * v * v * (1.0 - invR * v));
  return w * dot(weights, f + g);
}

vec3 arcPoint(vec2 uv, vec3 axisX, vec3 axisY) {
  vec2 p = textureLod(orbits, uv, 0.0).rg;
  return p.x * axisX + p.y * axisY;
}

void diskArc(float column, vec3 axisX, vec3 axisY, bool incoming,
             vec3 camera, inout vec3 color) {
  float texel = 1.0 / float(textureSize(orbits, 0).y);
  float outer = 1.5 * texel;
  float inner = 1.0 - 0.5 * texel;
  float start = incoming ? outer : inner;
  float end = incoming ? inner : outer;
  vec3 p = arcPoint(vec2(column, start), axisX, axisY);
  vec3 last = arcPoint(vec2(column, end), axisX, axisY);
  // A short arc curves toward the equator, so its minimum absolute
  // height is at an endpoint unless it crosses the plane.
  if (min(p.y, last.y) >= adiskHeight || max(p.y, last.y) <= -adiskHeight) return;

  bool clip = incoming && dot(camera, camera) < diskOuterRadius * diskOuterRadius;
  for (int i = 1; i <= int(diskSamples); ++i) {
    float f = float(i) / diskSamples;
    vec3 q = arcPoint(vec2(column, mix(start, end, f)), axisX, axisY);
    if (clip) {
      if (dot(q, q) > dot(camera, camera)) continue;
      p = camera;
      clip = false;
    }
    sampleDiskSegment(p, q, color, 1.0);
    p = q;
  }
}

const float critical = 2.59807621135;

float orbitColumn(float b) {
  float count = float(textureSize(orbits, 0).x) * 0.5;
  float t = b > critical ? sqrt(sqrt((b - critical) / (40.0 - critical))) : b / critical;
  return ((b > critical ? count : 0.0) + 0.5 + t * (count - 1.0)) / (2.0 * count);
}

vec3 traceColor(vec3 pos, vec3 dir) {
  float r = length(pos);
  vec3 radial = pos / r;
  vec3 normal = cross(radial, dir);
  float sine = length(normal);
  vec3 tangent = sine > 1e-7 ? cross(normal, radial) / sine : vec3(0.0);
  observerLapse = sqrt(1.0 - 1.0 / r);
  axialMomentum = normal.y * r / observerLapse;
  float b = sine * r / observerLapse;
  float column = orbitColumn(b);
  float angle = cameraAngle(b / r, 1.0 / r);
  vec3 x = cos(angle) * radial - sin(angle) * tangent;
  vec3 y = sin(angle) * radial + cos(angle) * tangent;
  float diskLimit = diskOuterRadius * inversesqrt(1.0 - 1.0 / diskOuterRadius);
  vec3 color = vec3(0.0);
  if (b < diskLimit) diskArc(column, x, y, true, pos, color);

  // Deflection changes fastest radially near the critical curve. Share the
  // foreground arc and integrate the lensed background across a pixel there.
  float cosine = -dot(radial, dir);
  float footprint = r * fovScale * cosine * cosine * cosine / (observerLapse * resolution.y);
  if (b + 0.5 * footprint <= critical) return color;
  int samples = abs(b - critical) < 2.0 * footprint ? 4 : 1;
  vec3 background = vec3(0.0);
  for (int i = 0; i < samples; ++i) {
    float impact = b + ((float(i) + 0.5) / float(samples) - 0.5) * footprint;
    if (impact <= critical) continue;
    float u = samples == 1 ? column : orbitColumn(impact);
    // Reflect the incoming arc about periapsis, including any extra windings.
    vec2 sweep = normalize(textureLod(orbits, vec2(u, 0.0), 0.0).rg);
    vec3 sky = sweep.x * x + sweep.y * y;
    vec3 reflected = sweep.y * x - sweep.x * y;
    if (impact < diskLimit) diskArc(u, sky, reflected, false, pos, background);
    sky = rotateVector(sky, vec3(0.0, 1.0, 0.0), SKYBOX_ROTATION_OFFSET);
    background += suppressWarmArtifacts(sampleGalaxySeamless(sky));
  }
  return color + background / float(samples);
}
#else
vec3 traceColor(vec3 pos, vec3 dir) {
  vec3 color = vec3(0.0);
  float alpha = 1.0;

  const int DISK_STRIDE = 1;
  vec3 segmentStart = pos;

  // Initial values
  vec3 h = cross(pos, dir);
  float h2 = dot(h, h);
  // Stop only beyond the emitting region, with extra room for wide rays to bend.
  float emissionRadius = jetStrength > 0.0 ? max(diskOuterRadius, jetLength * 1.5) : diskOuterRadius;
  float escapeRadius2 = max(emissionRadius * emissionRadius, 4.0 * h2);

  for (int i = 0; i < int(traceIterations); i++) {
    float r2 = dot(pos, pos);
    if (i % DISK_STRIDE == 0 && r2 > escapeRadius2 && dot(pos, dir) > 0.0) break;
    // Cover the distant approach without sacrificing near-horizon resolution.
    float stepSize = traceStep * max(1.0, 0.32 * sqrt(r2));
    if (renderBlackHole > 0.5) {
      // Reach event horizon
      if (r2 < 1.0) {
        return color;
      }
      if (gravatationalLensing > 0.5) {
        dir += accel(h2, pos, r2) * stepSize;
      }

      float minDistance = INFINITY;

      if (false) {
        Ring ring;
        ring.center = vec3(0.0, 0.05, 0.0);
        ring.normal = vec3(0.0, 1.0, 0.0);
        ring.innerRadius = 2.0;
        ring.outerRadius = 6.0;
        ring.rotateSpeed = 0.08;
        ringColor(pos, dir, ring, minDistance, color);
      } else {
        if (adiskEnabled > 0.5) {
          if ((i + 1) % DISK_STRIDE == 0) {
            vec3 segmentEnd = pos + dir * stepSize;
            sampleDiskSegment(segmentStart, segmentEnd, color, alpha);
            segmentStart = segmentEnd;
          }
          jetColor(pos, color, alpha);
        }
      }
    }

    pos += dir * stepSize;
  }

  // Sample skybox color
  dir = rotateVector(dir, vec3(0.0, 1.0, 0.0),
                     time * SKYBOX_ROTATION_SPEED + SKYBOX_ROTATION_OFFSET);
  color += suppressWarmArtifacts(sampleGalaxySeamless(dir)) * alpha;
  return color;
}
#endif

void main() {
  mat3 view;

  vec3 cameraPos;
  if (mouseControl > 0.5) {
    vec2 mouse = clamp(vec2(mouseX, mouseY) / resolution.xy, 0.0, 1.0) - 0.5;
    cameraPos = vec3(-cos(mouse.x * 10.0) * 15.0, mouse.y * 30.0,
                     sin(mouse.x * 10.0) * 15.0);

  } else if (frontView > 0.5) {
    cameraPos = vec3(10.0, 1.0, 10.0);
  } else if (topView > 0.5) {
    cameraPos = vec3(15.0, 15.0, 0.0);
  } else {
    vec3 basePos =
        vec3(cos(BASE_CAMERA_YAW) * camDistance, camHeight,
             sin(BASE_CAMERA_YAW) * camDistance);
    vec3 orbitPos =
        vec3(cos(camOrbitPhase + BASE_CAMERA_YAW) * camDistance, camHeight,
             sin(camOrbitPhase + BASE_CAMERA_YAW) * camDistance);
    cameraPos = mix(basePos, orbitPos, camOrbitMix);
  }

  vec3 target = vec3(0.0, 0.0, 0.0);
  view = lookAt(cameraPos, target, radians(cameraRoll));

  vec2 uv = gl_FragCoord.xy / resolution.xy - vec2(0.5);
  uv.x *= resolution.x / resolution.y;

  vec3 dir = normalize(vec3(-uv.x * fovScale, uv.y * fovScale, 1.0));
  vec3 pos = cameraPos;
  dir = view * dir;

  fragColor.rgb = traceColor(pos, dir);
}
