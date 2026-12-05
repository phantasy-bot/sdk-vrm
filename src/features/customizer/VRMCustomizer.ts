import { VRM, MToonMaterial } from '@pixiv/three-vrm';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export interface MaterialColorOverride {
  baseColor?: string;
  shadeColor?: string;
  emissiveColor?: string;
}

export interface ModularPartConfig {
  slot: string;
  url: string;
  /** Optional bone name to rigidly attach to (e.g. 'J_Bip_C_Head'). If omitted, skins to VRM skeleton. */
  attachBone?: string;
  /** Optional material color overrides applied to the mounted part */
  colors?: MaterialColorOverride;
}

export interface OCCharacterRecipe {
  version: string;
  name?: string;
  morphs: Record<string, number>;
  materials: Record<string, MaterialColorOverride>;
  textures: Record<string, string>;
  parts: ModularPartConfig[];
  hiddenMaterials: string[];
}

export interface MorphTargetInfo {
  name: string;
  meshNames: string[];
  value: number;
}

export interface MaterialSlotInfo {
  name: string;
  isMToon: boolean;
  baseColor: string;
  shadeColor?: string;
  visible: boolean;
}

/**
 * VRMCustomizer provides real-time browser customization for VRM 1.0 / 0.x avatars:
 * - Parametric morph sliders (body/face OC shape keys)
 * - MToon / PBR material color & shade tinting
 * - Live texture swapping (eyes, skin, clothes, logos)
 * - Modular .glb part mounting bound directly to the VRM's THREE.Skeleton
 * - Serializable OCCharacterRecipe JSON export/import (compatible with headless Blender export)
 */
export class VRMCustomizer {
  private vrm: VRM;
  private gltfLoader: GLTFLoader;
  private textureLoader: THREE.TextureLoader;
  private mountedParts: Map<string, { root: THREE.Object3D; config: ModularPartConfig }> = new Map();
  private recipe: OCCharacterRecipe = {
    version: '1.0',
    morphs: {},
    materials: {},
    textures: {},
    parts: [],
    hiddenMaterials: [],
  };

  constructor(vrm: VRM) {
    this.vrm = vrm;
    this.gltfLoader = new GLTFLoader();
    this.textureLoader = new THREE.TextureLoader();
  }

