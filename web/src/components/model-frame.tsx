'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { ProblemMessage } from '@/components/problem-message';
import { cn } from '@/lib/utils';

/**
 * A 3D model shown in the page, to turn and zoom. A short-lived link to the view COAL made from a
 * STEP file is fetched, as `PdfFrame` fetches a PDF, and drawn with three.js, which is loaded only
 * when a model is shown. It fills the box it is put in: give it a height, or `flex-1` in a column.
 * The view is a picture of the model: the STEP file is the document.
 */
export function ModelFrame({
  cacheKey,
  getUrl,
  title,
  className,
}: {
  /** One view, one key: the same version is fetched once. */
  cacheKey: string;
  getUrl: () => Promise<string | null>;
  title: string;
  className?: string;
}) {
  const t = useTranslations('model');
  const holder = useRef<HTMLDivElement>(null);
  const [drawError, setDrawError] = useState<Error | null>(null);
  const view = useQuery({
    queryKey: ['model-view', cacheKey],
    queryFn: async () => {
      const url = await getUrl();
      if (!url) return null;
      const response = await fetch(url);
      if (!response.ok) throw new Error(t('notOpened'));
      return response.arrayBuffer();
    },
    staleTime: Infinity,
  });
  const bytes = view.data;

  useEffect(() => {
    const element = holder.current;
    if (!bytes || !element) return;
    let stop: (() => void) | undefined;
    let gone = false;
    draw(element, bytes)
      .then((dispose) => {
        if (gone) dispose();
        else stop = dispose;
      })
      .catch((error: unknown) => {
        if (!gone) setDrawError(error instanceof Error ? error : new Error(String(error)));
      });
    return () => {
      gone = true;
      stop?.();
    };
  }, [bytes]);

  if (view.isPending) return <p className="empty-note">{t('loading')}</p>;
  if (view.error || drawError) return <ProblemMessage error={view.error ?? drawError} />;
  if (!bytes) return <p className="empty-note">{t('none')}</p>;
  return (
    <div className={cn('surface flex min-h-96 flex-col overflow-hidden', className)}>
      <div
        ref={holder}
        role="img"
        aria-label={title}
        className="min-h-80 flex-1 cursor-grab touch-none text-foreground active:cursor-grabbing"
      />
      <p className="px-4 py-2 text-xs text-muted-foreground">{t('howToTurn')}</p>
    </div>
  );
}

/** Draws the model into the element and returns what undoes it. */
async function draw(element: HTMLElement, bytes: ArrayBuffer): Promise<() => void> {
  const [three, { GLTFLoader }, { OrbitControls }] = await Promise.all([
    import('three'),
    import('three/examples/jsm/loaders/GLTFLoader.js'),
    import('three/examples/jsm/controls/OrbitControls.js'),
  ]);
  const gltf = await new GLTFLoader().parseAsync(bytes.slice(0), '');

  // The box behind it shows through, so the view takes the page's own ground.
  const renderer = new three.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  element.append(renderer.domElement);
  renderer.domElement.style.display = 'block';

  const scene = new three.Scene();
  scene.add(gltf.scene);
  scene.add(new three.HemisphereLight(0xffffff, 0x8a8f98, 1.3));
  const sun = new three.DirectionalLight(0xffffff, 2.4);
  scene.add(sun);

  // The model's edges are drawn in the page's own ink, so a flat face seen head-on still has a
  // shape: every edge where two faces meet at more than a slight angle.
  const ink = new three.LineBasicMaterial({
    color: new three.Color(getComputedStyle(element).color),
    transparent: true,
    opacity: 0.55,
  });
  const edges: InstanceType<typeof three.EdgesGeometry>[] = [];
  gltf.scene.traverse((object) => {
    if (!(object instanceof three.Mesh)) return;
    const outline = new three.EdgesGeometry(object.geometry as never, 25);
    edges.push(outline);
    object.add(new three.LineSegments(outline, ink));
  });

  // CAD models stand on the XY plane with Z up; fit the whole model in view, seen from a corner.
  const box = new three.Box3().setFromObject(gltf.scene);
  const centre = box.getCenter(new three.Vector3());
  const radius = Math.max(box.getBoundingSphere(new three.Sphere()).radius, 1e-6);
  const camera = new three.PerspectiveCamera(35, 1, radius / 100, radius * 100);
  camera.up.set(0, 0, 1);
  const distance = (radius / Math.sin((camera.fov * Math.PI) / 360)) * 1.1;
  camera.position
    .copy(centre)
    .add(new three.Vector3(1, -1, 0.8).normalize().multiplyScalar(distance));

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.copy(centre);
  controls.minDistance = radius / 20;
  controls.maxDistance = radius * 20;
  controls.update();

  const render = () => {
    // The light comes from beside the eye, so the side being looked at is never in the dark.
    sun.position.copy(camera.position).add(new three.Vector3(radius, radius, radius * 2));
    renderer.render(scene, camera);
  };
  const fit = () => {
    const width = Math.max(element.clientWidth, 1);
    const height = Math.max(element.clientHeight, 1);
    renderer.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    render();
  };
  controls.addEventListener('change', render);
  const resized = new ResizeObserver(fit);
  resized.observe(element);
  fit();

  return () => {
    resized.disconnect();
    controls.dispose();
    scene.traverse((object) => {
      if (object instanceof three.Mesh) {
        (object.geometry as { dispose(): void }).dispose();
        const materials = (
          Array.isArray(object.material) ? object.material : [object.material]
        ) as { dispose(): void }[];
        for (const material of materials) material.dispose();
      }
    });
    for (const outline of edges) outline.dispose();
    ink.dispose();
    renderer.dispose();
    renderer.domElement.remove();
  };
}
