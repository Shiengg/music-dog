import { PerspectiveCamera, Scene } from 'three';
import { CSS3DObject, CSS3DRenderer } from 'three/addons/renderers/CSS3DRenderer.js';
import type { WatchSide } from '../../shared/protocol';
import { SCREEN, WATCH_SCREENS } from './LoungeScene';

const VIDEO_WIDTH = 1280;
const VIDEO_HEIGHT = 720;

/** Keep the embedded players attached to one DOM tree across both display modes. */
export class StageVideo {
  private readonly scene = new Scene();
  private readonly renderer: CSS3DRenderer;
  private readonly screen: CSS3DObject;

  constructor(private readonly host: HTMLElement, element: HTMLElement) {
    this.renderer = new CSS3DRenderer({ element: host });
    element.style.width = `${VIDEO_WIDTH}px`;
    element.style.height = `${VIDEO_HEIGHT}px`;
    this.screen = new CSS3DObject(element);
    this.setWatchScreen(null);
    this.scene.add(this.screen);
    // Mount the DOM once, including on a Minimal Mode startup without a WebGL camera.
    this.resize(window.innerWidth, window.innerHeight);
    this.render(new PerspectiveCamera());
  }

  setWatchScreen(sofa: WatchSide | null): void {
    const screen = sofa ? WATCH_SCREENS[sofa] : SCREEN;
    this.screen.position.set(screen.x, screen.y, screen.z);
    this.screen.scale.setScalar(screen.width / VIDEO_WIDTH);
  }

  show(visible: boolean): void {
    this.host.hidden = !visible;
  }

  resize(width: number, height: number): void {
    this.renderer.setSize(width, height);
  }

  render(camera: PerspectiveCamera): void {
    this.renderer.render(this.scene, camera);
  }
}
