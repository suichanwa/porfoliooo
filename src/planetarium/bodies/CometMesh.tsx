import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Ref,
  type RefObject
} from "react";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  OctahedronGeometry,
  Points,
  ShaderMaterial,
  Vector3
} from "three";
import type { BodyData } from "../data/types";
import type { DistanceScaleMode, DistanceScaleParams } from "../utils/distanceScale";

let cometDetailChunkPromise: Promise<typeof import("./CometDetailedVisuals")> | null = null;

/**
 * Starts downloading the lazy CometDetailedVisuals chunk early (on hover, selection,
 * or mid-range approach) so it is already parsed before the camera reaches the comet.
 */
export function preloadCometDetailedVisuals() {
  if (!cometDetailChunkPromise) {
    cometDetailChunkPromise = import("./CometDetailedVisuals");
  }
  return cometDetailChunkPromise;
}

const LazyCometDetailedVisuals = lazy(() => preloadCometDetailedVisuals());

interface CometMeshProps {
  data: BodyData;
  position: Vector3;
  timeRef: RefObject<number>;
  scaleMode: DistanceScaleMode;
  scaleParams: DistanceScaleParams;
  isSelected?: boolean;
  groupRef?: Ref<Group>;
  onPointerOver?: (event: ThreeEvent<PointerEvent>) => void;
  onPointerOut?: (event: ThreeEvent<PointerEvent>) => void;
  onClick?: (event: ThreeEvent<MouseEvent>) => void;
}

// Begin lazy-loading + staggered GPU shader compilation only when actively approaching
// within ~34 units (or on selection/hover), never while zooming out to overview.
const DETAIL_PRELOAD_DISTANCE_SQ = 34 * 34;

let sharedGlintGeometry: BufferGeometry | null = null;
function getGlintGeometry(): BufferGeometry {
  if (!sharedGlintGeometry) {
    sharedGlintGeometry = new BufferGeometry();
    sharedGlintGeometry.setAttribute(
      "position",
      new BufferAttribute(new Float32Array([0, 0, 0]), 3)
    );
  }
  return sharedGlintGeometry;
}

let sharedHitboxGeometry: OctahedronGeometry | null = null;
function getHitboxGeometry(): OctahedronGeometry {
  if (!sharedHitboxGeometry) {
    sharedHitboxGeometry = new OctahedronGeometry(1, 0);
  }
  return sharedHitboxGeometry;
}

const COMET_BEACON_VERTEX_SHADER = /* glsl */ `
  uniform float uPixelRatio;
  uniform float uAlpha;

  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    if (uAlpha <= 0.004 || mvPosition.z >= -0.01) {
      gl_PointSize = 0.0;
      return;
    }
    float dist = max(1.0, -mvPosition.z);
    float projected = uPixelRatio * clamp(24.0 * (22.0 / dist), 14.0, 28.0);
    gl_PointSize = projected;
  }
`;

const COMET_BEACON_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  uniform float uAlpha;
  uniform vec3 uColor;

  void main() {
    if (uAlpha <= 0.004) discard;
    vec2 p = (gl_PointCoord - 0.5) * 2.0;
    float r = length(p);
    if (r > 1.0) discard;

    float core = exp(-r * r * 64.0);
    float halo = exp(-r * 4.6) * 0.48 * smoothstep(1.0, 0.5, r);

    vec3 col = uColor * (halo * 1.15) + vec3(0.98, 0.99, 1.0) * (core * 1.45);
    float alpha = clamp((core * 1.2 + halo) * uAlpha, 0.0, 1.0);
    if (alpha <= 0.003) discard;

    gl_FragColor = vec4(col, alpha);
  }
