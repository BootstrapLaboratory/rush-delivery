import http from "node:http";
function inspectImages(socket, images) {
  const get = (path) =>
    new Promise((resolve, reject) => {
      const req = http.get({ socketPath: socket, path }, (res) => {
        let body = "";
        res.on("error", reject);
        res.on("data", (b) => {
          body += b;
          if (body.length > 2 ** 20) req.destroy(Error());
        });
        res.on("end", () =>
          res.statusCode === 200 ? resolve(body) : reject(Error()),
        );
      });
      req.on("error", reject);
    });
  return (async () => {
    if ((await get("/_ping")).trim() !== "OK") throw Error();
    for (const { tag, source } of images) {
      const digest = source.replace(/:[^/:@]+@/, "@");
      const inspect = async (ref) =>
        JSON.parse(await get("/images/" + encodeURIComponent(ref) + "/json"));
      const image = await inspect(tag);
      const local = image.RepoDigests?.find((ref) => {
        const [name, pin] = ref.split("@");
        const full = name.includes("/") ? name : "library/" + name;
        const canonical = /[.:]/.test(full.split("/")[0])
          ? full
          : "docker.io/" + full;
        return canonical + "@" + pin === digest;
      });
      if (
        !/^sha256:[a-f0-9]{64}$/.test(image.Id) ||
        !local ||
        image.Os !== "linux" ||
        image.Architecture !== "amd64" ||
        (await inspect(local)).Id !== image.Id
      )
        throw Error();
    }
  })();
}
const timer = setTimeout(() => process.exit(1), 20000);
try {
  await inspectImages(process.argv[2], JSON.parse(process.argv[3]));
} catch {
  process.exitCode = 1;
} finally {
  clearTimeout(timer);
}
