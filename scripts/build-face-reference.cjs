// Use an expanded phenotypes-master archive, Microsoft Edge and Playwright.
// node scripts/build-face-reference.cjs <archive-dir> [diagnostics-output.json] [--skin|--outline]
const fs = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright");

const root = path.join(__dirname, "..");
const output = path.join(root, "face-reference.json");
const measurementModule = path.join(root, "face-measurements.mjs");
const skinModule = path.join(root, "skin-tone.mjs");

async function loadWorkers(browser, url, descriptors, outlineOnly) {
  return Promise.all(Array.from({ length: 3 }, async () => {
    const page = await browser.newPage();
    await page.goto(url);
    if (outlineOnly) {
      await page.evaluate(async () => {
        const { loadFaceOutlineModel } = await import("/face-outline.mjs");
        if (!await loadFaceOutlineModel()) throw new Error("Could not load the face outline model");
      });
      return page;
    }
    await page.evaluate(async descriptors => {
      const { nets } = window.faceapi;
      const models = [
        nets.ssdMobilenetv1.loadFromUri("/models"),
        nets.faceLandmark68Net.loadFromUri("/models"),
      ];
      if (descriptors) models.push(nets.faceRecognitionNet.loadFromUri("/models"));
      await Promise.all(models);
    }, descriptors);
    return page;
  }));
}

async function inspect(page, tasks, skinOnly, outlineOnly) {
  return page.evaluate(async ({ tasks, skinOnly, outlineOnly }) => {
    const results = [];
    const measureSkin = skinOnly ? (await import("/skin-tone.mjs")).estimateSkinTone : undefined;
    const measureOutline = outlineOnly ? (await import("/face-outline.mjs")).detectFaceOutline : undefined;
    const measureVariant = !skinOnly && !outlineOnly && tasks.some(task => task.variant)
      ? (await import("/face-measurements.mjs")).estimateFaceMeasurements : undefined;
    for (const { file, variant } of tasks) {
      const image = new Image();
      image.src = "/faces/" + file;
      await image.decode();

      const canvas = document.createElement("canvas");
      const resize = Math.min(1, 960 / Math.max(image.naturalWidth, image.naturalHeight));
      const scale = variant ? resize * (0.57 + variant * 0.11) : resize;
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext("2d");
      if (variant) {
        context.translate(canvas.width / 2, canvas.height / 2);
        context.rotate((variant - 2) * Math.PI / 24);
        context.filter = ["", "brightness(0.82) contrast(1.12)", "brightness(1.16)", "contrast(0.86)"][variant];
        const zoom = 1 + variant * 0.025;
        const width = canvas.width * zoom;
        const height = canvas.height * zoom;
        context.drawImage(image, -width / 2, -height / 2, width, height);
        const jpeg = new Image();
        jpeg.src = canvas.toDataURL("image/jpeg", 0.55 + variant * 0.1);
        await jpeg.decode();
        context.setTransform(1, 0, 0, 1, 0, 0);
        context.filter = "none";
        context.drawImage(jpeg, 0, 0);
      } else {
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
      }

      if (measureOutline) {
        const outline = await measureOutline(canvas);
        if (outline?.shape) results.push({ file, variant, shape: outline.shape });
        continue;
      }

      const detector = window.faceapi.detectAllFaces(canvas).withFaceLandmarks();
      const faces = await (variant ? detector.withFaceDescriptors() : detector);
      if (faces.length !== 1) continue;
      const { landmarks, descriptor } = faces[0];
      results.push({
        file, variant, width: canvas.width, height: canvas.height,
        positions: !skinOnly && !variant && landmarks.positions.map(({ x, y }) => ({ x, y })),
        descriptor: descriptor && Array.from(descriptor),
        measurements: measureVariant?.(landmarks, canvas),
        skinTone: measureSkin?.(canvas, landmarks),
      });
    }
    return results;
  }, { tasks, skinOnly, outlineOnly });
}

async function collect(pages, tasks, skinOnly = false, outlineOnly = false) {
  const results = [];
  const batchSize = 12;
  for (let i = 0; i < tasks.length; i += pages.length * batchSize) {
    const batches = await Promise.all(pages.map((page, j) => {
      const offset = i + j * batchSize;
      return inspect(page, tasks.slice(offset, offset + batchSize), skinOnly, outlineOnly);
    }));
    results.push(...batches.flat());
    console.log("Detected %d faces in %d of %d photos", results.length,
      Math.min(tasks.length, i + pages.length * batchSize), tasks.length);
  }
  return results;
}

