export type RushToolchainDownloadFormat = "raw" | "tar_gz";

export type RushToolchainDownload = {
  archive_path?: string;
  destination: string;
  format: RushToolchainDownloadFormat;
  mode: "0755";
  sha256: string;
  url: string;
};

type RushToolchainBootstrap = {
  base_image: string;
  downloads: RushToolchainDownload[];
  platform: "linux/amd64";
};

export type RushExecutionIdentity = Readonly<{
  uid: number;
  gid: number;
}>;

export type RushToolchainDefinition = RushToolchainBootstrap &
  (
    | { version: "rush-delivery-rush-toolchain/v1" }
    | {
        version: "rush-delivery-rush-toolchain/v2";
        run_as: RushExecutionIdentity;
      }
  );

export type RushExecutionPolicy =
  { kind: "legacy" } | { kind: "non-root"; identity: RushExecutionIdentity };
