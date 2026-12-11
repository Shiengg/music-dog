import { PerspectiveCamera, Scene } from 'three';
import { CSS3DObject, CSS3DRenderer } from 'three/addons/renderers/CSS3DRenderer.js';
import { SCREEN } from './LoungeScene';

const VIDEO_WIDTH = 1280;
const VIDEO_HEIGHT = 720;

/** Keep the embedded players attached to one DOM tree across both display modes. */
export class StageVideo {
  private readonly scene = new Scene();
  private readonly renderer: CSS3DRenderer;

  constructor(private readonly host: HTMLElement, element: HTMLElement) {
    this.renderer = new CSS3DRenderer({ element: host });
    element.style.width = `${VIDEO_WIDTH}px`;
    element.style.height = `${VIDEO_HEIGHT}px`;
    const screen = new CSS3DObject(element);
    screen.position.set(SCREEN.x, SCREEN.y, SCREEN.z);
    screen.scale.setScalar(SCREEN.width / VIDEO_WIDTH);
    this.scene.add(screen);
    // Mount the DOM once, including on a Minimal Mode startup without a WebGL camera.
    this.resize(window.innerWidth, window.innerHeight);
    this.render(new PerspectiveCamera());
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
