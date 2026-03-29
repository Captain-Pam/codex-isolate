export const REGISTRY_VERSION = 1 as const;

export interface RegistryProfileV1 {
  name: string;
  home: string;
  shell_alias_enabled: boolean;
  created_at: string;
}

export interface RegistryV1 {
  version: typeof REGISTRY_VERSION;
  isolates: RegistryProfileV1[];
}

export function createEmptyRegistry(): RegistryV1 {
  return {
    version: REGISTRY_VERSION,
    isolates: []
  };
}
