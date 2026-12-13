import assert from "node:assert/strict";
import { test } from "node:test";
import { isMissingRegistryImage } from "../src/registry/missing-image.ts";

test("only absence of the requested tag permits a cold rebuild", () => {
  const image = {
    registry: "localhost:401",
    imagePath: "fixtures/denied/runner-nonroot-1001-403",
    tag: "403",
  };
  const ref = `${image.registry}/${image.imagePath}:${image.tag}`;
  const base = `https://${image.registry}/v2/${image.imagePath}`;
  const tagged = `${base}/manifests/${image.tag}`;
  const wrapper = `failed to resolve image "${ref}" (platform: "linux/amd64"): `;
  const trace = " [traceparent:0123456789abcdef0123456789abcdef-0123456789abcdef]";
  for (const diagnostic of [
    wrapper + ref + ": not found",
    wrapper + ref + ": not found" + trace,
    `failed to resolve source metadata for ${ref}: ${ref}: not found`,
    wrapper + "MANIFEST_UNKNOWN",
    wrapper + `unexpected status from HEAD request to ${tagged}: 404 Not Found`,
    `GET ${tagged}: 404 Not Found`,
  ]) {
    assert.equal(
      isMissingRegistryImage(Error(diagnostic), image),
      true,
      diagnostic,
    );
  }
  for (const diagnostic of [
    "404 Not Found",
    `failed to fetch anonymous token: 404 Not Found`,
    `unexpected status from GET request to ${tagged}: 401 Unauthorized`,
    `GET ${tagged}: 403 Forbidden`,
    `GET ${base}/blobs/sha256:0123: 404 Not Found`,
    `GET ${base}/manifests/sha256:0123: 404 Not Found`,
    `GET ${tagged}-other: 404 Not Found`,
    `GET https://other.example/v2/${image.imagePath}/manifests/403: 404 Not Found`,
    `GET ${tagged}: 500 Internal Server Error`,
    `GET ${tagged}: connection refused`,
    "unauthorized: manifest unknown",
    "failed to fetch layer: manifest unknown",
    "fixtures/other:v1: not found",
    `denied: ${ref}: not found`,
    ref + ": not found [traceparent:invalid]",
    ref + ": not found" + trace + " (unauthorized)",
    "failed to fetch anonymous token: 404 Not Found" + trace,
    `GET ${base}/blobs/sha256:0123: 404 Not Found` + trace,
    "other/repo:tag: not found" + trace,
  ]) {
    assert.equal(
      isMissingRegistryImage(Error(wrapper + diagnostic), image),
      false,
      diagnostic,
    );
  }
});
