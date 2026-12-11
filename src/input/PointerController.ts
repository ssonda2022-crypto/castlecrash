import * as THREE from 'three';
import { SlotSelection } from '../sim/types';

export interface PointerHandlers {
  onPan: (dxScreen: number, dyScreen: number) => void;
  onZoom: (factor: number) => void;
  onClickRay: (ndcX: number, ndcY: number) => void;
  onHoverRay: (ndcX: number, ndcY: number) => void;
  onSwipeHorizontal?: (dir: -1 | 1) => void;
}

export class PointerController {
  private readonly domElement: HTMLElement;
  private readonly handlers: PointerHandlers;
  private readonly activePointers = new Map<number, { x: number; y: number }>();

  private primaryPointerId: number | null = null;
  private downPos = { x: 0, y: 0 };
  private downTimeMs = 0;
  private lastPos = { x: 0, y: 0 };
  private movedDistance = 0;
  private lastPinchDist = 0;
  private lastHoverTime = 0;

  constructor(domElement: HTMLElement, handlers: PointerHandlers) {
    this.domElement = domElement;
    this.handlers = handlers;
    this.domElement.style.touchAction = 'none';

    this.domElement.addEventListener('pointerdown', this.handlePointerDown);
    this.domElement.addEventListener('pointermove', this.handlePointerMove);
    this.domElement.addEventListener('pointerup', this.handlePointerUp);
    this.domElement.addEventListener('pointercancel', this.handlePointerCancel);
    this.domElement.addEventListener('wheel', this.handleWheel, { passive: false });
  }

  private toNdc(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
    return {
      x: ((clientX - rect.left) / rect.width) * 2 - 1,
      y: -((clientY - rect.top) / rect.height) * 2 + 1,
    };
  }

  private getPinchDistance(): number {
    const pts = Array.from(this.activePointers.values());
    if (pts.length < 2) return 0;
    const dx = pts[0].x - pts[1].x;
    const dy = pts[0].y - pts[1].y;
    return Math.hypot(dx, dy);
  }

  private handlePointerDown = (e: PointerEvent): void => {
    this.domElement.setPointerCapture?.(e.pointerId);
    this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (this.activePointers.size === 1) {
      this.primaryPointerId = e.pointerId;
      this.downPos = { x: e.clientX, y: e.clientY };
      this.downTimeMs = performance.now();
      this.lastPos = { x: e.clientX, y: e.clientY };
      this.movedDistance = 0;
    } else if (this.activePointers.size === 2) {
      this.lastPinchDist = this.getPinchDistance();
      this.movedDistance = 999; // prevent accidental tap after pinch
    }
  };

  private handlePointerMove = (e: PointerEvent): void => {
    if (this.activePointers.has(e.pointerId)) {
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (this.activePointers.size === 2) {
      const dist = this.getPinchDistance();
      if (this.lastPinchDist > 4 && dist > 4) {
        const factor = this.lastPinchDist / dist;
        this.handlers.onZoom(factor);
      }
      this.lastPinchDist = dist;
      return;
    }

    if (this.activePointers.size === 1 && e.pointerId === this.primaryPointerId) {
      const dx = e.clientX - this.lastPos.x;
      const dy = e.clientY - this.lastPos.y;
      this.movedDistance += Math.hypot(dx, dy);
      this.lastPos = { x: e.clientX, y: e.clientY };
      if (this.movedDistance > 4) {
        this.handlers.onPan(dx, dy);
      }
      return;
    }

    // Hover raycast throttled for mouse movement
    if (e.pointerType === 'mouse') {
      const now = performance.now();
      if (now - this.lastHoverTime >= 45) {
        this.lastHoverTime = now;
        const ndc = this.toNdc(e.clientX, e.clientY);
        this.handlers.onHoverRay(ndc.x, ndc.y);
      }
    }
  };

  private handlePointerUp = (e: PointerEvent): void => {
    const wasPrimary =
      this.activePointers.size === 1 && e.pointerId === this.primaryPointerId;
    this.activePointers.delete(e.pointerId);

    if (wasPrimary) {
      if (this.movedDistance < 8) {
        const ndc = this.toNdc(e.clientX, e.clientY);
        this.handlers.onClickRay(ndc.x, ndc.y);
      } else if (e.pointerType !== 'mouse') {
        const dxTotal = e.clientX - this.downPos.x;
        const dyTotal = e.clientY - this.downPos.y;
        const elapsed = performance.now() - this.downTimeMs;
        if (
          elapsed <= 380 &&
          Math.abs(dxTotal) >= 72 &&
          Math.abs(dxTotal) > Math.abs(dyTotal) * 1.8
        ) {
          this.handlers.onSwipeHorizontal?.(dxTotal > 0 ? 1 : -1);
        }
      }
    }

    if (this.activePointers.size === 0) {
      this.primaryPointerId = null;
    } else if (this.activePointers.size === 1) {
      const [id, pt] = Array.from(this.activePointers.entries())[0];
      this.primaryPointerId = id;
      this.lastPos = { ...pt };
    }
  };

  private handlePointerCancel = (e: PointerEvent): void => {
    this.activePointers.delete(e.pointerId);
    if (this.activePointers.size === 0) {
      this.primaryPointerId = null;
    }
  };

  private handleWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const factor = e.deltaY > 0 ? 1.09 : 0.92;
    this.handlers.onZoom(factor);
  };

  public dispose(): void {
    this.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    this.domElement.removeEventListener('pointermove', this.handlePointerMove);
    this.domElement.removeEventListener('pointerup', this.handlePointerUp);
    this.domElement.removeEventListener('pointercancel', this.handlePointerCancel);
    this.domElement.removeEventListener('wheel', this.handleWheel);
  }
}

export function extractSelectionFromIntersect(
  hits: THREE.Intersection[]
): SlotSelection | null {
  for (const hit of hits) {
    const sel = hit.object.userData?.selection as SlotSelection | undefined;
    if (sel) return sel;
  }
  return null;
}
