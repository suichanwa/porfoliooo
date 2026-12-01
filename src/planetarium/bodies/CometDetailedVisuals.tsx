import { useEffect, useMemo, useRef, type RefObject } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import {
  AdditiveBlending,
  Color,
  DoubleSide,
  Group,
  MathUtils,
  Matrix4,
  Mesh,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  Vector3
} from "three";
import type { BodyData } from "../data/types";
import type { DistanceScaleMode, DistanceScaleParams } from "../utils/distanceScale";
import {
  getHeliocentricDistanceAu,
  getOrbitPosition
} from "../orbits/orbitMath";

export interface CometDetailedVisualsProps {
  data: BodyData;
  timeRef: RefObject<number>;
  scaleMode: DistanceScaleMode;
  scaleParams: DistanceScaleParams;
  isSelected: boolean;
  rootGroupRef: RefObject<Group | null>;
}

const DETAIL_FADE_NEAR = 14.0;
const DETAIL_FADE_FAR = 26.0;
const DETAIL_CUTOFF_SQ = (DETAIL_FADE_FAR + 1.0) * (DETAIL_FADE_FAR + 1.0);

const COMA_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/**
 * Pure analytical, zero-grain dreamy comet coma (Moffat optical glow):
 * Luminous star-like pearl-white heart melting seamlessly into a silky pastel
 * ice-blue atmospheric halo — infinitely smooth at any zoom level.
 */
const COMA_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  uniform float uTime;
  uniform float uIntensity;
  uniform vec3 uCoreColor;
  uniform vec3 uInnerColor;
  uniform vec3 uHaloColor;

  varying vec2 vUv;

  void main() {
    vec2 p = (vUv - 0.5) * 2.0;
    float r = length(p);
    if (r > 1.0 || uIntensity <= 0.002) discard;

    // Ultra-soft quartic boundary taper so the quad edge is completely invisible
    float edgeMask = smoothstep(1.0, 0.15, r);
    edgeMask = edgeMask * edgeMask;

    // Gentle living shimmer (completely smooth, zero noise/grain)
    float breath = 0.97 + 0.03 * sin(uTime * 1.15);

    // Pure analytical multi-scale optical bloom (pinpoint star + pearlescent coma + dreamy aura)
    float starCore = pow(1.0 + r * r * 140.0, -2.35) * breath;
    float pearlComa = pow(1.0 + r * r * 22.0, -1.85) * 0.62;
    float dreamyAura = pow(1.0 + r * r * 4.2, -1.55) * 0.28;

    vec3 col = mix(uHaloColor, uInnerColor, smoothstep(0.08, 0.55, pearlComa * 1.35));
    col = mix(col, uCoreColor, clamp(starCore * 1.3 + pearlComa * 0.42, 0.0, 1.0));

    float lum = (starCore * 1.15 + pearlComa + dreamyAura) * edgeMask;
    float alpha = (1.0 - exp(-lum * 1.5)) * uIntensity;
    if (alpha <= 0.001) discard;

    gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
  }
