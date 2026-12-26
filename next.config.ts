import type { NextConfig } from "next";

/** Client-only stub for Node built-ins referenced by kokoro-js / transformers. */
const emptyNodeStub = "./app/lib/empty-node-module.js";

const nextConfig: NextConfig = {
  /* config options here */
  devIndicators: false,
  transpilePackages: [
    "kokoro-js",
    "@huggingface/transformers",
    "phonemizer",
  ],
  turbopack: {
    resolveAlias: {
      // kokoro-js references Node built-ins behind runtime guards; stub so the
      // client bundle can resolve (voices load via fetch + Cache API in browser).
      fs: { browser: emptyNodeStub },
      "fs/promises": { browser: emptyNodeStub },
      path: { browser: emptyNodeStub },
      module: { browser: emptyNodeStub },
      crypto: { browser: emptyNodeStub },
    },
  },
  webpack: (config, { isServer }) => {
    if (!isServer) {
      config.resolve.fallback = {
        ...config.resolve.fallback,
        fs: false,
        "fs/promises": false,
        path: false,
        module: false,
        crypto: false,
      };
    }
    return config;
  },
};

export default nextConfig;
