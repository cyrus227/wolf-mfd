import type { MfdApi } from '../preload/index';

declare global {
  interface Window {
    mfdApi?: MfdApi;
  }
}
export {};