`;

/**
 * Smooth 3D Axial-Billboard Curved Ribbon Vertex Shader:
 * Expands a single 56-segment curved silk ribbon strictly perpendicular to BOTH the 3D
 * tail spine and camera ray — zero crossed-plane seams, zero edge-on kinks, always silky.
 */
const TAIL_RIBBON_VERTEX_SHADER = /* glsl */ `
  uniform float uLength;
  uniform float uStartWidth;
  uniform float uEndWidth;
  uniform float uWidthPower;
  uniform float uAngleSlope;
  uniform float uCurveBend;
  uniform float uNoseOffset;

  varying vec2 vUv;
  varying float vAlong;
  varying float vRawY;
  varying float vViewFade;
  varying float vLagSign;

  void main() {
    vUv = uv;
    vRawY = uv.y;

    float s = mix(-uNoseOffset, 1.0, uv.y);
    float t = max(0.0, s);
    vAlong = t;

    float sideSign = (uv.x - 0.5) * 2.0;

    // Graceful sweeping 3D curve in orthonormal tail frame (+Y = anti-solar, +X = orbital lag)
    vec3 spineLocal = vec3(
      (uAngleSlope * t + uCurveBend * t * t) * uLength,
      s * uLength,
      0.0
    );
    vec3 tangentLocal = normalize(vec3(
      uAngleSlope + 2.0 * uCurveBend * t,
      1.0,
      0.0
    ));

    vec3 spineView = (modelViewMatrix * vec4(spineLocal, 1.0)).xyz;
    vec3 tangentView = normalize((modelViewMatrix * vec4(tangentLocal, 0.0)).xyz);
    vec3 lagView = normalize((modelViewMatrix * vec4(1.0, 0.0, 0.0, 0.0)).xyz);
    vec3 viewDir = normalize(-spineView);

    vec3 rightVec = cross(tangentView, viewDir);
    float sinViewAngle = length(rightVec);
    vec3 rightDir = sinViewAngle > 1e-4 ? (rightVec / sinViewAngle) : vec3(1.0, 0.0, 0.0);

    // View-independent curve orientation (> 0 = trailing dust fan, < 0 = leading outer bow)
    vLagSign = clamp(dot(rightDir, lagView) * 2.5, -1.0, 1.0);
    vViewFade = smoothstep(0.05, 0.28, sinViewAngle);

    // Seamless rounded teardrop wrap right around the coma head
    float noseRound = smoothstep(0.0, max(0.07, uNoseOffset * 2.4), uv.y);
    float halfWidth = mix(uStartWidth, uEndWidth, pow(t, uWidthPower)) * mix(0.42, 1.0, noseRound);

    vec3 finalViewPos = spineView + rightDir * (sideSign * halfWidth);
    gl_Position = projectionMatrix * vec4(finalViewPos, 1.0);
  }
