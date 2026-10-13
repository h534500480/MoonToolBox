<!-- 功能说明：显示相机相对 ROS XYZ 轴的方向，点击轴端对齐视角，拖动圆盘旋转主视图。 -->
<script setup lang="ts">
import { computed, ref } from "vue";
import * as THREE from "three";
const props = defineProps<{ quaternion: [number, number, number, number] }>();
const emit = defineEmits<{ snap: [axis: 'x' | 'y' | 'z', sign: number]; rotate: [dx: number, dy: number] }>();
const points = computed(() => {
  const inverse = new THREE.Quaternion(...props.quaternion).invert();
  return ([['x', '#d96a61'], ['y', '#70a879'], ['z', '#658ec4']] as const).flatMap(([axis, color], index) =>
    [1, -1].map(sign => {
      const vector = new THREE.Vector3(index === 0 ? sign : 0, index === 1 ? sign : 0, index === 2 ? sign : 0).applyQuaternion(inverse);
      return { axis, color, sign, x: 45 + vector.x * 29, y: 45 - vector.y * 29, depth: vector.z };
    }));
});
const drag = ref<{ x: number; y: number; moved: boolean } | null>(null);
let suppressSnap = false;
function beginDrag(event: PointerEvent) {
  suppressSnap = false;
  drag.value = { x: event.clientX, y: event.clientY, moved: false };
  if (!(event.target as HTMLElement).closest('button'))
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
}
function move(event: PointerEvent) {
  if (!drag.value) return;
  const dx = event.clientX - drag.value.x, dy = event.clientY - drag.value.y;
  if (Math.abs(dx) + Math.abs(dy) > 1) {
    if (!drag.value.moved) (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    drag.value.moved = true;
    emit('rotate', dx, dy);
  }
  drag.value.x = event.clientX;
  drag.value.y = event.clientY;
}
function endDrag() {
  suppressSnap = !!drag.value?.moved;
  drag.value = null;
}
function snap(axis: 'x' | 'y' | 'z', sign: number) {
  if (suppressSnap) { suppressSnap = false; return; }
  emit('snap', axis, sign);
}
</script>
<template>
  <div class="view-axis glass" aria-label="三维视角坐标轴" @pointerdown="beginDrag" @pointermove="move" @pointerup="endDrag" @pointercancel="endDrag">
    <span class="view-axis-hub"></span>
    <button v-for="point in points" :key="`${point.axis}${point.sign}`" type="button"
      :style="{ left: `${point.x}px`, top: `${point.y}px`, background: point.color, opacity: point.depth < 0 ? .48 : 1, zIndex: point.depth < 0 ? 1 : 2 }"
      :aria-label="`${point.sign > 0 ? '正' : '负'}${point.axis.toUpperCase()} 视角`"
      @click.stop="snap(point.axis, point.sign)">
      {{ point.sign > 0 ? point.axis.toUpperCase() : '·' }}
    </button>
  </div>
</template>
<style scoped>
.view-axis { position: relative; width: 90px; height: 90px; min-width: 90px; min-height: 90px; max-width: 90px; max-height: 90px; flex: none; aspect-ratio: 1; overflow: hidden; border-radius: 50%; touch-action: none; cursor: grab; user-select: none; }
.view-axis:active { cursor: grabbing; }
.view-axis-hub { position: absolute; width: 6px; height: 6px; left: 42px; top: 42px; border-radius: 50%; background: #73776d; }
.view-axis button { position: absolute; width: 23px; height: 23px; min-width: 23px; min-height: 23px; max-width: 23px; max-height: 23px; aspect-ratio: 1; margin: -11.5px 0 0 -11.5px; padding: 0; border: 1px solid #fffc; border-radius: 50%; color: white; font-size: 11px; font-weight: 700; box-shadow: 0 2px 5px #4a48442b; cursor: pointer; }
.view-axis button:hover { transform: scale(1.15); }
</style>