`;

export default function CometMesh({
  data,
  position,
  timeRef,
  scaleMode,
  scaleParams,
  isSelected = false,
  groupRef,
  onPointerOver,
  onPointerOut,
  onClick
}: CometMeshProps) {
  const { camera, gl } = useThree();
  const localGroupRef = useRef<Group | null>(null);
  const glintPointsRef = useRef<Points>(null);
  const hitboxRef = useRef<Mesh>(null);
  const worldPosRef = useMemo(() => new Vector3(), []);
  const prevCamDistSqRef = useRef<number | null>(null);
  const shouldLoadRef = useRef(isSelected);

  const [shouldLoadDetail, setShouldLoadDetail] = useState(isSelected);

  useEffect(() => {
    if (isSelected && !shouldLoadRef.current) {
      shouldLoadRef.current = true;
      void preloadCometDetailedVisuals();
      setShouldLoadDetail(true);
    }
  }, [isSelected]);

  const glintGeometry = useMemo(() => getGlintGeometry(), []);
  const hitboxGeometry = useMemo(() => getHitboxGeometry(), []);

  const glintMaterial = useMemo(
    () =>
      new ShaderMaterial({
        vertexShader: COMET_BEACON_VERTEX_SHADER,
        fragmentShader: COMET_BEACON_FRAGMENT_SHADER,
        uniforms: {
          uAlpha: { value: 1 },
          uPixelRatio: { value: Math.min(gl.getPixelRatio(), 2) },
          uColor: { value: new Color(data.render.colorFallback ?? "#bae6fd") }
        },
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending
      }),
    [gl, data.render.colorFallback]
  );

  const hitboxMaterial = useMemo(
    () =>
      new MeshBasicMaterial({
        color: new Color("#bae6fd"),
        transparent: true,
        opacity: 0,
        depthWrite: false
      }),
    []
  );

  useEffect(() => {
    return () => {
      glintMaterial.dispose();
      hitboxMaterial.dispose();
    };
  }, [glintMaterial, hitboxMaterial]);

  // Far-distance lightweight loop: only a squared-distance check + pinpoint star glint
  useFrame(() => {
    const root = localGroupRef.current;
    if (!root) return;

    root.getWorldPosition(worldPosRef);
    const camDistSq = camera.position.distanceToSquared(worldPosRef);
    const prevDistSq = prevCamDistSqRef.current;
    prevCamDistSqRef.current = camDistSq;

    // Only proximity-preload when the camera is actively closing in on the comet,
    // never when zooming quickly out into solar-system overview.
    const isApproaching = prevDistSq !== null && camDistSq < prevDistSq - 0.05;
    if (!shouldLoadRef.current && isApproaching && camDistSq < DETAIL_PRELOAD_DISTANCE_SQ) {
      shouldLoadRef.current = true;
      void preloadCometDetailedVisuals();
      setShouldLoadDetail(true);
    }

    const camDist = Math.sqrt(camDistSq);

    // Show the cheap starlight glint when far away; fade out smoothly right as volumetric coma/tails appear
    const beaconFade = shouldLoadRef.current
      ? MathUtils.smoothstep(camDist, 12.0, 24.0)
      : 1.0;

    glintMaterial.uniforms.uAlpha.value = beaconFade;
    glintMaterial.uniforms.uPixelRatio.value = Math.min(gl.getPixelRatio(), 2);

    if (glintPointsRef.current) {
      glintPointsRef.current.visible = beaconFade > 0.01;
    }

    if (hitboxRef.current) {
      const hitRadius = Math.max(0.24, Math.min(2.2, camDist * 0.022));
      hitboxRef.current.scale.setScalar(hitRadius);
    }
  });

  const setCombinedRef = (node: Group | null) => {
    localGroupRef.current = node;
    if (typeof groupRef === "function") {
      groupRef(node);
    } else if (groupRef && "current" in groupRef) {
      (groupRef as RefObject<Group | null>).current = node;
    }
  };

  return (
    <group ref={setCombinedRef} position={position}>
      {/* Lightweight 1-vertex icy starlight glint rendered immediately in overview */}
      <points
        ref={glintPointsRef}
        geometry={glintGeometry}
        material={glintMaterial}
        frustumCulled={false}
        renderOrder={5}
        raycast={() => null}
      />

      {/* Full volumetric coma + dual tails lazy-loaded & rendered ONLY when selected or nearby */}
      {shouldLoadDetail && (
        <Suspense fallback={null}>
          <LazyCometDetailedVisuals
            data={data}
            timeRef={timeRef}
            scaleMode={scaleMode}
            scaleParams={scaleParams}
            isSelected={isSelected}
            rootGroupRef={localGroupRef}
          />
        </Suspense>
      )}

      {/* Distance-scaled invisible click hitbox for effortless selection */}
      <mesh
        ref={hitboxRef}
        geometry={hitboxGeometry}
        material={hitboxMaterial}
        scale={0.28}
        onPointerOver={(event) => {
          event.stopPropagation();
          document.body.style.cursor = "pointer";
          // Warm the lazy chunk on hover so clicking immediately starts with zero fetch latency
          void preloadCometDetailedVisuals();
          onPointerOver?.(event);
        }}
        onPointerOut={(event) => {
          document.body.style.cursor = "auto";
          onPointerOut?.(event);
        }}
        onClick={(event) => {
          event.stopPropagation();
          onClick?.(event);
        }}
      />
    </group>
  );
}
