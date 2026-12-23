// window.mfdApi 型別來自 preload MfdApi（含 triggerAction / refreshActions /
// setOverlayEditMode，TASK-010S5）。
import type { MfdApi } from '../preload/index';

declare global {
  interface Window {
    mfdApi?: MfdApi;
  }
}
export {};
