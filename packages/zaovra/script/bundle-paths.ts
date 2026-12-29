// Bun otherwise replaces CommonJS paths with absolute paths on the build host.
// The CLI runs from Bun's embedded filesystem and the sidecar from Electron's
// module directory. Resolve both values in each generated ESM chunk at runtime.
export const bundlePaths = {
  banner: "const __zaovraBundleDir = import.meta.dirname, __zaovraBundleFile = import.meta.filename;",
  define: {
    __dirname: "__zaovraBundleDir",
    __filename: "__zaovraBundleFile",
  },
}