`;

/**
 * Pure Analytical Velvet-Silk Comet Tail Shader (ZERO grain, ZERO hash noise!):
 * Shared by both tails (1 compiled GLSL program total across all comets):
 * - uMode = 1.0 (Dust Fan): Dreamy, airbrushed milky-ivory & warm pearl brush-stroke fan
 *   with a soft luminous outer bow and wide ethereal trailing mist (1997 Hale-Bopp feel).
 * - uMode = 0.0 (Ion Veil): Translucent, silky sky-blue / sapphire aurora plume drifting
 *   straight off the coma with gentle liquid-silk harmonic waves (zero pixel grain).
 */
const TAIL_RIBBON_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  uniform float uTime;
  uniform float uOpacity;
  uniform float uMode; // 0.0 = dreamy sapphire ion veil, 1.0 = velvety milky-pearl dust fan
  uniform float uLengthDecay;
  uniform float uFlowSpeed;
  uniform vec3 uHeadColor;
  uniform vec3 uMidColor;
  uniform vec3 uTipColor;

  varying vec2 vUv;
  varying float vAlong;
  varying float vRawY;
  varying float vViewFade;
  varying float vLagSign;

  void main() {
    if (uOpacity <= 0.002 || vViewFade <= 0.002) discard;

    float along = clamp(vAlong, 0.0, 1.0);
    float xSigned = (vUv.x - 0.5) * 2.0;
    float across = abs(xSigned);

    // Seamless luminous wrap out of the coma head (no pinch, no seam)
    float headWrap = smoothstep(0.0, 0.065, vRawY);
    // Long, dreamy, airbrushed fade into the dark starry sky
    float lengthFade = exp(-along * uLengthDecay) * smoothstep(1.0, 0.45, along);
    // Invisible silky ribbon edges
    float edgeGuard = smoothstep(1.0, 0.22, across);
    edgeGuard = edgeGuard * edgeGuard;

    float crossProfile;
    float silkBreath;

    if (uMode > 0.5) {
      // === DUST FAN: Pure velvety, airbrushed milky-pearl brush stroke ===
      float curveX = xSigned * (abs(vLagSign) > 0.05 ? vLagSign : 1.0);
      float shiftedX = curveX + 0.14 * smoothstep(0.06, 0.80, along);
      // Sleek luminous convex bow on the leading side, wide dreamy feathering on the trailing side
      float sigma = shiftedX < 0.0 ? 0.30 : 0.62;
      float velvetFan = exp(-0.5 * (shiftedX / sigma) * (shiftedX / sigma));
      // Soft glowing inner heart near the coma melting smoothly into the broad plume
      float brightCore = exp(-shiftedX * shiftedX * 10.5) * 0.42 * exp(-along * 2.2);
      crossProfile = (velvetFan * 0.86 + brightCore) * edgeGuard;

      // Ultra-gentle silk shimmer (no high-frequency grain!)
      silkBreath = 0.96 + 0.04 * sin(along * 4.5 - shiftedX * 2.2 - uTime * uFlowSpeed);
    } else {
      // === ION VEIL: Dreamy, ethereal sapphire/sky-blue aurora plume ===
      // Soft luminous central stream + wide translucent pastel blue mist
      float coreStream = exp(-across * across * 6.8);
      float softAura = exp(-across * across * 1.9) * 0.46;
      crossProfile = (coreStream * 0.68 + softAura) * edgeGuard;

      // Liquid-silk aurora harmonics (completely smooth, zero grainy hash noise!)
      float wave1 = sin(xSigned * 4.2 + along * 3.0 - uTime * uFlowSpeed);
      float wave2 = sin(xSigned * 7.5 - along * 4.2 - uTime * (uFlowSpeed * 1.3));
      float silk = 0.5 + 0.5 * (0.65 * wave1 + 0.35 * wave2);
      silkBreath = mix(1.0, 0.86 + 0.24 * silk, smoothstep(0.06, 0.38, along));
    }

    // Dreamy 3-stop astrophotography color ramp
    vec3 col = mix(uHeadColor, uMidColor, smoothstep(0.05, 0.40, along));
    col = mix(col, uTipColor, smoothstep(0.36, 0.92, along));

    float density = headWrap * lengthFade * crossProfile * silkBreath * vViewFade;
    // Silky filmic curve keeps luminance glowing and soft without harsh flat clipping
    float alpha = 1.0 - exp(-density * uOpacity * 1.85);
    if (alpha <= 0.001) discard;

    gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
  }
`;

// Shared singleton geometries allocated lazily on first comet close-up / selection
let sharedComaGeometry: PlaneGeometry | null = null;
let sharedTailRibbonGeometry: PlaneGeometry | null = null;

function getSharedComaGeometry(): PlaneGeometry {
  if (!sharedComaGeometry) {
    sharedComaGeometry = new PlaneGeometry(2, 2);
  }
  return sharedComaGeometry;
}

function getSharedTailRibbonGeometry(): PlaneGeometry {
  if (!sharedTailRibbonGeometry) {
    // Silky 56-segment curved ribbon (ultra-smooth curvature even up close)
    sharedTailRibbonGeometry = new PlaneGeometry(1, 1, 2, 56);
  }
  return sharedTailRibbonGeometry;
}

