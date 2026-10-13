// 功能说明：将离线导航栅格分块贴在 ROS XY 平面，并仅更新被画笔修改的纹理块。
import * as THREE from 'three';
import { classifyPixel, type RasterDocument, type RasterVisualState } from '../mapping/rasterMap';

const TILE_SIZE = 512;
const COLORS = {
  occupied: [42, 48, 54],
  free: [224, 240, 223],
  unknown: [159, 156, 147],
} as const;
interface RasterTile {
  x: number;
  y: number;
  width: number;
  height: number;
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  texture: THREE.CanvasTexture;
  context: CanvasRenderingContext2D;
  image: ImageData;
}

/** 地图灰度数据留在编辑器；场景只持有可释放的分块纹理和拾取几何。 */
export function createRasterLayer(scene: THREE.Scene) {
  let root: THREE.Group | null = null;
  let source: RasterDocument | null = null;
  let pixelRevision = -1;
  const tiles: RasterTile[] = [];

  const colorCell = (tile: RasterTile, localX: number, localY: number) => {
    if (!source) return;
    const sourceIndex = (tile.y + localY) * source.width + tile.x + localX;
    const color = COLORS[classifyPixel(source.pixels[sourceIndex], source.metadata)];
    const offset = (localY * tile.width + localX) * 4;
    tile.image.data[offset] = color[0];
    tile.image.data[offset + 1] = color[1];
    tile.image.data[offset + 2] = color[2];
    tile.image.data[offset + 3] = 255;
  };
  const redrawTile = (tile: RasterTile, dirty?: [number, number, number, number]) => {
    const left = Math.max(tile.x, dirty?.[0] ?? tile.x);
    const top = Math.max(tile.y, dirty?.[1] ?? tile.y);
    const right = Math.min(tile.x + tile.width - 1, dirty?.[2] ?? tile.x + tile.width - 1);
    const bottom = Math.min(tile.y + tile.height - 1, dirty?.[3] ?? tile.y + tile.height - 1);
    if (left > right || top > bottom) return;
    for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++)
      colorCell(tile, x - tile.x, y - tile.y);
    tile.context.putImageData(tile.image, 0, 0, left - tile.x, top - tile.y,
      right - left + 1, bottom - top + 1);
    tile.texture.needsUpdate = true;
  };
  const dispose = () => {
    if (root) scene.remove(root);
    for (const tile of tiles) {
      tile.mesh.geometry.dispose();
      tile.mesh.material.dispose();
      tile.texture.dispose();
    }
    tiles.length = 0;
    root = null;
    source = null;
    pixelRevision = -1;
  };
  const createTile = (doc: RasterDocument, x: number, y: number): RasterTile => {
    const width = Math.min(TILE_SIZE, doc.width - x);
    const height = Math.min(TILE_SIZE, doc.height - y);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw Error('三维主视图无法创建栅格纹理');
    const image = context.createImageData(width, height);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.LinearFilter;
    const resolution = doc.metadata.resolution;
    const geometry = new THREE.PlaneGeometry(width * resolution, height * resolution);
    const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, opacity: 0.92,
      side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set((x + width / 2) * resolution,
      (doc.height - y - height / 2) * resolution, 0);
    root!.add(mesh);
    return { x, y, width, height, mesh, texture, context, image };
  };
  const update = (state: RasterVisualState | null | undefined) => {
    const doc = state?.document ?? null;
    if (!doc) { if (source) dispose(); return; }
    if (source !== doc) {
      dispose();
      source = doc;
      root = new THREE.Group();
      root.position.set(doc.metadata.origin[0], doc.metadata.origin[1], 0.04);
      root.rotation.z = doc.metadata.origin[2];
      for (let y = 0; y < doc.height; y += TILE_SIZE)
        for (let x = 0; x < doc.width; x += TILE_SIZE) {
          const tile = createTile(doc, x, y);
          tiles.push(tile);
          redrawTile(tile);
        }
      scene.add(root);
      pixelRevision = state?.pixelRevision ?? 0;
      return;
    }
    if (pixelRevision === state?.pixelRevision) return;
    for (const tile of tiles) redrawTile(tile, state?.dirty);
    pixelRevision = state?.pixelRevision ?? pixelRevision;
  };
  const cellFromRay = (raycaster: THREE.Raycaster): [number, number] | null => {
    if (!source || !tiles.length) return null;
    const hits = raycaster.intersectObjects(tiles.map(tile => tile.mesh), false);
    const hit = hits[0];
    if (!hit?.uv) return null;
    const tile = tiles.find(item => item.mesh === hit.object);
    if (!tile) return null;
    const x = tile.x + Math.min(tile.width - 1, Math.floor(hit.uv.x * tile.width));
    const y = tile.y + Math.min(tile.height - 1, Math.floor((1 - hit.uv.y) * tile.height));
    return [x, y];
  };
  const center = () => root && source ? root.localToWorld(new THREE.Vector3(
    source.width * source.metadata.resolution / 2,
    source.height * source.metadata.resolution / 2, 0)) : null;
  return { update, dispose, cellFromRay, center };
}
