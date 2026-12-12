import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { BAR, normalizeLook, type DrinkId } from '../../shared/protocol';
import { toast } from '../ui/dom';
import { Avatar } from './Avatar';

const GREETINGS = [
  'Chào bạn! Ngồi chơi chút nha.',
  'Hôm nay bạn muốn uống gì?',
  'Cứ ngồi thoải mái nhé, mình là Linh.',
  'Ở đây nghe nhạc rõ lắm. Bạn chọn chỗ hay ghê!',
];
const ORDERS = [
  'Của bạn đây. Uống ngon nha!',
  'Món của bạn đây! Cứ từ từ thưởng thức nhé.',
  'Xong rồi nè. Cần thêm gì cứ gọi Linh nhé.',
  'Mời bạn! Ly này hợp với nhạc đang mở đó.',
];
const TOASTS = [
  'Dô! Mình cụng với bạn nha.',
  'Một, hai, ba… dô!',
  'Cheers! Chúc bạn có một tối vui.',
];

function uniform(): { head: THREE.Group; body: THREE.Group } {
  const head = new THREE.Group();
  const body = new THREE.Group();
  const hair = new THREE.MeshStandardMaterial({ color: '#352332', roughness: 0.7 });
  const ribbon = new THREE.MeshStandardMaterial({ color: '#b84e69', roughness: 0.58 });
  const apron = new THREE.MeshStandardMaterial({ color: '#352437', roughness: 0.78 });
  const brass = new THREE.MeshStandardMaterial({ color: '#e4b275', metalness: 0.35, roughness: 0.45 });

  const fringe = new THREE.Mesh(new THREE.SphereGeometry(0.27, 16, 12), hair);
  fringe.scale.set(1.45, 0.44, 0.6);
  fringe.position.set(-0.09, 0.29, 0.32);
  fringe.rotation.z = 0.24;
  const bun = new THREE.Mesh(new THREE.SphereGeometry(0.2, 16, 12), hair);
  bun.position.set(0.06, 0.44, -0.29);
  const band = new THREE.Mesh(new THREE.TorusGeometry(0.153, 0.025, 6, 20), ribbon);
  band.rotation.x = -0.62;
  band.position.set(0.06, 0.38, -0.25);
  head.add(fringe, bun, band);

  const bib = new THREE.Mesh(new RoundedBoxGeometry(0.43, 0.45, 0.075, 2, 0.035), apron);
  bib.position.set(0, 0.73, 0.29);
  const pocket = new THREE.Mesh(new RoundedBoxGeometry(0.18, 0.13, 0.028, 2, 0.015), ribbon);
  pocket.position.set(0.075, 0.63, 0.336);
  const pin = new THREE.Mesh(new RoundedBoxGeometry(0.11, 0.039, 0.018, 2, 0.008), brass);
  pin.position.set(-0.095, 0.85, 0.336);
  body.add(bib, pocket, pin);
  return { head, body };
}

export class Bartender {
  private readonly avatar = new Avatar('Linh · Pha chế', normalizeLook({ color: 1 }), false, uniform());
  private readonly anchor = new THREE.Vector3();
  private lastLine = '';
  private drinkUntil = 0;

  constructor() {
    this.avatar.root.name = 'bartender';
    this.avatar.root.scale.setScalar(1.15);
    this.avatar.position.set(BAR.counterX + 0.24, 0, (BAR.minZ + BAR.maxZ) / 2);
    this.avatar.root.position.copy(this.avatar.position);
    this.avatar.faceHint = -Math.PI / 2;
  }

  get root(): THREE.Group {
    return this.avatar.root;
  }

  update(dt: number, t: number, camera: THREE.PerspectiveCamera, detailDistance: number): void {
    if (this.drinkUntil && performance.now() >= this.drinkUntil) {
      this.avatar.setDrink(null);
      this.drinkUntil = 0;
    }
    this.avatar.setViewDistance(this.avatar.position.distanceToSquared(camera.position), detailDistance);
    this.avatar.animate(dt, t, 0, 0);
  }

  greet(guest: Avatar, camera: THREE.PerspectiveCamera): void {
    this.avatar.setEmote('wave');
    this.reply(GREETINGS, guest, camera);
  }

  serve(guest: Avatar, camera: THREE.PerspectiveCamera): void {
    this.reply(ORDERS, guest, camera);
  }

  cheers(guest: Avatar, drink: DrinkId, camera: THREE.PerspectiveCamera, speak: boolean): void {
    this.avatar.faceTowards(guest.position.x, guest.position.z, 2.5);
    this.avatar.setDrink(drink);
    this.avatar.playCheers();
    this.drinkUntil = performance.now() + 1700;
    if (speak) this.reply(TOASTS, guest, camera);
  }

  dispose(): void {
    this.avatar.dispose();
  }

  private reply(lines: string[], guest: Avatar, camera: THREE.PerspectiveCamera): void {
    const choices = lines.filter((line) => line !== this.lastLine);
    const line = choices[Math.floor(Math.random() * choices.length)];
    this.lastLine = line;
    this.avatar.faceTowards(guest.position.x, guest.position.z, 6);

    // Keep the reply readable if the player is looking away from the counter.
    const point = this.anchor.copy(this.avatar.position);
    point.y += 2.5 * this.avatar.root.scale.y;
    point.project(camera);
    if (Math.abs(point.x) < 0.7 && Math.abs(point.y) < 0.65 && Math.abs(point.z) < 1) {
      this.avatar.say(line);
    } else {
      toast(`Linh · ${line}`, 'info', 6000);
    }
  }
}