export default function CometDetailedVisuals({
  data,
  timeRef,
  scaleMode,
  scaleParams,
  isSelected,
  rootGroupRef
}: CometDetailedVisualsProps) {
  const { camera, gl, scene } = useThree();
  const detailGroupRef = useRef<Group>(null);
  const comaRef = useRef<Mesh>(null);
  const ionTailGroupRef = useRef<Group>(null);
  const ionMeshRef = useRef<Mesh>(null);
  const dustTailGroupRef = useRef<Group>(null);
  const fadeRef = useRef(0);
  const shadersReadyRef = useRef(false);

  const worldPosRef = useMemo(() => new Vector3(), []);
  const prevOrbitPosRef = useMemo(() => new Vector3(), []);
  const antiSolarDirRef = useMemo(() => new Vector3(), []);
  const lagDirRef = useMemo(() => new Vector3(), []);
  const sideDirRef = useMemo(() => new Vector3(), []);
  const basisMatrixRef = useMemo(() => new Matrix4(), []);
  const tailQuatRef = useMemo(() => new Quaternion(), []);

  const isHaleBopp = data.id === "halebopp";
  const sizeBoost = isHaleBopp ? 1.22 : 1.0;

  const comaGeometry = useMemo(() => getSharedComaGeometry(), []);
  const tailRibbonGeometry = useMemo(() => getSharedTailRibbonGeometry(), []);

  const comaMaterial = useMemo(
    () =>
      new ShaderMaterial({
        vertexShader: COMA_VERTEX_SHADER,
        fragmentShader: COMA_FRAGMENT_SHADER,
        uniforms: {
          uTime: { value: 0 },
          uIntensity: { value: 0 },
          uCoreColor: { value: new Color("#ffffff") },
          uInnerColor: { value: new Color(isHaleBopp ? "#eef5ff" : "#e0f2fe") },
          uHaloColor: { value: new Color(isHaleBopp ? "#7eb2ff" : "#60a5fa") }
        },
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending
      }),
    [isHaleBopp]
  );

  // Ethereal, dreamy sapphire/sky-blue straight Ion aurora veil
  const ionTailMaterial = useMemo(
    () =>
      new ShaderMaterial({
        vertexShader: TAIL_RIBBON_VERTEX_SHADER,
        fragmentShader: TAIL_RIBBON_FRAGMENT_SHADER,
        uniforms: {
          uTime: { value: 0 },
          uOpacity: { value: 0 },
          uMode: { value: 0.0 },
          uLength: { value: 2.9 * sizeBoost },
          uStartWidth: { value: 0.065 * sizeBoost },
          uEndWidth: { value: (isHaleBopp ? 0.36 : 0.32) * sizeBoost },
          uWidthPower: { value: 0.84 },
          uAngleSlope: { value: 0.0 },
          uCurveBend: { value: 0.0 },
          uNoseOffset: { value: 0.024 },
          uLengthDecay: { value: 1.72 },
          uFlowSpeed: { value: 0.55 },
          uHeadColor: { value: new Color("#d8ebff") },
          uMidColor: { value: new Color(isHaleBopp ? "#5b96f5" : "#4da6ff") },
          uTipColor: { value: new Color("#1d3f94") }
        },
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
        blending: AdditiveBlending
      }),
    [isHaleBopp, sizeBoost]
  );

  // Velvety, sweeping milky-ivory & warm pearl Dust fan (1997 Hale-Bopp astrophotography feel)
  const dustTailMaterial = useMemo(
    () =>
      new ShaderMaterial({
        vertexShader: TAIL_RIBBON_VERTEX_SHADER,
        fragmentShader: TAIL_RIBBON_FRAGMENT_SHADER,
        uniforms: {
          uTime: { value: 0 },
          uOpacity: { value: 0 },
          uMode: { value: 1.0 },
          uLength: { value: 2.65 * sizeBoost },
          uStartWidth: { value: 0.08 * sizeBoost },
          uEndWidth: { value: (isHaleBopp ? 0.84 : 0.62) * sizeBoost },
          uWidthPower: { value: 0.72 },
          uAngleSlope: { value: isHaleBopp ? 0.27 : 0.21 },
          uCurveBend: { value: isHaleBopp ? 0.22 : 0.16 },
          uNoseOffset: { value: 0.036 },
          uLengthDecay: { value: 1.88 },
          uFlowSpeed: { value: 0.22 },
          uHeadColor: { value: new Color("#fffef9") },
          uMidColor: { value: new Color("#ede7de") },
          uTipColor: { value: new Color("#8a95b4") }
        },
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
        blending: AdditiveBlending
      }),
    [isHaleBopp, sizeBoost]
  );

  // Staggered non-blocking GPU shader warmup (1 program per animation frame)
  useEffect(() => {
    const comaMesh = comaRef.current;
    const ionMesh = ionMeshRef.current;
    if (!comaMesh || !ionMesh) return;

    let cancelled = false;
    let raf1 = 0;
    let raf2 = 0;
    shadersReadyRef.current = false;

    const compileOne = (target: Mesh) =>
      typeof gl.compileAsync === "function"
        ? gl.compileAsync(target, camera, scene)
        : Promise.resolve().then(() => {
            gl.compile(target, camera, scene);
          });

    raf1 = requestAnimationFrame(() => {
      if (cancelled) return;
      void compileOne(comaMesh)
        .catch(() => undefined)
        .then(() => {
          if (cancelled) return;
          raf2 = requestAnimationFrame(() => {
            if (cancelled) return;
            void compileOne(ionMesh)
              .catch(() => undefined)
              .then(() => {
                if (!cancelled) {
                  shadersReadyRef.current = true;
                }
              });
          });
        });
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [gl, camera, scene, comaMaterial, ionTailMaterial, dustTailMaterial]);

  useEffect(() => {
    return () => {
      comaMaterial.dispose();
      ionTailMaterial.dispose();
      dustTailMaterial.dispose();
    };
  }, [comaMaterial, ionTailMaterial, dustTailMaterial]);

  useFrame((state, delta) => {
    const root = rootGroupRef.current;
    const detailGroup = detailGroupRef.current;
    if (!root || !detailGroup) return;

    if (!shadersReadyRef.current) {
      detailGroup.visible = false;
      return;
    }

    root.getWorldPosition(worldPosRef);
    const camDistSq = camera.position.distanceToSquared(worldPosRef);

    if (camDistSq > DETAIL_CUTOFF_SQ && fadeRef.current < 0.005) {
      detailGroup.visible = false;
      return;
    }

    const camDist = Math.sqrt(camDistSq);
    const distFade = 1.0 - MathUtils.smoothstep(camDist, DETAIL_FADE_NEAR, DETAIL_FADE_FAR);
    const targetFade = isSelected
      ? Math.max(distFade, camDist < DETAIL_FADE_FAR ? 1.0 : 0.0)
      : distFade;

    fadeRef.current = MathUtils.damp(
      fadeRef.current,
      targetFade,
      7.0,
      Math.min(delta, 0.05)
    );

    if (fadeRef.current < 0.005) {
      detailGroup.visible = false;
      return;
    }

    detailGroup.visible = true;

    const elapsed = state.clock.elapsedTime;
    const simDays = timeRef.current;
    const lodAlpha = fadeRef.current;

    const rAu = data.orbit ? getHeliocentricDistanceAu(data.orbit, simDays) : 1.0;
    const solarProximity = 1.0 - MathUtils.smoothstep(rAu, 0.65, isHaleBopp ? 12.0 : 8.5);
    const periFlare = MathUtils.clamp(1.2 / (rAu * rAu + 0.45), 0, 1.0);
    const activity = MathUtils.lerp(
      0.74,
      1.0,
      MathUtils.clamp(solarProximity * 0.65 + periFlare * 0.45, 0, 1.0)
    );

    // 1. Silky, luminous Moffat coma head
    if (comaRef.current) {
      comaRef.current.quaternion.copy(camera.quaternion);
      const comaRadius = (0.23 + activity * 0.09) * sizeBoost;
      comaRef.current.scale.setScalar(comaRadius);
      comaMaterial.uniforms.uTime.value = elapsed;
      comaMaterial.uniforms.uIntensity.value = (0.88 + activity * 0.12) * lodAlpha;
    }

    // 2. Smooth axial-billboard curved silk ribbons
    if (ionTailGroupRef.current && dustTailGroupRef.current && worldPosRef.lengthSq() > 1e-6) {
      antiSolarDirRef.copy(worldPosRef).normalize();

      if (data.orbit) {
        const dtStep = Math.max(0.35, Math.min(3.5, rAu * 0.4));
        getOrbitPosition(
          data.orbit,
          simDays - dtStep,
          scaleMode,
          scaleParams,
          prevOrbitPosRef,
          false,
          data
        );
        lagDirRef.copy(prevOrbitPosRef).sub(worldPosRef);
        lagDirRef.addScaledVector(
          antiSolarDirRef,
          -lagDirRef.dot(antiSolarDirRef)
        );
        if (lagDirRef.lengthSq() < 1e-8) {
          lagDirRef.set(1, 0, 0);
          lagDirRef.addScaledVector(
            antiSolarDirRef,
            -lagDirRef.dot(antiSolarDirRef)
          );
        }
        lagDirRef.normalize();
      } else {
        lagDirRef.set(1, 0, 0);
        lagDirRef.addScaledVector(
          antiSolarDirRef,
          -lagDirRef.dot(antiSolarDirRef)
        ).normalize();
      }

      sideDirRef.crossVectors(lagDirRef, antiSolarDirRef).normalize();
      basisMatrixRef.makeBasis(lagDirRef, antiSolarDirRef, sideDirRef);
      tailQuatRef.setFromRotationMatrix(basisMatrixRef);

      const ionLength = (2.1 + activity * 1.25) * sizeBoost;
      ionTailGroupRef.current.quaternion.copy(tailQuatRef);
      ionTailMaterial.uniforms.uTime.value = elapsed;
      ionTailMaterial.uniforms.uLength.value = ionLength;
      ionTailMaterial.uniforms.uStartWidth.value = (0.055 + activity * 0.02) * sizeBoost;
      ionTailMaterial.uniforms.uEndWidth.value =
        ((isHaleBopp ? 0.34 : 0.30) + activity * 0.14) * sizeBoost;
      ionTailMaterial.uniforms.uOpacity.value =
        ((isHaleBopp ? 0.24 : 0.30) + activity * 0.12) * lodAlpha;

      const dustLength = (1.95 + activity * 1.20) * sizeBoost;
      dustTailGroupRef.current.quaternion.copy(tailQuatRef);
      dustTailMaterial.uniforms.uTime.value = elapsed;
      dustTailMaterial.uniforms.uLength.value = dustLength;
      dustTailMaterial.uniforms.uStartWidth.value = (0.072 + activity * 0.024) * sizeBoost;
      dustTailMaterial.uniforms.uEndWidth.value =
        ((isHaleBopp ? 0.76 : 0.56) + activity * 0.22) * sizeBoost;
      dustTailMaterial.uniforms.uOpacity.value =
        ((isHaleBopp ? 0.48 : 0.40) + activity * 0.20) * lodAlpha;
    }
  });

  return (
    <group ref={detailGroupRef} visible={false}>
      {/* Silky Moffat-glow pearl coma head */}
      <mesh
        ref={comaRef}
        geometry={comaGeometry}
        material={comaMaterial}
        renderOrder={4}
        raycast={() => null}
      />

      {/* Dreamy sapphire/sky-blue Ion aurora veil */}
      <group ref={ionTailGroupRef}>
        <mesh
          ref={ionMeshRef}
          geometry={tailRibbonGeometry}
          material={ionTailMaterial}
          renderOrder={2}
          frustumCulled={false}
          raycast={() => null}
        />
      </group>

      {/* Velvety sweeping milky-pearl Dust fan */}
      <group ref={dustTailGroupRef}>
        <mesh
          geometry={tailRibbonGeometry}
          material={dustTailMaterial}
          renderOrder={3}
          frustumCulled={false}
          raycast={() => null}
        />
      </group>
    </group>
  );
}
