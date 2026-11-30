/** Start-page templates. Each builds a fresh world. */
import { World, defaultProps, emptyWorld, insert } from './model';

export interface Template { key: string; name: string; description: string; build: () => World }

function withGround(color: string, material: 'Plastic' | 'Grass' | 'Slate'): World {
  let w = emptyWorld();
  w = insert(w, {
    id: 'baseplate', name: material === 'Grass' ? 'Terrain' : 'Baseplate', className: 'Part', parent: 'Workspace',
    props: { ...defaultProps('Block'), size: [512, 20, 512], position: [0, -10, 0], color, anchored: true, material },
  });
  return w;
}

function spawn(w: World): World {
  return insert(w, {
    id: 'spawn', name: 'SpawnLocation', className: 'SpawnLocation', parent: 'Workspace',
    props: { ...defaultProps('Block'), size: [12, 1, 12], position: [0, 0.5, 0], color: '#a3a2a5', anchored: true },
  });
}

export const TEMPLATES: Template[] = [
  { key: 'baseplate', name: 'Baseplate', description: 'Grey grid baseplate with a spawn', build: () => spawn(withGround('#6b6b6b', 'Plastic')) },
  { key: 'classic', name: 'Classic Baseplate', description: 'Dark studded baseplate', build: () => spawn(withGround('#3f3f3f', 'Slate')) },
  { key: 'flat', name: 'Flat Terrain', description: 'Flat grass ground', build: () => spawn(withGround('#4b974b', 'Grass')) },
];

export const templateByKey = (k: string) => TEMPLATES.find((t) => t.key === k) ?? TEMPLATES[0];