async function main() {
  const skinOnly = process.argv.includes("--skin");
  const outlineOnly = process.argv.includes("--outline");
  const [archiveDirectory, diagnosticsPath] = process.argv.slice(2).filter(argument => !["--skin", "--outline"].includes(argument));
  if (!archiveDirectory) throw new Error("Provide the expanded phenotypes-master archive path.");
  const archive = path.resolve(archiveDirectory);
  const rows = JSON.parse(await fs.readFile(path.join(root, "references.json"), "utf8"));
  const files = rows.map(([, file]) => file);
  const browserFiles = new Map([
    ["/face-api.min.js", path.join(archive, "face-api.min.js")],
    ["/face-measurements.mjs", measurementModule],
    ["/skin-tone.mjs", skinModule],
    ["/face-outline.mjs", path.join(root, "face-outline.mjs")],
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
      if (/\.m?js$/.test(file)) res.setHeader("Content-Type", "text/javascript");
      res.end(await fs.readFile(file));
    } catch (error) {
      res.writeHead(error.code === "ENOENT" ? 404 : 500).end();
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const browser = await chromium.launch({ channel: "msedge" });
    try {
      const url = "http://127.0.0.1:" + server.address().port;
      const pages = await loadWorkers(browser, url, Boolean(diagnosticsPath), outlineOnly);
      const raw = await collect(pages, files.map(file => ({ file, variant: 0 })), skinOnly, outlineOnly);
      if (outlineOnly) {
        if (!raw.length) throw new Error("No suitable reference outlines.");
        const lines = raw.map(({ file, shape }) => {
          const record = JSON.stringify(shape, (_, value) => typeof value === "number" ? Number(value.toFixed(5)) : value);
          return "  " + JSON.stringify(file) + ": " + record;
        });
        await fs.writeFile(path.join(root, "outline-reference.json"), "{\n" + lines.join(",\n") + "\n}\n");
        console.log("Wrote %d valid outlines from %d reference photos", raw.length, files.length);
        if (diagnosticsPath) {
          const sample = files.filter((_, i) => i % 23 < 2);
          const variants = sample.flatMap(file => [1, 2, 3].map(variant => ({ file, variant })));
          const checks = await collect(pages, variants, false, true);
          await fs.writeFile(diagnosticsPath, JSON.stringify(checks));
        }
        return;
      }
      if (skinOnly) {
        const tones = raw.flatMap(({ file, skinTone }) => skinTone ? [[file, {
          lightness: Number(skinTone.lightness.toFixed(2)),
          quality: Number(skinTone.quality.toFixed(3)),
        }]] : []);
        if (!tones.length) throw new Error("No suitable reference skin samples.");
        const lines = tones.map(([file, values]) => "  " + JSON.stringify(file) + ": " + JSON.stringify(values));
        await fs.writeFile(path.join(root, "skin-reference.json"), "{\n" + lines.join(",\n") + "\n}\n");
        console.log("Wrote %d valid skin tone estimates from %d reference photos", tones.length, files.length);
        return;
      }
      const { estimateFaceMeasurements } = await import(pathToFileURL(measurementModule));
      const measure = ({ positions, width, height }) => {
        const result = estimateFaceMeasurements({ positions }, { width, height });
        if (!result) return undefined;
        return Object.fromEntries(Object.entries(result).map(([key, value]) => [key, Number(value.toFixed(5))]));
      };
      const index = raw.flatMap(sample => {
        const result = measure(sample);
        return result ? [[sample.file, result]] : [];
      });
      if (!index.length) throw new Error("No suitable reference faces were measured.");
      const lines = index.map(([file, values]) => "  " + JSON.stringify(file) + ": " + JSON.stringify(values));
      await fs.writeFile(output, "{\n" + lines.join(",\n") + "\n}\n");
      console.log("Wrote %d valid face measurements from %d reference photos", index.length, files.length);

      if (diagnosticsPath) {
        const sample = files.filter((_, i) => i % 40 < 2);
        const variants = sample.flatMap(file => [1, 2, 3].map(variant => ({ file, variant })));
        const fixtures = (await collect(pages, variants)).map(item => ({
          file: item.file, variant: item.variant, descriptor: item.descriptor, measurements: item.measurements,
        }));
        await fs.writeFile(diagnosticsPath, JSON.stringify(fixtures));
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
