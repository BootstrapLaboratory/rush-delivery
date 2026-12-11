import type {
  ToolchainImagePolicy,
  ToolchainImageResolution,
  ToolchainImageSpec,
} from "../model/toolchain-image.ts";

export function resolveOffToolchainImage(
  spec: ToolchainImageSpec,
): ToolchainImageResolution {
  return {
    image: spec.baseImage,
    install: [...spec.install],
    prebuilt: false,
    provider: "off",
  };
}

export function shouldPublishToolchainImage(
  policy: ToolchainImagePolicy = "lazy",
): boolean {
  return policy === "lazy";
}

export { isMissingRegistryImage as isMissingToolchainImageError } from "../registry/missing-image.ts";
