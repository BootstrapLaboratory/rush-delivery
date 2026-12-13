type TaggedImage = { registry: string; imagePath: string; tag: string };

// Absence permits rebuilding (and, with lazy policy, publishing). Accept
// positive evidence for the requested tag, not a 404 anywhere in a pull.
export function isMissingRegistryImage(
  error: unknown,
  image: TaggedImage,
): boolean {
  const ref = `${image.registry}/${image.imagePath}:${image.tag}`;
  let cause = error instanceof Error ? error.message : String(error);
  // Strip only the resolver context for this exact image. A blob, child
  // manifest, token, or transport failure in that context is still an error.
  const wrapper = cause.match(
    /^failed to resolve image "([^"]+)" \(platform: "[^"]+"\): /u,
  );
  if (wrapper?.[1] === ref) {
    // beta.32 appends trace and span IDs to resolver errors. Strip only this
    // terminal metadata; the remaining cause must still prove a tag miss.
    cause = cause.slice(wrapper[0].length).replace(
      / \[traceparent:[0-9a-f]{32}-[0-9a-f]{16}\]$/u,
      "",
    );
  }
  const metadataPrefix = `failed to resolve source metadata for ${ref}: `;
  if (cause.startsWith(metadataPrefix))
    cause = cause.slice(metadataPrefix.length);
  if (cause === `${ref}: not found`) return true;
  if (/^(?:manifest[ _]unknown|name[ _]unknown)$/iu.test(cause)) return true;

  const request = cause.match(
    /^(?:unexpected status from (?:HEAD|GET) request to|HEAD|GET) (https?:\/\/[^\s]+): 404 Not Found$/u,
  );
  const endpoint = `${image.registry}/v2/${image.imagePath}/manifests/${image.tag}`;
  return (
    request !== null &&
    (request[1] === "https://" + endpoint ||
      request[1] === "http://" + endpoint)
  );
}
