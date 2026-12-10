import { dag, type File } from "@dagger.io/dagger";

export const EVIDENCE_HELPER =
  "node@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8";

/** Hash raw bytes inside the engine; File.digest() is an object identity. */
export async function sha256File(file: File): Promise<string> {
  const output = await dag
    .container()
    .from(EVIDENCE_HELPER)
    .withMountedFile("/document", file)
    .withExec(["sha256sum", "/document"])
    .stdout();
  const digest = /^([0-9a-f]{64})  \/document\n$/u.exec(output)?.[1];
  if (!digest) throw new Error("Cannot verify evidence digest.");
  return "sha256:" + digest;
}
