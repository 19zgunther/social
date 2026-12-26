import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const transformersDist = join(
  root,
  "node_modules/@huggingface/transformers/dist",
);
const onnxOut = join(root, "public/onnx");

if (existsSync(onnxOut)) {
  rmSync(onnxOut, { recursive: true, force: true });
}
mkdirSync(onnxOut, { recursive: true });

if (!existsSync(transformersDist)) {
  console.warn(
    "[copy-kokoro-runtime-assets] @huggingface/transformers not installed; skip onnx copy",
  );
} else {
  // Must match the ORT build bundled with transformers.js (not a separate onnxruntime-web).
  const files = [
    "ort-wasm-simd-threaded.jsep.mjs",
    "ort-wasm-simd-threaded.jsep.wasm",
  ];

  for (const file of files) {
    const from = join(transformersDist, file);
    if (!existsSync(from)) {
      console.warn(`[copy-kokoro-runtime-assets] missing ${file}`);
      continue;
    }
    cpSync(from, join(onnxOut, file));
  }
  console.info(
    "[copy-kokoro-runtime-assets] copied transformers ORT wasm → public/onnx",
  );
}
