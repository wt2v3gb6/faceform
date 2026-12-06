// Use an expanded phenotypes-master archive and a local Playwright installation.
// node scripts/build-nose-reference.cjs <archive-dir> [diagnostics-output.json] [--fixtures-only]
const fs = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const { chromium } = require("playwright");

const root = path.join(__dirname, "..");
const archive = path.resolve(process.argv[2] ?? "");
const diagnosticsPath = process.argv[3];
const fixturesOnly = process.argv.includes("--fixtures-only");
const output = path.join(root, "nose-reference.json");
const checkpointPath = process.env.FACEFORM_NOSE_CHECKPOINT;
const ratios = ["widthToLength", "widthToFace", "lengthToFace"];

async function main() {
  const rows = JSON.parse(await fs.readFile(path.join(root, "references.json"), "utf8"));
  const files = rows.map(([, file]) => file);
  const browserFiles = new Map([
    ["/face-api.min.js", path.join(archive, "face-api.min.js")],
    ["/nose-geometry.mjs", path.join(root, "nose-geometry.mjs")],
  ]);
  for (const file of files) browserFiles.set("/faces/" + file, path.join(archive, "faces", file));
  for (const model of await fs.readdir(path.join(archive, "models"))) {
    browserFiles.set("/models/" + model, path.join(archive, "models", model));
  }
  const server = http.createServer(async (req, res) => {
    if (req.url === "/") {
      res.setHeader("Content-Type", "text/html");
      res.end('<!doctype html><meta charset="utf-8"><script src="/face-api.min.js"></script>');
      return;
    }
    const file = browserFiles.get(req.url);
    if (!file) {
      res.writeHead(404).end();
      return;
    }
    try {
      const ext = path.extname(file);
      if (ext === ".mjs" || ext === ".js") res.setHeader("Content-Type", "text/javascript");
      res.end(await fs.readFile(file));
    } catch (error) {
      res.writeHead(error.code === "ENOENT" ? 404 : 500).end();
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const browser = await chromium.launch({ channel: "msedge" });
    try {
      const page = await browser.newPage();
      await page.goto("http://127.0.0.1:" + server.address().port);
      const backend = await page.evaluate(async () => {
        await Promise.all([
          faceapi.nets.ssdMobilenetv1.loadFromUri("/models"),
          faceapi.nets.faceLandmark68Net.loadFromUri("/models"),
        ]);
        return faceapi.tf.getBackend();
      });
      console.log("Landmarks backend:", backend);
      let progress = { index: {}, rejected: [], processed: 0 };
      if (checkpointPath && !fixturesOnly) {
        try {
          progress = JSON.parse(await fs.readFile(checkpointPath, "utf8"));
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
        }
      }
      const { index, rejected } = progress;
      for (let i = progress.processed; !fixturesOnly && i < files.length; i += 18) {
        const batch = await page.evaluate(async ({ files, ratios }) => {
          const { estimateNoseGeometry } = await import("/nose-geometry.mjs");
          const results = [];
          for (const file of files) {
            const image = new Image();
            image.src = "/faces/" + file;
            await image.decode();
            const canvas = document.createElement("canvas");
            const scale = Math.min(1, 960 / Math.max(image.naturalWidth, image.naturalHeight));
            canvas.width = Math.round(image.naturalWidth * scale);
            canvas.height = Math.round(image.naturalHeight * scale);
            canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
            const faces = await faceapi.detectAllFaces(canvas).withFaceLandmarks();
            const geometry = faces.length === 1 && estimateNoseGeometry(faces[0].landmarks, canvas);
            const formatted = geometry && Object.fromEntries(ratios.map(key => [
              key, Number(geometry[key].toFixed(5)),
            ]));
            results.push([file, formatted]);
          }
          return results;
        }, { files: files.slice(i, i + 18), ratios });
        for (const [file, measure] of batch) {
          if (measure) index[file] = measure;
          else rejected.push(file);
        }
        progress.processed += batch.length;
        if (checkpointPath) {
          await fs.writeFile(checkpointPath + ".tmp", JSON.stringify(progress));
          await fs.rename(checkpointPath + ".tmp", checkpointPath);
        }
        console.log("Measured %d of %d processed", Object.keys(index).length, Object.keys(index).length + rejected.length);
      }

      if (!fixturesOnly) {
        const lines = Object.entries(index).map(([file, measure]) =>
          "  " + JSON.stringify(file) + ": " + JSON.stringify(measure));
        await fs.writeFile(output, "{\n" + lines.join(",\n") + "\n}\n");
        console.log("Wrote %d valid measurements from %d photos", Object.keys(index).length, files.length);
      }

      if (diagnosticsPath) {
        const sample = files.filter((_, i) => i % 40 < 2);
        const fixtures = await page.evaluate(async ({ sample, ratios }) => {
          const { estimateNoseGeometry } = await import("/nose-geometry.mjs");
          await faceapi.nets.faceRecognitionNet.loadFromUri("/models");
          const results = [];
          for (const [i, file] of sample.entries()) {
            const source = new Image();
            source.src = "/faces/" + file;
            await source.decode();
            const canvas = document.createElement("canvas");
            const scale = 0.62 + (i % 3) * 0.08;
            canvas.width = Math.round(source.naturalWidth * scale);
            canvas.height = Math.round(source.naturalHeight * scale);
            const context = canvas.getContext("2d");
            context.translate(canvas.width / 2, canvas.height / 2);
            context.rotate(((i % 5) - 2) * Math.PI / 75);
            context.filter = i % 2 ? "brightness(0.82) contrast(1.12)" : "brightness(1.15) contrast(0.9)";
            const inset = i % 3 ? 0.51 : 0.5;
            context.drawImage(source, -canvas.width * inset, -canvas.height * inset,
              canvas.width * inset * 2, canvas.height * inset * 2);
            const jpeg = new Image();
            jpeg.src = canvas.toDataURL("image/jpeg", 0.68);
            await jpeg.decode();
            const faces = await faceapi.detectAllFaces(jpeg).withFaceLandmarks().withFaceDescriptors();
            if (faces.length !== 1) continue;
            const geometry = estimateNoseGeometry(faces[0].landmarks, canvas);
            results.push({
              file, descriptor: [...faces[0].descriptor],
              geometry: geometry && Object.fromEntries(ratios.map(key => [key, geometry[key]])),
            });
          }
          return results;
        }, { sample, ratios });
        await fs.writeFile(diagnosticsPath, JSON.stringify({ rejected, fixtures }));
        console.log("Wrote %d transformed portrait checks", fixtures.length);
      }
    } finally {
      await browser.close();
    }
  } finally {
    server.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
