// glTF-JSON mit eingebettetem Puffer laden, OHNE fetch(data:...):
// der öffentliche Artifact-Viewer blockiert data:-URLs (CSP), deshalb
// wird der Base64-Puffer hier selbst dekodiert und als GLB geparst.
import { Cache } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

Cache.enabled = true; // gleiche Textur (colormap.png) nur einmal laden

const loader = new GLTFLoader();
const enc = new TextEncoder();

function toGLB(json) {
  const b = json.buffers[0];
  const bin = Uint8Array.from(atob(b.uri.slice(b.uri.indexOf(',') + 1)), c => c.charCodeAt(0));
  delete b.uri;
  b.byteLength = bin.length;
  let js = enc.encode(JSON.stringify(json));
  const jl = (js.length + 3) & ~3, bl = (bin.length + 3) & ~3;
  const out = new Uint8Array(12 + 8 + jl + 8 + bl);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546C67, true); dv.setUint32(4, 2, true); dv.setUint32(8, out.length, true);
  dv.setUint32(12, jl, true); dv.setUint32(16, 0x4E4F534A, true);
  out.fill(0x20, 20, 20 + jl); out.set(js, 20);
  const o = 20 + jl;
  dv.setUint32(o, bl, true); dv.setUint32(o + 4, 0x004E4942, true);
  out.set(bin, o + 8);
  return out.buffer;
}

export async function loadGLTF(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  if (url.endsWith('.glb')) return loader.parseAsync(await res.arrayBuffer(), url.slice(0, url.lastIndexOf('/') + 1));
  const json = await res.json();
  const base = url.slice(0, url.lastIndexOf('/') + 1);
  const multi = (json.buffers || []).length !== 1 || !String(json.buffers[0].uri || '').startsWith('data:');
  if (multi) return loader.loadAsync(url);
  return loader.parseAsync(toGLB(json), base);
}

// Mehrere Modelle aus einer Bündel-Datei ({name: gltfJson}), eine Anfrage für alle
const bundles = {};
export async function loadBundled(bundleUrl, name, fallbackUrl) {
  bundles[bundleUrl] ??= fetch(bundleUrl).then(r => r.ok ? r.json() : null).catch(() => null);
  const b = await bundles[bundleUrl];
  if (!b || !b[name]) return loadGLTF(fallbackUrl);
  const json = structuredClone(b[name]);
  return loader.parseAsync(toGLB(json), bundleUrl.slice(0, bundleUrl.lastIndexOf('/') + 1));
}