  /**
   * List all morph targets (shape keys) across meshes in the VRM.
   * Pass prefix='OC_' to filter only OC proportion sliders.
   */
  getMorphTargets(prefix?: string): MorphTargetInfo[] {
    const map = new Map<string, MorphTargetInfo>();

    this.vrm.scene.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || !obj.morphTargetDictionary || !obj.morphTargetInfluences) {
        return;
      }
      for (const [name, idx] of Object.entries(obj.morphTargetDictionary)) {
        if (prefix && !name.startsWith(prefix)) continue;
        const val = obj.morphTargetInfluences[idx] ?? 0;
        const existing = map.get(name);
        if (existing) {
          existing.meshNames.push(obj.name);
        } else {
          map.set(name, { name, meshNames: [obj.name], value: val });
        }
      }
    });

    return Array.from(map.values());
  }

  /**
   * Set a morph target (shape key) weight across all meshes that have it (including mounted modular parts).
   */
  setMorph(name: string, weight: number): void {
    const clamped = Math.max(0, Math.min(1, weight));
    this.recipe.morphs[name] = clamped;

    this.vrm.scene.traverse((obj) => {
      if (
        obj instanceof THREE.Mesh &&
        obj.morphTargetDictionary &&
        obj.morphTargetInfluences &&
        name in obj.morphTargetDictionary
      ) {
        obj.morphTargetInfluences[obj.morphTargetDictionary[name]] = clamped;
      }
    });
  }

  /**
   * List all unique named materials in the VRM.
   */
  getMaterials(): MaterialSlotInfo[] {
    const seen = new Map<string, MaterialSlotInfo>();

    this.vrm.scene.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (!mat || !mat.name || seen.has(mat.name)) continue;
        const mtoon = mat as unknown as MToonMaterial & {
          color?: THREE.Color;
          shadeColorFactor?: THREE.Color;
          isMToonMaterial?: boolean;
        };
        const isMToon = Boolean(mtoon.isMToonMaterial || 'shadeColorFactor' in mtoon);
        const baseColor = mtoon.color ? `#${mtoon.color.getHexString()}` : '#ffffff';
        const shadeColor = mtoon.shadeColorFactor
          ? `#${mtoon.shadeColorFactor.getHexString()}`
          : undefined;
        seen.set(mat.name, {
          name: mat.name,
          isMToon,
          baseColor,
          shadeColor,
          visible: mat.visible,
        });
      }
    });

    return Array.from(seen.values());
  }

  /**
   * Update base / shade / emissive colors on a named material (works with MToonMaterial & MeshStandardMaterial).
   */
  setMaterialColor(materialName: string, colors: MaterialColorOverride): void {
    this.recipe.materials[materialName] = {
      ...this.recipe.materials[materialName],
      ...colors,
    };

    this.vrm.scene.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (!mat || mat.name !== materialName) continue;
        this.applyColorToMaterial(mat, colors);
      }
    });
  }

  private applyColorToMaterial(mat: THREE.Material, colors: MaterialColorOverride): void {
    const m = mat as unknown as {
      color?: THREE.Color;
      shadeColorFactor?: THREE.Color;
      emissive?: THREE.Color;
      needsUpdate?: boolean;
    };
    if (colors.baseColor && m.color) {
      m.color.set(colors.baseColor);
    }
    if (colors.shadeColor && m.shadeColorFactor) {
      m.shadeColorFactor.set(colors.shadeColor);
    }
    if (colors.emissiveColor && m.emissive) {
      m.emissive.set(colors.emissiveColor);
    }
    m.needsUpdate = true;
  }

  /**
   * Show or hide a named material slot (useful when swapping default hair/top for a modular .glb part).
   */
  setMaterialVisible(materialName: string, visible: boolean): void {
    const idx = this.recipe.hiddenMaterials.indexOf(materialName);
    if (!visible && idx === -1) {
      this.recipe.hiddenMaterials.push(materialName);
    } else if (visible && idx !== -1) {
      this.recipe.hiddenMaterials.splice(idx, 1);
    }

    this.vrm.scene.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (mat && mat.name === materialName) {
          mat.visible = visible;
        }
      }
    });
  }

  /**
   * Swap the base color texture on a named material (e.g., custom eye iris or PHANTASY shirt logo).
   */
  async setMaterialTexture(materialName: string, textureUrl: string): Promise<void> {
    const texture = await this.textureLoader.loadAsync(textureUrl);
    texture.flipY = false;
    texture.colorSpace = THREE.SRGBColorSpace;
    this.recipe.textures[materialName] = textureUrl;

    this.vrm.scene.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (!mat || mat.name !== materialName) continue;
        const m = mat as unknown as { map?: THREE.Texture; needsUpdate?: boolean };
        m.map = texture;
        m.needsUpdate = true;
      }
    });
  }

  /**
   * Mount a fitted modular .glb asset (hair, top, bottom, shoes, accessory) onto the VRM.
   * SkinnedMeshes are rebound to the VRM's existing THREE.Skeleton by bone name so Mixamo/VRM animations drive them automatically.
   */
  async mountPart(config: ModularPartConfig): Promise<THREE.Object3D> {
    // Replace any existing part in the same slot
    if (this.mountedParts.has(config.slot)) {
      this.unmountPart(config.slot);
    }

    const gltf = await this.gltfLoader.loadAsync(config.url);
    const root = gltf.scene;
    root.name = `MountedPart_${config.slot}`;

    // Build lookup of VRM bones by name
    const vrmBones = new Map<string, THREE.Bone>();
    this.vrm.scene.traverse((obj) => {
      if (obj instanceof THREE.Bone) {
        vrmBones.set(obj.name, obj);
      }
    });

    if (config.attachBone) {
      const targetBone = vrmBones.get(config.attachBone);
      if (!targetBone) {
        throw new Error(`Attach bone '${config.attachBone}' not found on VRM`);
      }
      targetBone.add(root);
    } else {
      // Rebind SkinnedMeshes to matching VRM bones
      root.traverse((obj) => {
        if (obj instanceof THREE.SkinnedMesh && obj.skeleton) {
          const remappedBones: THREE.Bone[] = [];
          const remappedInverses: THREE.Matrix4[] = [];
          for (let i = 0; i < obj.skeleton.bones.length; i++) {
            const srcBone = obj.skeleton.bones[i];
            const match = vrmBones.get(srcBone.name);
            remappedBones.push(match ?? srcBone);
            remappedInverses.push(obj.skeleton.boneInverses[i].clone());
          }
          const newSkeleton = new THREE.Skeleton(remappedBones, remappedInverses);
          obj.bind(newSkeleton, obj.bindMatrix);
        }
      });
      this.vrm.scene.add(root);
    }

    if (config.colors) {
      root.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of mats) {
          if (mat) this.applyColorToMaterial(mat, config.colors!);
        }
      });
    }

    this.mountedParts.set(config.slot, { root, config });
    this.recipe.parts = Array.from(this.mountedParts.values()).map((p) => p.config);
    return root;
  }

  /**
   * Unmount and dispose a modular part by slot name.
   */
  unmountPart(slot: string): void {
    const entry = this.mountedParts.get(slot);
    if (!entry) return;

    entry.root.parent?.remove(entry.root);
    entry.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry?.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((m) => m?.dispose());
      }
    });

    this.mountedParts.delete(slot);
    this.recipe.parts = Array.from(this.mountedParts.values()).map((p) => p.config);
  }

  /**
   * Export current customization state as a JSON recipe (can be sent to Blender build_character.py).
   */
  exportRecipe(name?: string): OCCharacterRecipe {
    return {
      ...this.recipe,
      name: name ?? this.recipe.name,
      morphs: { ...this.recipe.morphs },
      materials: { ...this.recipe.materials },
      textures: { ...this.recipe.textures },
      parts: [...this.recipe.parts],
      hiddenMaterials: [...this.recipe.hiddenMaterials],
    };
  }

  /**
   * Apply a full OCCharacterRecipe JSON to this VRM.
   */
  async applyRecipe(recipe: Partial<OCCharacterRecipe>): Promise<void> {
    if (recipe.morphs) {
      for (const [k, v] of Object.entries(recipe.morphs)) {
        this.setMorph(k, v);
      }
    }
    if (recipe.materials) {
      for (const [matName, colors] of Object.entries(recipe.materials)) {
        this.setMaterialColor(matName, colors);
      }
    }
    if (recipe.hiddenMaterials) {
      for (const matName of recipe.hiddenMaterials) {
        this.setMaterialVisible(matName, false);
      }
    }
    if (recipe.textures) {
      for (const [matName, url] of Object.entries(recipe.textures)) {
        await this.setMaterialTexture(matName, url);
      }
    }
    if (recipe.parts) {
      for (const part of recipe.parts) {
        await this.mountPart(part);
      }
    }
  }

  dispose(): void {
    for (const slot of Array.from(this.mountedParts.keys())) {
      this.unmountPart(slot);
    }
  }
}
